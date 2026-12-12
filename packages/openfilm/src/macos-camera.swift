import AVFoundation
import CoreImage
import CoreGraphics
import CoreVideo
import Foundation

enum RawError: String, Error {
    case invalidRequest, unsupportedTrack, unableToDecode, unableToWrite, invalidTimestamp, missingFrames
}

@main struct DevelopRaw {
    static func main() async {
        do { try await convert() }
        catch {
            FileHandle.standardError.write(Data(("Camera playback copy: " + String(describing:error) + "\n").utf8))
            exit(1)
        }
    }
    static func convert() async throws {
        let args = CommandLine.arguments
        guard args.count == 5, let width = Int(args[3]), let height = Int(args[4]),
              (2...8192).contains(width), (2...8192).contains(height), width % 2 == 0, height % 2 == 0 else { throw RawError.invalidRequest }
        let asset = AVURLAsset(url:URL(fileURLWithPath:args[1]))
        guard let track = try await asset.loadTracks(withMediaType:.video).first else { throw RawError.unsupportedTrack }
        let descriptions = try await track.load(.formatDescriptions)
        guard descriptions.count == 1, [UInt32(0x61707268), UInt32(0x6170726e)].contains(CMFormatDescriptionGetMediaSubType(descriptions[0])) else { throw RawError.unsupportedTrack }
        let reader = try AVAssetReader(asset:asset)
        let samples = AVAssetReaderTrackOutput(track:track,outputSettings:[kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_64RGBAHalf])
        samples.alwaysCopiesSampleData = false
        guard reader.canAdd(samples) else { throw RawError.unableToDecode }
        reader.add(samples)
        let output = URL(fileURLWithPath:args[2])
        let writer = try AVAssetWriter(outputURL:output,fileType:.mp4)
        let fps = Double(try await track.load(.nominalFrameRate))
        let color = [AVVideoColorPrimariesKey:AVVideoColorPrimaries_ITU_R_709_2,
                     AVVideoTransferFunctionKey:kCVImageBufferTransferFunction_sRGB as String,
                     AVVideoYCbCrMatrixKey:AVVideoYCbCrMatrix_ITU_R_709_2]
        let compression: [String:Any] = [AVVideoAverageBitRateKey:Int(min(190_000_000,max(4_000_000,Double(width*height)*max(1,fps)*0.42))),
                                         AVVideoAllowFrameReorderingKey:false, AVVideoMaxKeyFrameIntervalKey:max(1,Int(fps.rounded()/2))]
        let input = AVAssetWriterInput(mediaType:.video,outputSettings:[AVVideoCodecKey:AVVideoCodecType.h264,AVVideoWidthKey:width,AVVideoHeightKey:height,AVVideoColorPropertiesKey:color,AVVideoCompressionPropertiesKey:compression])
        input.transform = try await track.load(.preferredTransform)
        let trackRange = try await track.load(.timeRange)
        let sourceScale = try await track.load(.naturalTimeScale)
        input.mediaTimeScale = sourceScale
        writer.movieTimeScale = sourceScale
        let adapter = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput:input,sourcePixelBufferAttributes:[
            kCVPixelBufferPixelFormatTypeKey as String:kCVPixelFormatType_32BGRA,kCVPixelBufferWidthKey as String:width,kCVPixelBufferHeightKey as String:height,
            kCVPixelBufferCGImageCompatibilityKey as String:true,kCVPixelBufferCGBitmapContextCompatibilityKey as String:true])
        guard writer.canAdd(input) else { throw RawError.unableToWrite }
        writer.add(input)
        guard writer.startWriting(), reader.startReading() else { throw writer.error ?? reader.error ?? RawError.unableToDecode }
        defer { if reader.status == .reading { reader.cancelReading() }; if writer.status == .writing { writer.cancelWriting() } }
        writer.startSession(atSourceTime:.zero)
        guard let pool = adapter.pixelBufferPool, let space = CGColorSpace(name:CGColorSpace.sRGB) else { throw RawError.unableToWrite }
        let ci = CIContext(options:[.cacheIntermediates:false])
        var last = CMTime.invalid, count = 0
        while writer.status == .writing {
            if !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds:2_000_000); continue }
            let wrote = try autoreleasepool { () throws -> Bool in
                guard let sample = samples.copyNextSampleBuffer() else { return false }
                let pts = CMSampleBufferGetPresentationTimeStamp(sample)
                guard pts.isNumeric && (!last.isValid || pts > last) else { throw RawError.invalidTimestamp }
                guard let sensor = CMSampleBufferGetImageBuffer(sample) else { throw RawError.unableToDecode }
                // Resolve the camera sensor in its declared colour space before scaling its display image.
                let original = CIImage(cvPixelBuffer:sensor)
                guard let picture = ci.createCGImage(original,from:original.extent,format:.RGBAh,colorSpace:space) else { throw RawError.unableToDecode }
                var buffer: CVPixelBuffer?
                guard CVPixelBufferPoolCreatePixelBuffer(nil,pool,&buffer) == kCVReturnSuccess, let pixel = buffer else { throw RawError.unableToWrite }
                guard CVPixelBufferLockBaseAddress(pixel,[]) == kCVReturnSuccess else { throw RawError.unableToWrite }
                do {
                    defer { CVPixelBufferUnlockBaseAddress(pixel,[]) }
                    guard let ctx = CGContext(data:CVPixelBufferGetBaseAddress(pixel),width:width,height:height,bitsPerComponent:8,
                        bytesPerRow:CVPixelBufferGetBytesPerRow(pixel),space:space,
                        bitmapInfo:CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue) else { throw RawError.unableToWrite }
                    ctx.interpolationQuality = .high
                    ctx.draw(picture,in:CGRect(x:0,y:0,width:width,height:height))
                }
                CVBufferSetAttachment(pixel,kCVImageBufferCGColorSpaceKey,space,.shouldPropagate)
                guard adapter.append(pixel,withPresentationTime:pts) else { throw writer.error ?? RawError.unableToWrite }
                last = pts
                count += 1
                return true
            }
            if !wrote { break }
        }
        guard reader.status == .completed else { throw reader.error ?? RawError.unableToDecode }
        guard count > 0, trackRange.end > last else { throw RawError.missingFrames }
        input.markAsFinished()
        writer.endSession(atSourceTime:trackRange.end)
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? RawError.unableToWrite }
    }
}
