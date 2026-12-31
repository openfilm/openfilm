import AVFoundation
import CoreVideo
import Foundation
import Metal
import VideoToolbox

private enum Failure: Error {
    case request, tables, video, decoder, surface, metal, encoder
    case clock(String)
}

private struct Job {
    let input, output, tables: URL
    let overlay: URL?
    let width, height, outWidth, outHeight, turn, matrix: Int
    let num, den, first, count, gop, bits, quality, decodeFrom: Int

    var transfer: CFString {
        quality == 0 ? kCVImageBufferTransferFunction_sRGB : kCVImageBufferTransferFunction_ITU_R_709_2
    }

    init(_ args: [String]) throws {
        let n = args.dropFirst(4).prefix(14).compactMap { Int($0) }
        guard (16...19).contains(args.count), n.count == min(args.count - 4, 14),
              args[1...3].allSatisfy({ $0.hasPrefix("/") }),
              n[0...1].allSatisfy({ (64...8192).contains($0) && $0.isMultiple(of: 2) }),
              n[2...3].allSatisfy({ (64...4096).contains($0) && $0.isMultiple(of: 2) }),
              n[0] * n[1] <= 8192 * 4320, n[2] * n[3] <= 4096 * 2304,
              [0, 90, 180, 270].contains(n[4]), [709, 2020].contains(n[5]),
              (1...1_000_000).contains(n[6]), (1...1_000_000).contains(n[7]),
              n[6] >= n[7], n[6] <= 60 * n[7], (0...10_000_000).contains(n[8]),
              (1...10_000_000).contains(n[9]), (1...600).contains(n[10]),
              (1...500_000_000).contains(n[11]), n.count == 12 || (0...2).contains(n[12]),
              n.count < 14 || (0...n[8]).contains(n[13]),
              args.count != 19 || (n[12] != 0 && args[18].hasPrefix("/")) else { throw Failure.request }
        input = URL(fileURLWithPath: args[1])
        output = URL(fileURLWithPath: args[2])
        tables = URL(fileURLWithPath: args[3])
        overlay = args.count == 19 ? URL(fileURLWithPath: args[18]) : nil
        (width, height, outWidth, outHeight, turn, matrix) = (n[0], n[1], n[2], n[3], n[4], n[5])
        (num, den, first, count, gop, bits) = (n[6], n[7], n[8], n[9], n[10], n[11])
        quality = n.count == 12 ? 0 : n[12]
        decodeFrom = n.count < 14 ? 0 : n[13]
    }

    func time(_ frame: Int) -> CMTime {
        CMTime(value: Int64(frame) * Int64(den), timescale: Int32(num))
    }

    // One immutable, straight-alpha overlay for the entire delivery. Keep it
    // in display code values: using an sRGB texture would linearize on read.
    func overlayTexture(_ device: MTLDevice) throws -> MTLTexture {
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm,
            width: overlay == nil ? 1 : outWidth, height: overlay == nil ? 1 : outHeight, mipmapped: false)
        desc.usage = .shaderRead
        guard let texture = device.makeTexture(descriptor: desc) else { throw Failure.metal }
        if let overlay {
            let file = try FileHandle(forReadingFrom: overlay)
            defer { try? file.close() }
            let size = outWidth * outHeight * 4
            guard try file.seekToEnd() == UInt64(size) else { throw Failure.request }
            try file.seek(toOffset: 0)
            guard let data = try file.read(upToCount: size + 1), data.count == size else { throw Failure.request }
            try data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
                guard let pixels = bytes.baseAddress else { throw Failure.request }
                texture.replace(region: MTLRegionMake2D(0, 0, outWidth, outHeight), mipmapLevel: 0,
                                withBytes: pixels, bytesPerRow: 4 * outWidth)
            }
        }
        return texture
    }

    // Table headers are little-endian uint32. Each RGB entry is padded to a
    // float4, red fastest. Remove headers once, before starting either codec.
    func lut(_ device: MTLDevice) throws -> (MTLBuffer, SIMD4<UInt32>) {
        let file = try FileHandle(forReadingFrom: tables)
        defer { try? file.close() }
        let limit = 4 + 4 * (4 + 65 * 65 * 65 * 16)
        guard let data = try file.read(upToCount: limit + 1), data.count <= limit else { throw Failure.tables }
        return try data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            var cursor = 0
            func word() throws -> UInt32 {
                guard cursor + 4 <= bytes.count else { throw Failure.tables }
                defer { cursor += 4 }
                return UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: cursor, as: UInt32.self))
            }
            let count = Int(try word())
            guard (1...4).contains(count), let buffer = device.makeBuffer(length: bytes.count, options: .storageModeShared) else {
                throw Failure.tables
            }
            var edges = SIMD4<UInt32>()
            var index = 0
            let destination = buffer.contents().bindMemory(to: Float.self, capacity: bytes.count / 4)
            for i in 0..<count {
                let edge = Int(try word())
                guard (2...65).contains(edge) else { throw Failure.tables }
                edges[i] = UInt32(edge)
                for _ in 0..<(edge * edge * edge * 4) {
                    let value = Float(bitPattern: try word())
                    guard value.isFinite, abs(value) <= 65504 else { throw Failure.tables }
                    destination[index] = value
                    index += 1
                }
            }
            guard cursor == bytes.count else { throw Failure.tables }
            return (buffer, edges)
        }
    }
}

// The source must itself be 4:2:0 video range. Requesting NV12 alone could
// silently let a decoder convert Main 10 or a wide-range image to eight bits.
private func sourceFormat(_ track: AVAssetTrack, _ job: Job) throws -> (CMVideoFormatDescription, OSType) {
    let raster = CGSize(width: job.width, height: job.height)
    let transform = track.preferredTransform
    let rotated = CGRect(origin: .zero, size: raster).applying(transform)
    let turn = CGAffineTransform(rotationAngle: CGFloat(job.turn) * .pi / 180)
    guard track.naturalSize == raster, !track.hasMediaCharacteristic(.containsAlphaChannel),
          transform.isIdentity || ((rotated.origin == .zero || (transform.tx == 0 && transform.ty == 0)) &&
            abs(turn.a - transform.a) < 1e-6 && abs(turn.b - transform.b) < 1e-6 &&
            abs(turn.c - transform.c) < 1e-6 && abs(turn.d - transform.d) < 1e-6),
          let descriptions = track.formatDescriptions as? [CMVideoFormatDescription],
          descriptions.count == 1, let desc = descriptions.first,
          CMVideoFormatDescriptionGetPresentationDimensions(desc, usePixelAspectRatio: true, useCleanAperture: false) == raster,
          CMVideoFormatDescriptionGetCleanAperture(desc, originIsAtTopLeft: true) == CGRect(origin: .zero, size: raster),
          let info = CMFormatDescriptionGetExtensions(desc) as? [String: Any],
          let atoms = info[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms as String] as? [String: Any],
          (info[kCMFormatDescriptionExtension_FieldCount as String] as? Int ?? 1) == 1,
          info[kCMFormatDescriptionExtension_FullRangeVideo as String] as? Bool != true,
          let matrix = info[kCVImageBufferYCbCrMatrixKey as String] as? String,
          let primaries = info[kCVImageBufferColorPrimariesKey as String] as? String,
          let transfer = info[kCVImageBufferTransferFunctionKey as String] as? String else { throw Failure.video }
    let code = Int(CVTransferFunctionGetIntegerCodePointForString(transfer as CFString))
    let expected = job.matrix == 709 ? 1 : 9
    guard Int(CVYCbCrMatrixGetIntegerCodePointForString(matrix as CFString)) == expected,
          Int(CVColorPrimariesGetIntegerCodePointForString(primaries as CFString)) == expected,
          (job.matrix == 709 ? [1, 13] : [16, 18]).contains(code) else { throw Failure.video }
    let codec = CMFormatDescriptionGetMediaSubType(desc)
    if codec == kCMVideoCodecType_H264, let avc = atoms["avcC"] as? Data,
       avc.count > 1, [66, 77, 88, 100].contains(avc[1]), job.matrix == 709 {
        return (desc, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)
    }
    guard codec == kCMVideoCodecType_HEVC, let hevc = atoms["hvcC"] as? Data,
          hevc.count >= 23, hevc[0] == 1, hevc[1] & 0xdf == 2, hevc[6] & 0x40 == 0,
          hevc[16] & 3 == 1, hevc[17] & 7 == 2, hevc[18] & 7 == 2,
          let entry = (info[kCMFormatDescriptionExtension_VerbatimISOSampleEntry as String]
                    ?? info[kCMFormatDescriptionExtension_VerbatimSampleDescription as String]) as? Data,
          entry.count >= 86, ["hvc1", "hev1"].contains(String(decoding: entry[4..<8], as: UTF8.self)) else {
        throw Failure.video
    }
    // Even backwards-compatible Dolby Vision can use an hvc1 sample entry.
    var offset = 86
    while offset < entry.count {
        guard entry.count - offset >= 8 else { throw Failure.video }
        let size = entry[offset..<(offset + 4)].reduce(0) { $0 * 256 + Int($1) }
        let name = String(decoding: entry[(offset + 4)..<(offset + 8)], as: UTF8.self)
        guard size >= 8, size <= entry.count - offset,
              ["hvcC", "btrt", "pasp", "colr", "clap", "fiel", "mdcv", "clli"].contains(name) else { throw Failure.video }
        offset += size
    }
    return (desc, kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange)
}

// Read compressed packets. A request for a raw format from AVAssetReader
// alone would not enforce hardware decoding. Require it from VideoToolbox.
private final class Decoder {
    private let job: Job
    private let reader: AVAssetReader
    private let packets: AVAssetReaderTrackOutput
    private let session: VTDecompressionSession
    private let format: OSType
    private var pending = [Int: CVPixelBuffer]()
    private let clock: Data
    private let mediaStart: CMTime
    private var ordinal = 0
    private var markers = 0
    private enum Origin { case track, media, output }
    private var origin: Origin?
    var depth: UInt32 { format == kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange ? 10 : 8 }

    init(_ job: Job) throws {
        self.job = job
        // Read at most 120,000 small records, never compressed or decoded
        // video. A pipe can return short reads even on a healthy stream.
        var rows = Data()
        let limit = 120_000 * 8
        while let part = try FileHandle.standardInput.read(upToCount: min(65536, limit + 1 - rows.count)), !part.isEmpty {
            rows.append(part)
            guard rows.count <= limit else { throw Failure.clock("packet map too large") }
        }
        guard rows.count.isMultiple(of: 8), rows.count / 8 >= job.first + job.count - job.decodeFrom else {
            throw Failure.clock("incomplete packet map")
        }
        clock = rows
        let asset = AVURLAsset(url: job.input, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks = asset.tracks(withMediaType: .video)
        guard tracks.count == 1, let track = tracks.first,
              track.segments.count == 1, let segment = track.segments.first, !segment.isEmpty,
              segment.timeMapping.target.start == .zero,
              segment.timeMapping.source.start.isNumeric,
              segment.timeMapping.source.duration == segment.timeMapping.target.duration else {
            throw Failure.clock("unsupported edit list")
        }
        mediaStart = segment.timeMapping.source.start
        let (desc, pixel) = try sourceFormat(track, job)
        format = pixel
        reader = try AVAssetReader(asset: asset)
        if job.decodeFrom > 0 {
            // The planner has verified this packet is a closed random-access
            // point. Keep source PTS absolute, even when reading a late cut.
            let start = job.time(job.decodeFrom)
            let end = segment.timeMapping.target.end
            guard end.isNumeric, end > start else { throw Failure.clock("invalid IDR range") }
            reader.timeRange = CMTimeRange(start: start, end: end)
        }
        packets = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
        packets.alwaysCopiesSampleData = false
        guard reader.canAdd(packets) else { throw Failure.video }
        reader.add(packets)
        let spec = [kVTVideoDecoderSpecification_RequireHardwareAcceleratedVideoDecoder as String: true]
        let attributes: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: pixel,
            kCVPixelBufferMetalCompatibilityKey as String: true,
            kCVPixelBufferIOSurfacePropertiesKey as String: [:]
        ]
        var created: VTDecompressionSession?
        guard VTDecompressionSessionCreate(allocator: nil, formatDescription: desc,
                decoderSpecification: spec as CFDictionary, imageBufferAttributes: attributes as CFDictionary,
                outputCallback: nil, decompressionSessionOut: &created) == noErr, let created else { throw Failure.decoder }
        session = created
        guard reader.startReading() else { throw Failure.video }
    }

    deinit {
        VTDecompressionSessionInvalidate(session)
        if reader.status == .reading { reader.cancelReading() }
    }

    // No async or temporal flags. The callback completes before DecodeFrame
    // returns. Reorder only a bounded number of B pictures by their exact PTS.
    func next(_ at: Int) throws -> CVPixelBuffer {
        while pending[at] == nil {
            try autoreleasepool {
                guard pending.count < 16, let packet = packets.copyNextSampleBuffer() else {
                    throw Failure.clock("missing frame \(at) after packet \(ordinal)")
                }
                // Passthrough readers may intersperse empty marker buffers.
                // They have no media sample and consume no row in the map.
                let count = CMSampleBufferGetNumSamples(packet)
                if count == 0 && CMSampleBufferGetDataBuffer(packet) == nil {
                    markers += 1
                    if markers > 32 { throw Failure.clock("too many marker buffers") }
                    return
                }
                markers = 0
                guard count == 1, CMSampleBufferDataIsReady(packet), ordinal < clock.count / 8 else {
                    throw Failure.clock("invalid packet \(ordinal), samples \(count)")
                }
                let (index, bytes) = clock.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
                    let pos = ordinal * 8
                    return (Int(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: pos, as: UInt32.self))),
                            Int(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: pos + 4, as: UInt32.self))))
                }
                // Some compressed buffers omit the per-sample size array.
                // A single sample still has to account for the entire block.
                var size = CMSampleBufferGetTotalSampleSize(packet)
                if size == 0, let block = CMSampleBufferGetDataBuffer(packet) {
                    size = CMBlockBufferGetDataLength(block)
                }
                guard index >= at, index < job.decodeFrom + clock.count / 8, pending[index] == nil,
                      ordinal != 0 || index == job.decodeFrom,
                      bytes > 0, bytes == size else {
                    throw Failure.clock("packet \(ordinal) disagrees with frame \(index) at \(at)")
                }
                let pts = CMSampleBufferGetPresentationTimeStamp(packet)
                // VideoToolbox reports the output PTS even if the stored
                // packet retains its pre-edit media timestamp.
                let shown = CMSampleBufferGetOutputPresentationTimeStamp(packet)
                let expected = job.time(index)
                // Compressed samples can retain the media PTS from before
                // the MP4 edit, especially with B pictures. Lock one mapping
                // at the verified IDR. Never shift to an arbitrary first PTS.
                guard pts.isNumeric, shown.isNumeric else { throw Failure.clock("invalid PTS at \(ordinal)") }
                if origin == nil {
                    if pts == expected { origin = .track }
                    else if pts == expected + mediaStart { origin = .media }
                    else { origin = .output }
                }
                let visible: CMTime
                switch origin {
                case .track: visible = pts
                case .media: visible = pts - mediaStart
                case .output: visible = shown
                case nil: throw Failure.clock("missing track origin")
                }
                guard visible.isNumeric, !visible.flags.contains(.hasBeenRounded), visible == expected else {
                    throw Failure.clock("input packet \(ordinal), PTS \(visible.value)/\(visible.timescale), frame \(index)")
                }
                ordinal += 1
                var frame: CVPixelBuffer?
                let status = VTDecompressionSessionDecodeFrame(session, sampleBuffer: packet,
                    flags: [], infoFlagsOut: nil) { code, flags, image, time, _ in
                        if code == noErr && !flags.contains(.frameDropped) && time == shown { frame = image }
                    }
                guard status == noErr, let frame,
                      CVPixelBufferGetPixelFormatType(frame) == format, CVPixelBufferGetPlaneCount(frame) == 2,
                      CVPixelBufferGetWidth(frame) == job.width, CVPixelBufferGetHeight(frame) == job.height else {
                    throw Failure.decoder
                }
                if ordinal == 1 {
                    var property: CFTypeRef?
                    guard VTSessionCopyProperty(session, key: kVTDecompressionPropertyKey_UsingHardwareAcceleratedVideoDecoder,
                        allocator: nil, valueOut: &property) == noErr, property as? Bool == true else { throw Failure.decoder }
                }
                pending[index] = frame
            }
        }
        guard let frame = pending.removeValue(forKey: at) else { throw Failure.clock("missing decoded frame \(at)") }
        return frame
    }
}

// Never block a codec callback on AVAssetWriter. The producer drains this
// bounded queue between submissions and before reclaiming IOSurfaces.
private final class Samples {
    private let lock = NSLock()
    private var queue = [CMSampleBuffer]()
    private var failed = false

    func receive(_ status: OSStatus, _ flags: VTEncodeInfoFlags, _ sample: CMSampleBuffer?) {
        lock.lock()
        defer { lock.unlock() }
        guard !failed, status == noErr, !flags.contains(.frameDropped), let sample,
              CMSampleBufferDataIsReady(sample), CMSampleBufferGetNumSamples(sample) == 1,
              queue.count < 16 else { failed = true; return }
        queue.append(sample)
    }

    func drain() throws -> [CMSampleBuffer] {
        lock.lock()
        defer { lock.unlock() }
        guard !failed else { throw Failure.encoder }
        let frames = queue
        queue.removeAll()
        return frames
    }
}

private final class Encoder {
    private let job: Job
    private let session: VTCompressionSession
    private let pool: CVPixelBufferPool
    private let samples = Samples()
    private let writer: AVAssetWriter
    private var input: AVAssetWriterInput?
    private var submitted = 0
    private var written = 0

    init(_ job: Job) throws {
        self.job = job
        writer = try AVAssetWriter(outputURL: job.output, fileType: .mp4)
        let scale = Int32(job.num * (job.den == 1 ? 1000 : 1))
        writer.movieTimeScale = scale
        let spec = [kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder as String: true]
        let attributes: [String: Any] = [
            kCVPixelBufferWidthKey as String: job.outWidth, kCVPixelBufferHeightKey as String: job.outHeight,
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferMetalCompatibilityKey as String: true, kCVPixelBufferIOSurfacePropertiesKey as String: [:]
        ]
        var created: VTCompressionSession?
        guard VTCompressionSessionCreate(allocator: nil, width: Int32(job.outWidth), height: Int32(job.outHeight),
            codecType: kCMVideoCodecType_H264, encoderSpecification: spec as CFDictionary,
            imageBufferAttributes: attributes as CFDictionary, compressedDataAllocator: nil, outputCallback: nil,
            refcon: nil, compressionSessionOut: &created) == noErr, let created else { throw Failure.encoder }
        session = created
        func set(_ key: CFString, _ value: CFTypeRef) throws {
            guard VTSessionSetProperty(created, key: key, value: value) == noErr else { throw Failure.encoder }
        }
        try set(kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel)
        try set(kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse)
        if job.quality == 0 {
            try set(kVTCompressionPropertyKey_AverageBitRate, NSNumber(value: job.bits))
        } else {
            // Match the standard and high quality H.264 delivery presets in encoders.mjs.
            try set(kVTCompressionPropertyKey_Quality, NSNumber(value: job.quality == 1 ? 0.72 : 0.64))
        }
        try set(kVTCompressionPropertyKey_MaxKeyFrameInterval, NSNumber(value: job.gop))
        try set(kVTCompressionPropertyKey_ExpectedFrameRate, NSNumber(value: Double(job.num) / Double(job.den)))
        let aspect = [kCVImageBufferPixelAspectRatioHorizontalSpacingKey as String: 1,
                      kCVImageBufferPixelAspectRatioVerticalSpacingKey as String: 1]
        try set(kVTCompressionPropertyKey_PixelAspectRatio, aspect as CFDictionary)
        try set(kVTCompressionPropertyKey_ColorPrimaries, kCVImageBufferColorPrimaries_ITU_R_709_2)
        try set(kVTCompressionPropertyKey_TransferFunction, job.transfer)
        try set(kVTCompressionPropertyKey_YCbCrMatrix, kCVImageBufferYCbCrMatrix_ITU_R_709_2)
        guard VTCompressionSessionPrepareToEncodeFrames(created) == noErr,
              let outputPool = VTCompressionSessionGetPixelBufferPool(created) else { throw Failure.encoder }
        pool = outputPool
    }

    deinit {
        VTCompressionSessionInvalidate(session)
        if writer.status == .writing { writer.cancelWriting() }
    }

    func destination() throws -> CVPixelBuffer {
        let limit = [kCVPixelBufferPoolAllocationThresholdKey as String: 16] as CFDictionary
        var pixel: CVPixelBuffer?
        var status = CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nil, pool, limit, &pixel)
        if status == kCVReturnWouldExceedAllocationThreshold {
            try drain(flush: true)
            status = CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nil, pool, limit, &pixel)
        }
        guard status == kCVReturnSuccess, let pixel,
              CVPixelBufferGetPixelFormatType(pixel) == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
              CVPixelBufferGetWidth(pixel) == job.outWidth, CVPixelBufferGetHeight(pixel) == job.outHeight,
              CVPixelBufferGetPlaneCount(pixel) == 2 else { throw Failure.surface }
        CVBufferSetAttachment(pixel, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2, .shouldPropagate)
        CVBufferSetAttachment(pixel, kCVImageBufferTransferFunctionKey, job.transfer, .shouldPropagate)
        CVBufferSetAttachment(pixel, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2, .shouldPropagate)
        return pixel
    }

    func append(_ pixel: CVPixelBuffer) throws {
        let status = VTCompressionSessionEncodeFrame(session, imageBuffer: pixel,
            presentationTimeStamp: job.time(submitted), duration: job.time(1), frameProperties: nil,
            infoFlagsOut: nil) { [samples] status, flags, sample in samples.receive(status, flags, sample) }
        guard status == noErr else { throw Failure.encoder }
        submitted += 1
        try drain(flush: submitted - written >= 12)
    }

    private func drain(flush: Bool) throws {
        if flush && VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: .invalid) != noErr {
            throw Failure.encoder
        }
        for sample in try samples.drain() {
            if input == nil {
                guard let hint = CMSampleBufferGetFormatDescription(sample) else { throw Failure.encoder }
                let stream = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: hint)
                stream.mediaTimeScale = writer.movieTimeScale
                guard writer.canAdd(stream) else { throw Failure.encoder }
                writer.add(stream)
                guard writer.startWriting() else { throw Failure.encoder }
                writer.startSession(atSourceTime: .zero)
                input = stream
            }
            guard let input, written < submitted,
                  CMSampleBufferGetPresentationTimeStamp(sample) == job.time(written) else {
                let pts = CMSampleBufferGetPresentationTimeStamp(sample)
                throw Failure.clock("output frame \(written), PTS \(pts.value)/\(pts.timescale)")
            }
            while !input.isReadyForMoreMediaData {
                guard writer.status == .writing else { throw Failure.encoder }
                Thread.sleep(forTimeInterval: 0.001)
            }
            guard input.append(sample) else { throw Failure.encoder }
            written += 1
            if written % 8 == 0 && written != job.count { print(written); fflush(stdout) }
        }
    }

    func finish() throws {
        try drain(flush: true)
        guard written == job.count, let input else { throw Failure.encoder }
        input.markAsFinished()
        writer.endSession(atSourceTime: job.time(written))
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        done.wait()
        guard writer.status == .completed else { throw Failure.encoder }
        print(written)
        fflush(stdout)
    }
}

// The CVMetalTexture wrappers and the decoder/encoder buffers must all
// outlive the command buffer. Pipeline two frames without reading pixels.
private final class Flight {
    let source, destination: CVPixelBuffer
    let textures: [CVMetalTexture]
    let command: MTLCommandBuffer

    init(_ source: CVPixelBuffer, _ destination: CVPixelBuffer, _ textures: [CVMetalTexture],
         _ command: MTLCommandBuffer) {
        self.source = source
        self.destination = destination
        self.textures = textures
        self.command = command
        command.commit()
    }

    func deliver(to encoder: Encoder) throws {
        withExtendedLifetime(self) { command.waitUntilCompleted() }
        guard command.status == .completed else { throw Failure.metal }
        try encoder.append(destination)
    }
}

private final class Grader {
    private let pipeline: MTLComputePipelineState
    private let queue: MTLCommandQueue
    private let cache: CVMetalTextureCache
    private let tables: MTLBuffer
    private let overlay: MTLTexture
    private var edges, params: SIMD4<UInt32>

    init(_ job: Job, depth: UInt32) throws {
        let options = MTLCompileOptions()
        options.fastMathEnabled = false
        guard let device = MTLCreateSystemDefaultDevice(), device.hasUnifiedMemory,
              let queue = device.makeCommandQueue(),
              let function = try device.makeLibrary(source: gradingShader, options: options).makeFunction(name: "grade") else {
            throw Failure.metal
        }
        self.queue = queue
        pipeline = try device.makeComputePipelineState(function: function)
        var created: CVMetalTextureCache?
        guard CVMetalTextureCacheCreate(nil, nil, device, nil, &created) == kCVReturnSuccess, let created else {
            throw Failure.surface
        }
        cache = created
        let lut = try job.lut(device)
        tables = lut.0
        edges = lut.1
        overlay = try job.overlayTexture(device)
        let quarter = job.turn == 90 || job.turn == 270
        let w = quarter ? job.height : job.width, h = quarter ? job.width : job.height
        let fit: UInt32
        if job.outWidth * 3 == w * 2 && job.outHeight * 3 == h * 2 { fit = 0 }
        else if job.outWidth * 4 == w && job.outHeight * 4 == h { fit = 4 }
        else if job.outWidth * 3 == w && job.outHeight * 3 == h { fit = 3 }
        else if job.outWidth * 2 == w && job.outHeight * 2 == h { fit = 2 }
        else { fit = 1 }
        params = SIMD4(UInt32(job.turn), UInt32(job.matrix), depth, fit)
    }

    func grade(_ source: CVPixelBuffer, _ destination: CVPixelBuffer) throws -> Flight {
        var textures = [CVMetalTexture]()
        for (i, pixel) in [source, destination].enumerated() {
            let usage: MTLTextureUsage = i == 0 ? .shaderRead : .shaderWrite
            let attributes = [kCVMetalTextureUsage as String: usage.rawValue] as CFDictionary
            let ten = i == 0 && params.z == 10
            for plane in 0...1 {
                let format: MTLPixelFormat = plane == 0
                    ? (ten ? .r16Unorm : .r8Unorm) : (ten ? .rg16Unorm : .rg8Unorm)
                var ref: CVMetalTexture?
                guard CVMetalTextureCacheCreateTextureFromImage(nil, cache, pixel, attributes, format,
                    CVPixelBufferGetWidthOfPlane(pixel, plane), CVPixelBufferGetHeightOfPlane(pixel, plane),
                    plane, &ref) == kCVReturnSuccess, let ref, CVMetalTextureGetTexture(ref) != nil else {
                    throw Failure.surface
                }
                textures.append(ref)
            }
        }
        guard let cmd = queue.makeCommandBuffer(), let gpu = cmd.makeComputeCommandEncoder() else { throw Failure.metal }
        gpu.setComputePipelineState(pipeline)
        for (i, ref) in textures.enumerated() { gpu.setTexture(CVMetalTextureGetTexture(ref), index: i) }
        gpu.setTexture(overlay, index: 4)
        gpu.setBuffer(tables, offset: 0, index: 0)
        gpu.setBytes(&edges, length: MemoryLayout<SIMD4<UInt32>>.stride, index: 1)
        gpu.setBytes(&params, length: MemoryLayout<SIMD4<UInt32>>.stride, index: 2)
        gpu.dispatchThreads(MTLSize(width: CVPixelBufferGetWidthOfPlane(destination, 1),
                                    height: CVPixelBufferGetHeightOfPlane(destination, 1), depth: 1),
                            threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        gpu.endEncoding()
        return Flight(source, destination, textures, cmd)
    }
}

@main
private struct Grade {
    static func render(_ job: Job) throws {
        let decoder = try Decoder(job)
        let grader = try Grader(job, depth: decoder.depth)
        let encoder = try Encoder(job)
        var pending = [Flight]()
        defer { for flight in pending { flight.command.waitUntilCompleted() } }
        for index in job.decodeFrom..<(job.first + job.count) {
            try autoreleasepool {
                let pixel = try decoder.next(index)
                if index < job.first { return }
                if pending.count == 2 { try pending.removeFirst().deliver(to: encoder) }
                pending.append(try grader.grade(pixel, encoder.destination()))
            }
        }
        for flight in pending { try flight.deliver(to: encoder) }
        pending.removeAll()
        try encoder.finish()
    }

    static func main() {
        do { try render(Job(CommandLine.arguments)) }
        catch {
            fputs("openfilm-grade: \(error)\n", stderr)
            exit(1)
        }
    }
}
