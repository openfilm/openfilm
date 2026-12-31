import AVFoundation
import CoreVideo
import VideoToolbox
import Foundation

struct MovieRequest: Decodable {
    let file: String
    // Source microseconds in display order. The caller has already applied the seek nudge.
    let times: [Int64]
}

private enum MovieError: Error {
    case hardwareDecoderRequired, invalidRequest, unsupportedTrack, unsupportedColor, invalidClock, missingPicture
}

// A request for NV12 also succeeds by bringing a deeper source down. Check the coded profile and the original sample
// entry before decoding: how many bits a sample has, or nil for a stream that is not read here.
private func depth(_ codec: FourCharCode, _ info: [String: Any], _ atoms: [String: Any]) -> Int? {
    if codec == kCMVideoCodecType_H264 {
        guard let avc = atoms["avcC"] as? Data, avc.count > 1 else { return nil }
        return [66, 77, 88, 100].contains(avc[1]) ? 8 : nil
    }
    // ISO/IEC 14496-15 HEVCDecoderConfigurationRecord: Main or Main 10, 4:2:0, luma and chroma alike.
    guard codec == kCMVideoCodecType_HEVC, let hevc = atoms["hvcC"] as? Data, hevc.count >= 23,
          hevc[0] == 1, [1, 2].contains(hevc[1] & 0xdf), hevc[6] & 0x40 == 0, hevc[16] & 3 == 1 else { return nil }
    let bits = 8 + Int(hevc[17] & 7)
    guard bits == (hevc[1] & 0x1f == 1 ? 8 : 10), hevc[18] & 7 == hevc[17] & 7,
          info[kCMFormatDescriptionExtension_BitsPerComponent as String] as? Int == bits,
          info[kCMFormatDescriptionExtension_ContainsAlphaChannel as String] as? Bool != true,
          info[kCMFormatDescriptionExtension_AlphaChannelMode as String] == nil,
          let entry = (info[kCMFormatDescriptionExtension_VerbatimISOSampleEntry as String]
                    ?? info[kCMFormatDescriptionExtension_VerbatimSampleDescription as String]) as? Data,
          entry.count >= 86, entry[4..<8].elementsEqual("hvc1".utf8) else { return nil }
    // Allow only ordinary sample-entry boxes, including those consumed by CoreMedia, and a phone's Dolby Vision over a
    // base layer that is a picture by itself: neither the browser nor this reader applies what it says.
    var offset = 86 // ISO VisualSampleEntry or QuickTime ImageDescription, including size and type.
    while offset < entry.count {
        // A QuickTime description may end in a 32-bit nought.
        if entry.count - offset == 4, entry[offset...].allSatisfy({ $0 == 0 }) { break }
        guard entry.count - offset >= 8 else { return nil }
        let size = entry[offset..<(offset + 4)].reduce(0) { $0 * 256 + Int($1) }
        let name = String(decoding: entry[(offset + 4)..<(offset + 8)], as: UTF8.self)
        guard size >= 8, size <= entry.count - offset else { return nil }
        if name == "dvvC" || name == "dvcC" {
            // Profile 8, alone in its stream, compatible with HDR10, SDR or HLG.
            guard bits == 10, size >= 13 else { return nil }
            let said = entry[(offset + 8)..<(offset + 13)].map { Int($0) }
            guard said[2] >> 1 == 8, said[3] & 3 == 1, [1, 2, 4].contains(said[4] >> 4) else { return nil }
        } else if !["hvcC", "btrt", "pasp", "colr", "clap", "fiel"].contains(name)
                    && !(bits == 10 && ["amve", "mdcv", "clli"].contains(name)) { return nil }
        offset += size
    }
    return bits
}

// The quarter turns, clockwise, a track asks its picture to be shown at: a phone held upright records its sensor's
// lying picture and one of these. Nil for a mirrored, scaled or skewed one, which stays with the browser. Players and
// FFmpeg take the turn alone and never the translation beside it, but one without a turn is no camera's.
private func quarterTurn(_ t: CGAffineTransform) -> Int? {
    switch (t.a, t.b, t.c, t.d) {
    case (1, 0, 0, 1): return t.tx == 0 && t.ty == 0 ? 0 : nil
    case (0, 1, -1, 0): return 1
    case (-1, 0, 0, -1): return 2
    case (0, -1, 1, 0): return 3
    default: return nil
    }
}

/// Whether the reader below opens a file, and every key picture of it is coded by what its header says. One joined of
/// others keeps the words each came with, of its colors and its size: the browser goes by those, and the reader by the
/// header alone.
func readable(_ path: String, requireHardwareDecoder: Bool) -> Bool {
    let request = MovieRequest(file: path, times: [0])
    guard (try? MovieReader(request, requireHardwareDecoder: requireHardwareDecoder)) != nil else { return false }
    let url = URL(fileURLWithPath: path)
    let asset = AVURLAsset(url: url, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let track = asset.tracks(withMediaType: .video).first, let description = (track.formatDescriptions as? [CMVideoFormatDescription])?.first,
          let cursor = track.makeSampleCursorAtFirstSampleInDecodeOrder(), let file = try? FileHandle(forReadingFrom: url) else { return false }
    let hevc = CMFormatDescriptionGetMediaSubType(description) == kCMVideoCodecType_HEVC
    let sequence = hevc ? 33 : 7, picture = hevc ? 0...31 : 1...5
    let kind = { (byte: UInt8) in hevc ? Int(byte >> 1) & 63 : Int(byte) & 31 }
    var header = Set<Data>(), index = 0, count = 1, prefix: Int32 = 0
    while index < count {
        var bytes: UnsafePointer<UInt8>?, size = 0
        let read = hevc ? CMVideoFormatDescriptionGetHEVCParameterSetAtIndex : CMVideoFormatDescriptionGetH264ParameterSetAtIndex
        guard read(description, index, &bytes, &size, &count, &prefix) == noErr, let bytes, size > 0 else { return false }
        if kind(bytes[0]) == sequence { header.insert(Data(bytes: bytes, count: size)) }
        index += 1
    }
    let length = Int(prefix)
    guard !header.isEmpty, [1, 2, 4].contains(length) else { return false }
    // They stand before the picture itself, at the head of its sample.
    var head = [UInt8](repeating: 0, count: 4096)
    repeat {
        let sync = cursor.currentSampleSyncInfo, range = cursor.currentSampleStorageRange
        guard sync.sampleIsFullSync.boolValue || sync.sampleIsPartialSync.boolValue else { continue }
        guard cursor.currentChunkStorageURL.map({ $0 == url }) ?? true, range.offset >= 0 else { return false }
        let filled = pread(file.fileDescriptor, &head, min(head.count, Int(range.length)), range.offset)
        var at = 0
        while at + length < filled {
            let size = head[at..<(at + length)].reduce(0) { $0 << 8 | Int($1) }, type = kind(head[at + length])
            at += length
            if picture.contains(type) { break }
            if type == sequence && !header.contains(Data(head[at..<min(at + size, filled)])) { return false }
            at += size
        }
    } while cursor.stepInDecodeOrder(byCount: 1) == 1
    return true
}

// One serial reader per clip. The sample cursor supplies the next presentation time without
// decoding a frame ahead or assuming a constant frame rate. Keep only the current picture.
final class MovieReader {
    /// How its numbers become colours, 709, 601 or 2020, where the file says so.
    let matrix: Int?
    let deep: Bool
    /// Whether it says those are the stage's own colours.
    let display: Bool
    let turn: Int
    private let reader: AVAssetReader
    private let output: AVAssetReaderTrackOutput
    private let session: VTDecompressionSession?
    private var reordered: [CMTime: CVPixelBuffer] = [:]
    private var verified = false
    private let cursor: AVSampleCursor
    /// Where nought of the edited track is in the media, when its first picture comes, and the last where more is asked for.
    private let origin, begins, stays: CMTime
    private let times: [Int64]
    private let format: OSType
    private let width, height: Int
    private var index = 0
    private var picture: CVPixelBuffer?
    private var pending: CMTime

    init(_ request: MovieRequest, requireHardwareDecoder: Bool = false) throws {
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
              let turn = quarterTurn(track.preferredTransform), !track.hasMediaCharacteristic(.containsAlphaChannel),
              let descriptions = track.formatDescriptions as? [CMVideoFormatDescription],
              descriptions.count == 1, let description = descriptions.first,
              let info = CMFormatDescriptionGetExtensions(description) as? [String: Any],
              let atoms = info[kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms as String] as? [String: Any],
              let bits = depth(CMFormatDescriptionGetMediaSubType(description), info, atoms),
              (info[kCMFormatDescriptionExtension_FieldCount as String] as? Int) == 1 else {
            throw MovieError.unsupportedTrack
        }
        self.turn = turn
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
        // ISO color code points: nought where it says none, as 2 is.
        func said(_ key: CFString, _ code: (CFString) -> Int32) -> Int? {
            guard let name = info[key as String] else { return 0 }
            return (name as? String).map { Int(code($0 as CFString)) }
        }
        guard let primaries = said(kCVImageBufferColorPrimariesKey, CVColorPrimariesGetIntegerCodePointForString),
              let coefficients = said(kCVImageBufferYCbCrMatrixKey, CVYCbCrMatrixGetIntegerCodePointForString),
              let transfer = said(kCVImageBufferTransferFunctionKey, CVTransferFunctionGetIntegerCodePointForString),
              [0, 1, 2, 5, 6, 9].contains(coefficients) else {
            throw MovieError.unsupportedColor
        }
        matrix = [1: 709, 5: 601, 6: 601, 9: 2020][coefficients]
        deep = bits == 10
        // BT.709 or SMPTE 170M with matching primaries and matrix, in their SDR transfers, IEC 61966-2-4 and sRGB.
        display = [1, 6].contains(coefficients) && primaries == coefficients && [1, 6, 11, 13].contains(transfer)
            && info[kCMFormatDescriptionExtension_MasteringDisplayColorVolume as String] == nil
            && info[kCMFormatDescriptionExtension_ContentLightLevelInfo as String] == nil
        // Full-range footage too is handed over in video range, as the browser is given it.
        format = deep ? kCVPixelFormatType_420YpCbCr10BiPlanarVideoRange : kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange

        // AVSampleCursor addresses the media, AVAssetReader the edited track. AVC with
        // reordered pictures commonly places the first visible PTS two frames into the media.
        // The pictures may begin a little after the sound: an empty stretch, then all of them.
        let segments = track.segments, waits = segments.count == 2 && segments[0].isEmpty
        guard let segment = segments.last, segments.count == 1 || waits, !segment.isEmpty else {
            throw MovieError.invalidClock
        }
        let mapping = segment.timeMapping, range = mapping.target
        guard mapping.source.start.isNumeric, mapping.source.start >= .zero, range.start.isNumeric, range.end.isNumeric,
              range.start == (waits ? segments[0].timeMapping.target.end : .zero),
              mapping.source.duration == range.duration else { throw MovieError.invalidClock }
        origin = mapping.source.start - range.start
        begins = range.start
        // Whoever asks leaves out what comes before the first picture, and may round its own time down. The sound often
        // goes on for longer than the pictures do: the last of them stays then, as in the browser.
        let wanted = max(CMTime(value: last, timescale: 1_000_000), begins)
        if wanted >= range.end {
            guard let final = track.makeSampleCursor(presentationTimeStamp: range.end + origin), final.presentationTimeStamp.isNumeric,
                  final.presentationTimeStamp - origin < range.end || final.stepInPresentationOrder(byCount: -1) == -1 else {
                throw MovieError.invalidClock
            }
            stays = final.presentationTimeStamp - origin
        } else {
            stays = wanted
        }
        let from = min(max(CMTime(value: first, timescale: 1_000_000), begins), stays)
        let to = stays
        guard to >= begins, to < range.end,
              let head = track.makeSampleCursor(presentationTimeStamp: from + origin),
              let tail = track.makeSampleCursor(presentationTimeStamp: to + origin),
              head.presentationTimeStamp.isNumeric, head.presentationTimeStamp >= mapping.source.start, head.presentationTimeStamp - origin <= from,
              tail.presentationTimeStamp.isNumeric, tail.presentationTimeStamp - origin <= to else {
            throw MovieError.invalidClock
        }
        cursor = head
        pending = head.presentationTimeStamp - origin
        let end = tail.stepInPresentationOrder(byCount: 1) == 1 ? tail.presentationTimeStamp - origin : range.end
        guard end.isNumeric, end > to, end <= range.end else { throw MovieError.invalidClock }
        reader = try AVAssetReader(asset: asset)
        let attrs: [String: Any] = [
            kCVPixelBufferPixelFormatTypeKey as String: format,
            kCVPixelBufferIOSurfacePropertiesKey as String: [:],
            kCVPixelBufferMetalCompatibilityKey as String: true
        ]
        if requireHardwareDecoder {
            // AVAssetReader only demuxes. Start at a full sync sample, then retain
            // just the pictures that arrive early in decode order (B frames).
            guard let sync = track.makeSampleCursor(presentationTimeStamp: pending + origin) else { throw MovieError.invalidClock }
            while !sync.currentSampleSyncInfo.sampleIsFullSync.boolValue {
                guard sync.stepInDecodeOrder(byCount: -1) == -1 else { throw MovieError.invalidClock }
            }
            let start = sync.presentationTimeStamp - origin
            guard start >= begins, start <= pending else { throw MovieError.invalidClock }
            reader.timeRange = CMTimeRange(start: start, end: end)
            output = AVAssetReaderTrackOutput(track: track, outputSettings: nil)
            let spec = [kVTVideoDecoderSpecification_RequireHardwareAcceleratedVideoDecoder as String: true]
            var created: VTDecompressionSession?
            guard VTDecompressionSessionCreate(allocator: nil, formatDescription: description,
                decoderSpecification: spec as CFDictionary, imageBufferAttributes: attrs as CFDictionary,
                outputCallback: nil, decompressionSessionOut: &created) == noErr, let created else {
                throw MovieError.hardwareDecoderRequired
            }
            session = created
        } else {
            // AVAssetReader handles edit-list preroll, including sync samples before the first visible frame.
            // Starting inside a sample clips its reported PTS. Seek to its exact boundary instead.
            reader.timeRange = CMTimeRange(start: pending, end: end)
            output = AVAssetReaderTrackOutput(track: track, outputSettings: attrs)
            session = nil
        }
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw MovieError.unsupportedTrack }
        reader.add(output)
    }

    private func decoded() throws -> CVPixelBuffer {
        guard let session else {
            guard let sample = output.copyNextSampleBuffer(), CMSampleBufferDataIsReady(sample),
                  CMSampleBufferGetPresentationTimeStamp(sample) == pending,
                  let buffer = CMSampleBufferGetImageBuffer(sample) else { throw MovieError.missingPicture }
            return buffer
        }
        var empty = 0
        while reordered[pending] == nil {
            guard reordered.count < 16, let packet = output.copyNextSampleBuffer() else { throw MovieError.missingPicture }
            if CMSampleBufferGetNumSamples(packet) == 0 && empty < 32 { empty += 1; continue }
            guard CMSampleBufferGetNumSamples(packet) == 1, CMSampleBufferDataIsReady(packet) else { throw MovieError.invalidClock }
            let pts = CMSampleBufferGetOutputPresentationTimeStamp(packet)
            var frame: CVPixelBuffer?
            let status = VTDecompressionSessionDecodeFrame(session, sampleBuffer: packet,
                flags: [], infoFlagsOut: nil) { code, flags, image, time, _ in
                    if code == noErr && !flags.contains(.frameDropped) && time == pts { frame = image }
                }
            guard status == noErr, let frame, pts.isNumeric else { throw MovieError.hardwareDecoderRequired }
            if !verified {
                var property: CFTypeRef?
                guard VTSessionCopyProperty(session, key: kVTDecompressionPropertyKey_UsingHardwareAcceleratedVideoDecoder,
                    allocator: nil, valueOut: &property) == noErr, property as? Bool == true else {
                    throw MovieError.hardwareDecoderRequired
                }
                verified = true
                if ProcessInfo.processInfo.environment["OPENFILM_VT_AUDIT"] == "1" {
                    FileHandle.standardError.write(Data("MovieReader UsingHardwareAcceleratedVideoDecoder=true\n".utf8))
                }
            }
            if pts >= pending {
                guard reordered[pts] == nil else { throw MovieError.invalidClock }
                reordered[pts] = frame
            }
        }
        guard let result = reordered.removeValue(forKey: pending) else { throw MovieError.missingPicture }
        return result
    }

    deinit {
        if let session { VTDecompressionSessionInvalidate(session) }
        if reader.status == .reading { reader.cancelReading() }
    }

    func next() throws -> CVPixelBuffer {
        guard index < times.count else { throw MovieError.invalidRequest }
        if index == 0 && !reader.startReading() { throw MovieError.missingPicture }
        let target = min(max(CMTime(value: times[index], timescale: 1_000_000), begins), stays)
        while pending <= target {
            try autoreleasepool {
                let buffer = try decoded()
                guard CVPixelBufferGetPixelFormatType(buffer) == format, CVPixelBufferGetPlaneCount(buffer) == 2,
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
