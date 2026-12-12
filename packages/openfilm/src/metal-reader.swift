import AVFoundation
import CoreVideo
import Foundation

struct MovieRequest: Decodable {
    let file: String
    // Source microseconds in display order. The caller has already applied the seek nudge.
    let times: [Int64]
}

private enum MovieError: Error {
    case invalidRequest, unsupportedTrack, unsupportedColor, invalidClock, missingPicture
}

// The output request for NV12 can also succeed by downconverting a higher depth
// source. Check the coded profile and the original sample entry before decoding.
private func supportsNV12(_ codec: FourCharCode, _ info: [String: Any], _ atoms: [String: Any]) -> Bool {
    if codec == kCMVideoCodecType_H264 {
        guard let avc = atoms["avcC"] as? Data, avc.count > 1 else { return false }
        return [66, 77, 88, 100].contains(avc[1])
    }
    // ISO/IEC 14496-15 HEVCDecoderConfigurationRecord: Main, 4:2:0, 8-bit luma and chroma.
    guard codec == kCMVideoCodecType_HEVC, let hevc = atoms["hvcC"] as? Data, hevc.count >= 23,
          hevc[0] == 1, hevc[1] & 0xdf == 1, hevc[6] & 0x40 == 0,
          hevc[16] & 3 == 1, hevc[17] & 7 == 0, hevc[18] & 7 == 0,
          info[kCMFormatDescriptionExtension_BitsPerComponent as String] as? Int == 8,
          info[kCMFormatDescriptionExtension_ContainsAlphaChannel as String] as? Bool != true,
          info[kCMFormatDescriptionExtension_AlphaChannelMode as String] == nil,
          let entry = (info[kCMFormatDescriptionExtension_VerbatimISOSampleEntry as String]
                    ?? info[kCMFormatDescriptionExtension_VerbatimSampleDescription as String]) as? Data,
          entry.count >= 86, entry[4..<8].elementsEqual("hvc1".utf8) else { return false }
    // A backwards-compatible Dolby Vision stream may still identify as hvc1.
    // Allow only ordinary sample-entry boxes, including those consumed by CoreMedia.
    var offset = 86 // ISO VisualSampleEntry or QuickTime ImageDescription, including size and type.
    while offset < entry.count {
        guard entry.count - offset >= 8 else { return false }
        let size = entry[offset..<(offset + 4)].reduce(0) { $0 * 256 + Int($1) }
        let name = String(decoding: entry[(offset + 4)..<(offset + 8)], as: UTF8.self)
        guard size >= 8, size <= entry.count - offset,
              ["hvcC", "btrt", "pasp", "colr", "clap", "fiel"].contains(name) else { return false }
        offset += size
    }
    return true
}

// One serial reader per clip. The sample cursor supplies the next presentation time without
// decoding a frame ahead or assuming a constant frame rate. Keep only the current picture.
final class MovieReader {
    let is601: Bool
    private let reader: AVAssetReader
    private let output: AVAssetReaderTrackOutput
    private let cursor: AVSampleCursor
    private let origin: CMTime
    private let times: [Int64]
    private let format: OSType
    private let width, height: Int
    private var index = 0
    private var picture: CVPixelBuffer?
    private var pending: CMTime

    init(_ request: MovieRequest) throws {
        let url = URL(fileURLWithPath: request.file)
        guard request.file.hasPrefix("/"), ["mp4", "mov", "m4v"].contains(url.pathExtension.lowercased()),
              let first = request.times.first, let last = request.times.last, first >= 0,
              zip(request.times, request.times.dropFirst()).allSatisfy({ $0 <= $1 }) else {
            throw MovieError.invalidRequest
        }
        times = request.times
        // Validate metadata before drawing anything. Accurate sample indexes are
        // essential here: an approximate seek can return the previous keyframe at a cut.
        let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let tracks = asset.tracks(withMediaType: .video)
        guard tracks.count == 1, let track = tracks.first, asset.providesPreciseDurationAndTiming,
              track.preferredTransform.isIdentity, !track.hasMediaCharacteristic(.containsHDRVideo),
              !track.hasMediaCharacteristic(.containsAlphaChannel),
              let descriptions = track.formatDescriptions as? [CMVideoFormatDescription],
              descriptions.count == 1, let description = descriptions.first,
              let info = CMFormatDescriptionGetExtensions(description) as? [String: Any],
              let atoms = info[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms as String] as? [String: Any],
              supportsNV12(CMFormatDescriptionGetMediaSubType(description), info, atoms),
              (info[kCMFormatDescriptionExtension_FieldCount as String] as? Int) == 1 else {
            throw MovieError.unsupportedTrack
        }
        let size = CMVideoFormatDescriptionGetDimensions(description)
        width = Int(size.width)
        height = Int(size.height)
        let raster = CGSize(width: width, height: height)
        guard (2...8192).contains(width), (2...8192).contains(height), width.isMultiple(of: 2), height.isMultiple(of: 2),
              track.naturalSize == raster,
              CMVideoFormatDescriptionGetPresentationDimensions(description, usePixelAspectRatio: true, useCleanAperture: false) == raster,
              CMVideoFormatDescriptionGetCleanAperture(description, originIsAtTopLeft: true) == CGRect(origin: .zero, size: raster) else {
            throw MovieError.unsupportedTrack
        }
        guard let p = info[kCVImageBufferColorPrimariesKey as String] as? String,
              let m = info[kCVImageBufferYCbCrMatrixKey as String] as? String,
              let t = info[kCVImageBufferTransferFunctionKey as String] as? String,
              info[kCMFormatDescriptionExtension_MasteringDisplayColorVolume as String] == nil,
              info[kCMFormatDescriptionExtension_ContentLightLevelInfo as String] == nil else {
            throw MovieError.unsupportedColor
        }
        // ISO color code points. BT.709 or SMPTE 170M with matching primaries and matrix.
        // Accept their SDR transfers, IEC 61966-2-4 and sRGB.
        let matrix = CVYCbCrMatrixGetIntegerCodePointForString(m as CFString)
        guard (matrix == 1 || matrix == 6), CVColorPrimariesGetIntegerCodePointForString(p as CFString) == matrix,
              [1, 6, 11, 13].contains(CVTransferFunctionGetIntegerCodePointForString(t as CFString)) else {
            throw MovieError.unsupportedColor
        }
        is601 = matrix == 6
        let full = info[kCMFormatDescriptionExtension_FullRangeVideo as String] as? Bool == true
        format = full ? kCVPixelFormatType_420YpCbCr8BiPlanarFullRange : kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange

        let from = CMTime(value: first, timescale: 1_000_000)
        let to = CMTime(value: last, timescale: 1_000_000)
        // AVSampleCursor addresses the media, AVAssetReader the edited track. AVC with
        // reordered pictures commonly places the first visible PTS two frames into the media.
        let segments = track.segments
        guard segments.count == 1, let segment = segments.first, !segment.isEmpty else {
            throw MovieError.invalidClock
        }
        let mapping = segment.timeMapping
        origin = mapping.source.start
        let range = mapping.target
        guard origin.isNumeric, origin >= .zero, range.start == .zero, range.end.isNumeric,
              mapping.source.duration == range.duration, to < range.end,
              let head = track.makeSampleCursor(presentationTimeStamp: from + origin),
              let tail = track.makeSampleCursor(presentationTimeStamp: to + origin),
              head.presentationTimeStamp.isNumeric, head.presentationTimeStamp >= origin, head.presentationTimeStamp - origin <= from,
              tail.presentationTimeStamp.isNumeric, tail.presentationTimeStamp - origin <= to else {
            throw MovieError.invalidClock
        }
        cursor = head
        pending = head.presentationTimeStamp - origin
        let end = tail.stepInPresentationOrder(byCount: 1) == 1 ? tail.presentationTimeStamp - origin : range.end
        guard end.isNumeric, end > to, end <= range.end else { throw MovieError.invalidClock }
        // Starting inside a sample clips its reported PTS. Seek to its exact boundary instead.
        reader = try AVAssetReader(asset: asset)
        reader.timeRange = CMTimeRange(start: pending, end: end)
        output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: format,
            kCVPixelBufferIOSurfacePropertiesKey as String: [:],
            kCVPixelBufferMetalCompatibilityKey as String: true
        ])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw MovieError.unsupportedTrack }
        reader.add(output)
    }

    deinit {
        if reader.status == .reading { reader.cancelReading() }
    }

    func next() throws -> CVPixelBuffer {
        guard index < times.count else { throw MovieError.invalidRequest }
        if index == 0 && !reader.startReading() { throw MovieError.missingPicture }
        let target = CMTime(value: times[index], timescale: 1_000_000)
        while pending <= target {
            try autoreleasepool {
                guard let sample = output.copyNextSampleBuffer(), CMSampleBufferDataIsReady(sample),
                      CMSampleBufferGetPresentationTimeStamp(sample) == pending,
                      let buffer = CMSampleBufferGetImageBuffer(sample),
                      CVPixelBufferGetPixelFormatType(buffer) == format, CVPixelBufferGetPlaneCount(buffer) == 2,
                      CVPixelBufferGetWidth(buffer) == width, CVPixelBufferGetHeight(buffer) == height else {
                    throw MovieError.missingPicture
                }
                picture = buffer
            }
            let next = cursor.stepInPresentationOrder(byCount: 1) == 1 ? cursor.presentationTimeStamp - origin : reader.timeRange.end
            guard next.isNumeric, next > pending else { throw MovieError.invalidClock }
            pending = next
        }
        guard let picture else { throw MovieError.missingPicture }
        index += 1
        return picture
    }
}
