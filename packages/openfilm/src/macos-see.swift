/*
 * What is in a picture, told by the Mac's own Vision: things and places by name (its taxonomy of 1,303), words that can be
 * read in it, and a print two pictures are compared by. Nothing is fetched and nothing leaves this computer.
 *
 * Asked a line at a time, answered a line at a time, so that one process does for a whole library:
 *   → {"path": "/…/beach.jpg"}  or  {"path": "/…/clip.mp4", "every": 2000}      `every`: ms between two looks at a clip
 *   ← {"path": "…", "frames": [{"ms": 0, "is": {"beach": 79}, "says": "OPEN"}], "print": "base64"}     or {"path": "…", "error": "…"}
 */
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import Vision

struct Asked: Decodable { let path: String; let every: Int? }
struct Frame: Encodable { let ms: Int; let `is`: [String: Int]; let says: String? }
struct Told: Encodable { let path: String; var frames: [Frame]?; var print: String?; var error: String? }

/// A look is taken at this size: as much as Vision reads of a picture, and a page's words can still be read.
let side = 1024
/// A clip is looked at this many times at the most, however long it is.
let most = 240

@main struct See {
    static func main() async {
        let out = JSONEncoder()
        while let line = readLine(strippingNewline: true) {
            guard let asked = try? JSONDecoder().decode(Asked.self, from: Data(line.utf8)) else { continue }
            var told = Told(path: asked.path)
            do {
                if let every = asked.every { try await clip(asked.path, every: every, into: &told) } else { try still(asked.path, into: &told) }
            } catch { told.error = String(describing: error) }
            if var bytes = try? out.encode(told) { bytes.append(10); FileHandle.standardOutput.write(bytes) }
        }
    }

    enum Failed: Error { case unreadable }

    static func still(_ path: String, into told: inout Told) throws {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: side, kCGImageSourceCreateThumbnailWithTransform: true]
        guard let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw Failed.unreadable }
        let (frame, print) = look(image, ms: 0, reads: true, prints: true)
        told.frames = [frame]
        told.print = print
    }

    static func clip(_ path: String, every: Int, into told: inout Told) async throws {
        let asset = AVURLAsset(url: URL(fileURLWithPath: path))
        let length = Int(try await asset.load(.duration).seconds * 1000)
        guard length > 0 else { throw Failed.unreadable }
        let step = max(every, length / most)
        let reader = AVAssetImageGenerator(asset: asset)
        reader.appliesPreferredTrackTransform = true
        reader.maximumSize = CGSize(width: side, height: side)
        /* the nearest picture there is, not the very one: many times faster, and as good for this */
        reader.requestedTimeToleranceBefore = CMTime(value: CMTimeValue(step / 2), timescale: 1000)
        reader.requestedTimeToleranceAfter = CMTime(value: CMTimeValue(step / 2), timescale: 1000)
        var frames: [Frame] = []
        var at = min(step / 2, length / 2)
        while at < length {
            var actual = CMTime.zero
            if let image = try? reader.copyCGImage(at: CMTime(value: CMTimeValue(at), timescale: 1000), actualTime: &actual) {
                /* its words are read at every third look: that takes longer than all the rest */
                let (frame, print) = look(image, ms: at, reads: frames.count % 3 == 0, prints: frames.count == 0)
                frames.append(frame)
                if let print { told.print = print }
            }
            at += step
        }
        guard !frames.isEmpty else { throw Failed.unreadable }
        told.frames = frames
    }

    static func look(_ image: CGImage, ms: Int, reads: Bool, prints: Bool) -> (Frame, String?) {
        let things = VNClassifyImageRequest()
        let words = VNRecognizeTextRequest()
        words.recognitionLevel = .accurate
        words.recognitionLanguages = ["zh-Hans", "en-US", "ja-JP", "ko-KR"]
        let print = VNGenerateImageFeaturePrintRequest()
        var asks: [VNRequest] = [things]
        if reads { asks.append(words) }
        if prints { asks.append(print) }
        try? VNImageRequestHandler(cgImage: image).perform(asks)
        var found: [String: Int] = [:]
        for one in things.results ?? [] where one.confidence >= 0.3 || one.hasMinimumPrecision(0.7, forRecall: 0.1) { found[one.identifier] = Int((one.confidence * 100).rounded()) }
        let read = !reads ? "" : (words.results ?? []).compactMap { $0.topCandidates(1).first }.filter { $0.confidence >= 0.5 }.map(\.string).joined(separator: " ")
        return (Frame(ms: ms, is: found, says: read.isEmpty ? nil : String(read.prefix(400))), prints ? small(print.results?.first) : nil)
    }

    /// A print as one byte a number, its length taken out: two are as like as their bytes point the same way.
    static func small(_ print: VNFeaturePrintObservation?) -> String? {
        guard let print, print.elementType == .float else { return nil }
        let numbers = print.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
        let length = sqrt(numbers.reduce(0) { $0 + $1 * $1 })
        guard length > 0 else { return nil }
        let largest = numbers.reduce(0) { max($0, abs($1)) }
        return Data(numbers.map { UInt8(bitPattern: Int8(max(-127, min(127, ($0 / largest) * 127)))) }).base64EncodedString()
    }
}
