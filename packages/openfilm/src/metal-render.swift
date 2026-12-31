// A short SDR timeline, in display order. Chromium supplies the animation samples and
// transparent page images. Only uncompressed pixels pass between the decoders and encoder.
import Foundation
import Metal
import CoreVideo
import ImageIO
import AVFoundation
import VideoToolbox

private struct Layer: Decodable {
    enum Fit: String, Decodable { case cover, contain, fill }
    let movie: Int?
    let still: Int?
    // Plain footage says where it goes itself. Anything more is one of the job's looks.
    let params: [Float]?
    let fit: Fit?
    let look: Int?
    // The footage's size upright, as the page that placed this look has it.
    let size: [Int]?
    // What its colours go through, one of the job's.
    let grade: Int?
    // How its numbers become colours, for footage that does not say it all itself: 709, 601 or 2020.
    let matrix: Int?
    // What it fills the stage behind it with. Neither params nor a look with it: that alone shows. Neither footage nor a
    // photo, and it is a page of one colour.
    let behind: Behind?
}
private struct Job: Decodable {
    let width, height: Int
    /// Delivery pixels to one of the page's; 1 when left out.
    let raster: Float?
    let draftLayer: Bool?
    let requireHardwareDecoder: Bool?
    let overlay: Data?
    let overlays: [Data]?
    let overlayIndices: [Int]?
    let pages: LivePages?
    let movies: [MovieRequest]
    let stills: [StillRequest]?
    let looks: [[Float]]?
    /// Each the .cube files of one grade, in order.
    let grades: [[String]]?
    let frames: [[Layer]]
    let delivery: Delivery?
}

/// Pages a browser is still drawing, handed over as it goes: room for a few of its pictures in memory both can see. Each
/// frame's line on standard input says in which its page is, `=` for the one before it and `-` for none.
private struct LivePages: Decodable {
    let memory: String
    /// How many, how far apart, and the bytes from one row to the next.
    let slots, place, stride: Int
}

private struct Delivery: Decodable {
    let num, den, gop, quality, trackScale: Int
    /// Frames that begin anew beside the first: the page cuts within this part.
    let keys: [Int]?

    func time(_ frame: Int) -> CMTime {
        CMTime(value: Int64(frame * den), timescale: Int32(num))
    }
}

private enum Failure: Error { case plan, device, texture, overlay, render, output }

// Read the actual quantized alpha, including one-level shadows. This buffer
// is still owned by the completed draw until the frame has left the pipe.
private func coverage(_ buffer: MTLBuffer, _ width: Int, _ height: Int) -> String {
    let bytes = buffer.contents().assumingMemoryBound(to: UInt8.self)
    var left = width, top = height, right = -1, bottom = -1
    var minimum: UInt8 = 255
    for y in 0..<height {
        let row = bytes.advanced(by: 4 * y * width + 3)
        var first = width, last = -1
        for x in 0..<width {
            let alpha = row[4 * x]
            minimum = min(minimum, alpha)
            if alpha != 0 {
                first = min(first, x)
                last = x
            }
        }
        if last >= 0 {
            left = min(left, first)
            right = max(right, last)
            top = min(top, y)
            bottom = y
        }
    }
    return "+\(minimum) \(left) \(top) \(right + 1) \(bottom + 1)\n"
}

private let shader = """
struct Layer {
    float4 box, uv, style, clip, ab, cd, ellipse, mask, fx[6];
};

float3 grade(float3 c, float4 f) {
    float a = f.y;
    if (f.x == 1) return (c - 0.5) * a + 0.5;
    if (f.x == 2) return c * a;
    if (f.x == 3) return mix(float3(dot(c, float3(.213, .715, .072))), c, a);
    if (f.x == 4) {
        float3 sepia(dot(c, float3(.393, .769, .189)), dot(c, float3(.349, .686, .168)),
                     dot(c, float3(.272, .534, .131)));
        return mix(c, sepia, a);
    }
    // CSS hue-rotate. Sine and cosine are constant across a layer.
    float3 lum = float3(.213, .715, .072);
    float3 perp(dot(c, float3(-.213, -.715, .928)), dot(c, float3(.143, .140, -.283)),
                dot(c, float3(-.787, .715, .072)));
    return mix(float3(dot(c, lum)), c, f.z) + perp * f.w;
}

float edge(float2 p, float2 a, float2 b) {
    float2 d = normalize(b - a);
    return dot(p - a, float2(-d.y, d.x));
}

float3 draw(float3 base, float2 pos, constant Layer& l, texture2d<float> y, texture2d<float> uv,
            device const packed_float3* table, uint4 edges, thread float& coverage, bool isolated) {
    float2 size = l.box.zw;
    float2 corner = l.box.xy + size * (0.5 - l.style.x * 0.5);
    // The picture's own rectangle on the stage: outside it a letterbox is transparent, including when another
    // video is underneath. The box cuts a larger one, keeping every pixel it touches.
    float2 local = pos - l.uv.xy;
    if (any(local < 0) || any(local >= l.uv.zw) || any(pos < floor(corner + 1e-3))
        || any(pos >= ceil(corner + size * l.style.x - 1e-3))) return base;
    // The browser snaps the origin of a scaled video to a device pixel.
    float2 p = (pos - round(corner)) / l.style.x;
    float alpha = l.style.y;
    if (l.mask.z == 1) {
        // Rectangular clips use a scissor encompassing every touched pixel.
        if (any(p < floor(l.clip.xy)) || any(p >= ceil(l.clip.zw))) return base;
    } else if (l.mask.z == 2) {
        alpha *= saturate((l.clip.z - distance(p, l.clip.xy)) * l.style.x + 0.5);
    } else if (l.mask.z == 3) {
        // The half-plane approximation can otherwise add a pixel beyond a
        // sharp vertex. A pixel outside the polygon's bounds has zero area.
        if (isolated) {
            float2 lo = min(min(l.ab.xy, l.ab.zw), min(l.cd.xy, l.cd.zw));
            float2 hi = max(max(l.ab.xy, l.ab.zw), max(l.cd.xy, l.cd.zw));
            if (any(p + 0.5 / l.style.x <= lo) || any(p - 0.5 / l.style.x >= hi)) return base;
        }
        float d = min(min(edge(p, l.ab.xy, l.ab.zw), edge(p, l.ab.zw, l.cd.xy)),
                      min(edge(p, l.cd.xy, l.cd.zw), edge(p, l.cd.zw, l.ab.xy)));
        alpha *= saturate(d * l.style.x + 0.5);
    }
    if (l.ellipse.z > 0) {
        float r = length((p - l.ellipse.xy) / l.ellipse.zw);
        alpha *= saturate((l.mask.y - r) / (l.mask.y - l.mask.x));
    }
    if (alpha <= 0) return base;
    // Everything above is in the shown picture's axes, the sample in the coded one's.
    float3 rgb = footage(local / l.uv.zw, int(l.style.w), y, uv, table, edges);
    for (int i = 0; i < 6 && l.fx[i].x != 0; ++i) rgb = saturate(grade(rgb, l.fx[i]));
    // A draft stores the isolated layer as straight RGBA. Its editor applies
    // coverage when placing it above the other, independently movable tracks.
    if (isolated) {
        coverage = alpha;
        return rgb;
    }
    if (l.style.z == 1) rgb = 1.0 - (1.0 - base) * (1.0 - rgb);
    return mix(base, rgb, alpha);
}

kernel void compose(texture2d<float> y0 [[texture(0)]], texture2d<float> uv0 [[texture(1)]],
                    texture2d<float> y1 [[texture(2)]], texture2d<float> uv1 [[texture(3)]],
                    texture2d<float> y2 [[texture(4)]], texture2d<float> uv2 [[texture(5)]],
                    texture2d<float, access::read> overlay [[texture(6)]],
                    constant Layer* layers [[buffer(0)]], constant uint4& info [[buffer(1)]],
                    device uchar4* output [[buffer(2)]], device const packed_float3* table [[buffer(4)]],
                    constant uint4& edges [[buffer(5)]], uint2 pixel [[thread_position_in_grid]]) {
    float2 p = float2(pixel) + .5;
    float3 c = float3(0);
    float coverage = info.w == 0 ? 1.0 : 0.0;
    if (info.y > 0) c = draw(c, p, layers[0], y0, uv0, table, edges, coverage, info.w != 0);
    if (info.y > 1) c = draw(c, p, layers[1], y1, uv1, nullptr, uint4(0), coverage, false);
    if (info.y > 2) c = draw(c, p, layers[2], y2, uv2, nullptr, uint4(0), coverage, false);
    if (info.z > 0) {
        float4 ink = overlay.read(pixel);
        c = c * (1 - ink.a) + ink.rgb;
    }
    output[pixel.y * info.x + pixel.x] = uchar4(round(saturate(float4(c.bgr, coverage)) * 255));
}

// One plain layer over the picture so far, among looks (metal-looks.swift) or graded.
kernel void over(texture2d<float> y [[texture(0)]], texture2d<float> uv [[texture(1)]],
                 constant Layer& layer [[buffer(0)]], constant uint& width [[buffer(1)]],
                 device uchar4* output [[buffer(2)]], device const packed_float3* table [[buffer(4)]],
                 constant uint4& edges [[buffer(5)]], uint2 pixel [[thread_position_in_grid]]) {
    device uchar4& at = output[pixel.y * width + pixel.x];
    float coverage = 1;
    float3 c = draw(float3(at.zyx) / 255, float2(pixel) + .5, layer, y, uv, table, edges, coverage, false);
    at = uchar4(round(saturate(float4(c.bgr, 1)) * 255));
}

// The film's pages over all of it.
kernel void ink(texture2d<float, access::read> page [[texture(0)]], constant uint& width [[buffer(1)]],
                device uchar4* output [[buffer(2)]], uint2 pixel [[thread_position_in_grid]]) {
    device uchar4& at = output[pixel.y * width + pixel.x];
    float4 ink = page.read(pixel);
    at = uchar4(round(saturate(float4(float3(at.xyz) / 255 * (1 - ink.a) + ink.bgr, 1)) * 255));
}
"""

// Each active clip has just one outstanding read. Preparing the next cuts hides
// GOP preroll without decoding the whole timeline into memory.
private final class Input {
    private var reader: MovieReader?
    private var result: Result<CVPixelBuffer, Error>?
    private let ready = DispatchSemaphore(value: 0)
    private var left: Int
    let turn: Int
    let deep: Bool
    private let display: Bool
    private let matrix: Int?

    init(_ request: MovieRequest, requireHardwareDecoder: Bool) throws {
        let reader = try MovieReader(request, requireHardwareDecoder: requireHardwareDecoder)
        self.reader = reader
        (turn, deep, display, matrix) = (reader.turn, reader.deep, reader.display, reader.matrix)
        self.left = request.times.count
    }

    /// What kind of footage it is to a shader (metal-colors.swift). Its colours are the stage's as it says itself, or as
    /// the planner knows, or go through a table to them.
    func kind(_ layer: Layer) throws -> Float {
        let matrix = layer.matrix ?? self.matrix ?? 709
        guard [709, 601, 2020].contains(matrix), self.matrix == nil || self.matrix == matrix,
              display || layer.grade != nil || (layer.matrix != nil && matrix != 2020) else { throw Failure.plan }
        return Float((matrix == 601 ? 1 : 0) + 2 * turn + (matrix == 2020 ? 8 : 0) + (deep ? 16 : 0))
    }

    func read() {
        guard let reader else { return }
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            result = Result { try autoreleasepool { try reader.next() } }
            ready.signal()
        }
    }

    func next() throws -> CVPixelBuffer {
        guard left > 0 else { throw Failure.plan }
        ready.wait()
        guard let sample = result else { throw Failure.render }
        let frame = try sample.get()
        result = nil
        left -= 1
        if left > 0 { read() }
        else { reader = nil }
        return frame
    }
}

// The regular BGRA compositor and the delivery shader are compiled separately.
// The latter consumes exactly the rounded SDR pixels produced by compose, in
// private GPU memory. One thread owns a whole 2x2 block and its chroma sample.
private let deliveryShader = """
#include <metal_stdlib>
using namespace metal;
kernel void to709(device const uchar4* bgra [[buffer(0)]],
                  texture2d<float, access::write> luma [[texture(0)]],
                  texture2d<float, access::write> chroma [[texture(1)]],
                  uint2 block [[thread_position_in_grid]]) {
    uint2 origin = block * 2u;
    float2 sum = float2(0.0);
    for (uint y = 0; y < 2; ++y) {
        for (uint x = 0; x < 2; ++x) {
            uint2 p = origin + uint2(x, y);
            float3 c = float3(bgra[p.y * luma.get_width() + p.x].zyx) / 255.0;
            float v = dot(c, float3(0.2126, 0.7152, 0.0722));
            luma.write(float4(round(16.0 + 219.0 * v) / 255.0, 0, 0, 1), p);
            sum += (c.br - v) / float2(1.8556, 1.5748);
        }
    }
    chroma.write(float4(round(128.0 + 56.0 * sum) / 255.0, 0, 1), block);
}
"""

// The maximum job is a single ten-second window. Collect only compressed
// samples, in a bounded store, and mux them after the hardware has drained.
// No file IO or writer backpressure occurs inside a compression callback.
private final class Packets {
    private let lock = NSLock()
    private var bytes = 0
    private var failed = false
    private var samples = [CMSampleBuffer]()

    func receive(_ status: OSStatus, _ flags: VTEncodeInfoFlags, _ sample: CMSampleBuffer?) {
        lock.lock()
        defer { lock.unlock() }
        guard !failed, status == noErr, !flags.contains(.frameDropped), let sample,
              CMSampleBufferDataIsReady(sample), CMSampleBufferGetNumSamples(sample) == 1,
              samples.count < 600 else { failed = true; return }
        bytes += CMSampleBufferGetTotalSampleSize(sample)
        guard bytes <= 96 * 1024 * 1024 else { failed = true; return }
        samples.append(sample)
    }

    func drain(_ count: Int) throws -> [CMSampleBuffer] {
        lock.lock()
        defer { lock.unlock() }
        guard !failed, samples.count == count else { throw Failure.output }
        let result = samples
        samples.removeAll()
        return result
    }
}

private final class MovieOutput {
    private let session: VTCompressionSession
    private let packets = Packets()
    private let settings: Delivery
    private let keys: Set<Int>

    init(_ job: Job, _ settings: Delivery, _ attributes: CFDictionary) throws {
        self.settings = settings
        keys = Set(settings.keys ?? [])
        let spec = [kVTVideoEncoderSpecification_RequireHardwareAcceleratedVideoEncoder as String: true]
        var created: VTCompressionSession?
        guard VTCompressionSessionCreate(allocator: nil, width: Int32(job.width), height: Int32(job.height),
            codecType: kCMVideoCodecType_H264, encoderSpecification: spec as CFDictionary,
            imageBufferAttributes: attributes, compressedDataAllocator: nil, outputCallback: nil,
            refcon: nil, compressionSessionOut: &created) == noErr, let created else { throw Failure.device }
        session = created
        func set(_ key: CFString, _ value: CFTypeRef) throws {
            guard VTSessionSetProperty(created, key: key, value: value) == noErr else { throw Failure.device }
        }
        try set(kVTCompressionPropertyKey_ProfileLevel, kVTProfileLevel_H264_High_AutoLevel)
        // What FFmpeg asks of the same encoder and no more: no B-frames, and no expected frame rate, which above 30 a
        // second alone raises the level. The parameter sets are then the same bytes, and a part written here joins one
        // that FFmpeg wrote.
        try set(kVTCompressionPropertyKey_AllowFrameReordering, kCFBooleanFalse)
        try set(kVTCompressionPropertyKey_MaxKeyFrameInterval, NSNumber(value: settings.gop))
        try set(kVTCompressionPropertyKey_ColorPrimaries, kCVImageBufferColorPrimaries_ITU_R_709_2)
        try set(kVTCompressionPropertyKey_TransferFunction, kCVImageBufferTransferFunction_ITU_R_709_2)
        try set(kVTCompressionPropertyKey_YCbCrMatrix, kCVImageBufferYCbCrMatrix_ITU_R_709_2)
        try set(kVTCompressionPropertyKey_Quality, NSNumber(value: Double(settings.quality) / 100))
        guard VTCompressionSessionPrepareToEncodeFrames(created) == noErr else { throw Failure.device }
    }

    deinit { VTCompressionSessionInvalidate(session) }

    func submit(_ pixel: CVPixelBuffer, frame: Int) throws {
        let key = keys.contains(frame) ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil
        let status = VTCompressionSessionEncodeFrame(session, imageBuffer: pixel,
            presentationTimeStamp: settings.time(frame), duration: settings.time(1), frameProperties: key,
            infoFlagsOut: nil) { [packets] status, flags, sample in
                packets.receive(status, flags, sample)
            }
        guard status == noErr else { throw Failure.output }
    }

    func flush(_ time: CMTime) throws {
        guard VTCompressionSessionCompleteFrames(session, untilPresentationTimeStamp: time) == noErr else {
            throw Failure.output
        }
    }

    func finish(_ count: Int) throws {
        try flush(.invalid)
        let samples = try packets.drain(count)
        guard let first = samples.first, let hint = CMSampleBufferGetFormatDescription(first) else { throw Failure.output }
        let path = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("movie.mp4")
        let writer = try AVAssetWriter(outputURL: path, fileType: .mp4)
        writer.movieTimeScale = Int32(settings.trackScale)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: hint)
        input.mediaTimeScale = Int32(settings.trackScale)
        guard writer.canAdd(input) else { throw Failure.output }
        writer.add(input)
        guard writer.startWriting() else { throw Failure.output }
        writer.startSession(atSourceTime: .zero)
        // VideoToolbox delivers compression callbacks in decode order. Keep the
        // original PTS/DTS and the last duration.
        for sample in samples {
            while !input.isReadyForMoreMediaData {
                guard writer.status == .writing else { throw Failure.output }
                Thread.sleep(forTimeInterval: 0.001)
            }
            guard input.append(sample) else { throw Failure.output }
        }
        input.markAsFinished()
        writer.endSession(atSourceTime: settings.time(count))
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        done.wait()
        guard writer.status == .completed else { throw Failure.output }
    }
}

private final class NativeDelivery {
    let output: MovieOutput
    let pipeline: MTLComputePipelineState
    let pool: CVPixelBufferPool
    let settings: Delivery

    init(_ job: Job, _ settings: Delivery, _ device: MTLDevice) throws {
        guard job.draftLayer != true, (2...600).contains(job.frames.count),
              job.width.isMultiple(of: 2), job.height.isMultiple(of: 2),
              [1, 1001].contains(settings.den), (1...120120).contains(settings.num),
              (1...Int(Int32.max)).contains(settings.trackScale),
              (settings.trackScale * settings.den).isMultiple(of: settings.num),
              (1...240).contains(settings.gop), [64, 72].contains(settings.quality) else { throw Failure.plan }
        self.settings = settings
        guard let fn = try device.makeLibrary(source: deliveryShader, options: nil).makeFunction(name: "to709")
            else { throw Failure.device }
        pipeline = try device.makeComputePipelineState(function: fn)
        let attributes: [String: Any] = [
            kCVPixelBufferWidthKey as String: job.width,
            kCVPixelBufferHeightKey as String: job.height,
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
            kCVPixelBufferIOSurfacePropertiesKey as String: [String: Any](),
            kCVPixelBufferMetalCompatibilityKey as String: true
        ]
        var created: CVPixelBufferPool?
        guard CVPixelBufferPoolCreate(nil, nil, attributes as CFDictionary, &created) == kCVReturnSuccess,
              let created else { throw Failure.device }
        pool = created
        output = try MovieOutput(job, settings, attributes as CFDictionary)
    }

    func convert(_ cmd: MTLCommandBuffer, _ buffer: MTLBuffer, _ cache: CVMetalTextureCache,
                 frame: Int) throws -> (CVPixelBuffer, [CVMetalTexture]) {
        // Never reuse a surface while the compression session retains it.
        // Bound pool growth and drain older frames under decoder/encoder pressure.
        let limit = [kCVPixelBufferPoolAllocationThresholdKey as String: 12] as CFDictionary
        var destination: CVPixelBuffer?
        var status = CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nil, pool, limit, &destination)
        if status == kCVReturnWouldExceedAllocationThreshold && frame >= 6 {
            try output.flush(settings.time(frame - 6))
            CVMetalTextureCacheFlush(cache, 0)
            status = CVPixelBufferPoolCreatePixelBufferWithAuxAttributes(nil, pool, limit, &destination)
        }
        guard status == kCVReturnSuccess, let destination else { throw Failure.device }
        CVBufferSetAttachment(destination, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2, .shouldPropagate)
        CVBufferSetAttachment(destination, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_ITU_R_709_2, .shouldPropagate)
        CVBufferSetAttachment(destination, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_709_2, .shouldPropagate)
        var textures = [CVMetalTexture]()
        guard let encoder = cmd.makeComputeCommandEncoder() else { throw Failure.render }
        encoder.setComputePipelineState(pipeline)
        encoder.setBuffer(buffer, offset: 0, index: 0)
        let writable = [kCVMetalTextureUsage as String: MTLTextureUsage.shaderWrite.rawValue] as CFDictionary
        for plane in 0...1 {
            var ref: CVMetalTexture?
            let result = CVMetalTextureCacheCreateTextureFromImage(nil, cache, destination, writable,
                plane == 0 ? .r8Unorm : .rg8Unorm, CVPixelBufferGetWidthOfPlane(destination, plane),
                CVPixelBufferGetHeightOfPlane(destination, plane), plane, &ref)
            guard result == kCVReturnSuccess, let ref, let texture = CVMetalTextureGetTexture(ref) else {
                encoder.endEncoding()
                throw Failure.texture
            }
            textures.append(ref)
            encoder.setTexture(texture, index: plane)
        }
        encoder.dispatchThreads(MTLSize(width: CVPixelBufferGetWidthOfPlane(destination, 1),
                                         height: CVPixelBufferGetHeightOfPlane(destination, 1), depth: 1),
                                threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        encoder.endEncoding()
        return (destination, textures)
    }
}

// Declared with a variable argument, which Swift leaves out; opening what is there already takes none.
@_silgen_name("shm_open") private func openShared(_ name: UnsafePointer<CChar>, _ flags: Int32) -> Int32

/// Standard input, a line at a time.
private final class Lines {
    private var rest = Data(), looked = 0, ended = false

    /// Whether the next line is still to be written.
    var waiting: Bool {
        if ended || rest.contains(10) { return false }
        var input = pollfd(fd: STDIN_FILENO, events: Int16(POLLIN), revents: 0)
        return poll(&input, 1, 0) == 0
    }

    func next() -> Data? {
        while true {
            if let end = rest[(rest.startIndex + looked)...].firstIndex(of: 10) {
                let line = Data(rest[..<end])
                rest = Data(rest[(end + 1)...])
                looked = 0
                return line
            }
            looked = rest.count
            if ended { return rest.isEmpty ? nil : take() }
            let more = FileHandle.standardInput.availableData
            if more.isEmpty { ended = true } else { rest.append(more) }
        }
    }

    /// What is left, its end unsaid.
    private func take() -> Data {
        defer { rest = Data(); looked = 0 }
        return rest
    }
}

/// The browser's pictures where it put them: the chip reads them there.
private final class Live {
    private let places: [MTLTexture]
    private let lines: Lines
    private var last: MTLTexture?

    init(_ pages: LivePages, _ lines: Lines, width: Int, height: Int, _ device: MTLDevice) throws {
        let step = device.minimumLinearTextureAlignment(for: .bgra8Unorm)
        guard (2...32).contains(pages.slots), (width * 4...width * 4 + 4096).contains(pages.stride), pages.stride.isMultiple(of: step),
              (pages.stride * height...pages.stride * height + 1 << 20).contains(pages.place), pages.place.isMultiple(of: step) else { throw Failure.plan }
        let size = Int(getpagesize()), bytes = (pages.place * pages.slots + size - 1) / size * size
        let file = openShared(pages.memory, O_RDWR)
        guard file >= 0 else { throw Failure.overlay }
        // Both have it now: with its name gone it goes with the last of them, however that one ends.
        shm_unlink(pages.memory)
        defer { close(file) }
        var about = stat()
        guard fstat(file, &about) == 0, Int(about.st_size) >= bytes,
              let memory = mmap(nil, bytes, PROT_READ | PROT_WRITE, MAP_SHARED, file, 0), memory != MAP_FAILED,
              let buffer = device.makeBuffer(bytesNoCopy: memory, length: bytes, options: .storageModeShared,
                                             deallocator: { memory, length in munmap(memory, length) }) else { throw Failure.overlay }
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false)
        desc.storageMode = .shared
        desc.usage = .shaderRead
        places = try (0..<pages.slots).map { slot in
            guard let texture = buffer.makeTexture(descriptor: desc, offset: slot * pages.place, bytesPerRow: pages.stride) else { throw Failure.texture }
            return texture
        }
        self.lines = lines
    }

    var waiting: Bool { lines.waiting }

    func next() throws -> MTLTexture? {
        guard let line = lines.next() else { throw Failure.overlay }
        let word = String(decoding: line, as: UTF8.self)
        if word == "-" { return nil }
        if word == "=" {
            guard let last else { throw Failure.overlay }
            return last
        }
        guard let slot = Int(word), places.indices.contains(slot) else { throw Failure.overlay }
        last = places[slot]
        return last
    }
}

private final class Renderer {
    let device: MTLDevice
    let queue: MTLCommandQueue
    let pipeline: MTLComputePipelineState
    /// What draws clips one at a time, for a film with more than plain footage.
    private let passes: (looks: Looks, over: MTLComputePipelineState, ink: MTLComputePipelineState)?
    private var stills = [Still?]()
    private let grades: [Grade]
    let delivery: NativeDelivery?
    let cache: CVMetalTextureCache
    let blank: MTLTexture
    private var recent = [(index: Int, texture: MTLTexture)]()
    private let live: Live?
    let job: Job

    init(_ job: Job, _ lines: Lines) throws {
        self.job = job
        guard job.pages == nil || (job.overlay == nil && job.overlays == nil && job.overlayIndices == nil) else { throw Failure.plan }
        if job.overlays != nil || job.overlayIndices != nil {
            guard job.overlay == nil, let images = job.overlays, images.count <= 64,
                  let indices = job.overlayIndices, indices.count == job.frames.count,
                  indices.allSatisfy({ $0 == -1 || images.indices.contains($0) }) else { throw Failure.plan }
        }
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { throw Failure.device }
        let library = try device.makeLibrary(source: colorsShader + shader, options: nil)
        func made(_ name: String) throws -> MTLComputePipelineState {
            guard let function = library.makeFunction(name: name) else { throw Failure.device }
            return try device.makeComputePipelineState(function: function)
        }
        self.device = device
        self.queue = queue
        self.pipeline = try made("compose")
        self.passes = job.frames.contains { !Renderer.simple($0) }
            ? (looks: try Looks(device), over: try made("over"), ink: try made("ink")) : nil
        self.grades = (job.grades ?? []).map { Grade($0, device) }
        self.delivery = try job.delivery.map { try NativeDelivery(job, $0, device) }
        var cache: CVMetalTextureCache?
        guard CVMetalTextureCacheCreate(nil, nil, device, nil, &cache) == kCVReturnSuccess, let cache else {
            throw Failure.texture
        }
        self.cache = cache
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm,
            width: 1, height: 1, mipmapped: false)
        guard let blank = device.makeTexture(descriptor: desc) else { throw Failure.texture }
        self.blank = blank
        self.live = try job.pages.map { try Live($0, lines, width: job.width, height: job.height, device) }
    }

    // Keep a pair of frequently alternating pages resident. Each miss creates a new immutable
    // texture: evicting a page must not overwrite one still being read by a submitted frame.
    private func overlay(at frame: Int) throws -> MTLTexture? {
        if let live { return try live.next() }
        let index = job.overlayIndices?[frame] ?? (job.overlay == nil ? -1 : 0)
        if index == -1 { return nil }
        if let hit = recent.firstIndex(where: { $0.index == index }) {
            let page = recent.remove(at: hit)
            recent.append(page)
            return page.texture
        }
        let w = job.width, h = job.height
        guard let png = job.overlays?[index] ?? job.overlay,
              let source = CGImageSourceCreateWithData(png as CFData, nil),
              CGImageSourceGetType(source) as String? == "public.png", CGImageSourceGetCount(source) == 1,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil), image.width == w, image.height == h,
              let color = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                space: color, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let bytes = context.data else { throw Failure.overlay }
        context.setBlendMode(.copy)
        context.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm,
            width: w, height: h, mipmapped: false)
        guard let texture = device.makeTexture(descriptor: desc) else { throw Failure.texture }
        texture.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: bytes, bytesPerRow: w * 4)
        if recent.count == 2 { recent.removeFirst() }
        recent.append((index, texture))
        return texture
    }

    /// What a frame is drawn from, kept until the chip is done with it.
    private struct Sources {
        var pixels = [CVPixelBuffer]()
        var textures = [CVMetalTexture]()
        var stills = [MTLTexture]()
    }

    private func planes(_ pixel: CVPixelBuffer, _ input: Input, _ held: inout Sources) throws -> [MTLTexture] {
        held.pixels.append(pixel)
        let formats: [MTLPixelFormat] = input.deep ? [.r16Unorm, .rg16Unorm] : [.r8Unorm, .rg8Unorm]
        return try (0...1).map { plane in
            var ref: CVMetalTexture?
            let status = CVMetalTextureCacheCreateTextureFromImage(nil, cache, pixel, nil,
                formats[plane], CVPixelBufferGetWidthOfPlane(pixel, plane),
                CVPixelBufferGetHeightOfPlane(pixel, plane), plane, &ref)
            guard status == kCVReturnSuccess, let ref, let texture = CVMetalTextureGetTexture(ref) else {
                throw Failure.texture
            }
            held.textures.append(ref)
            return texture
        }
    }

    /// Position a plain layer's fitted content before applying its scale or mask.
    private func placed(_ layer: Layer, _ input: Input, _ pixel: CVPixelBuffer) throws -> [Float] {
        guard var params = layer.params, params.count == 56 else { throw Failure.plan }
        let turn = input.turn
        let coded = [Float(CVPixelBufferGetWidth(pixel)), Float(CVPixelBufferGetHeight(pixel))]
        let w = coded[turn % 2], h = coded[1 - turn % 2]
        // Chromium snaps the painted video's origin and size independently to the page's pixels, then its corner to the
        // stage's. Rounding only the far edge can add a line of footage to a centered letterbox.
        let raster = job.raster ?? 1
        func whole(_ v: Float) -> Float { (v + 0.5).rounded(.down) }
        let fits = [params[2] / w, params[3] / h]
        for axis in 0...1 {
            let box = params[2+axis]
            let fit = layer.fit == .fill ? fits[axis] : layer.fit == .contain ? min(fits[0], fits[1]) : max(fits[0], fits[1])
            let extent = (axis == 0 ? w : h) * fit
            let length = whole(extent / raster) * raster
            guard length > 0 else { throw Failure.plan }
            let offset = whole((box - extent) * params[4+axis] / raster) * raster
            let scale = params[8]
            let center = params[axis] + box * 0.5
            params[4+axis] = whole(center + (offset - box * 0.5) * scale)
            params[6+axis] = length * scale
        }
        params[11] = try input.kind(layer)
        return params
    }

    /// Whether one pass draws a frame: plain footage, up to three clips of it, the lowest graded or not.
    private static func simple(_ layers: [Layer]) -> Bool {
        layers.count <= 3 && layers.allSatisfy { $0.look == nil && $0.behind == nil } && layers.dropFirst().allSatisfy { $0.grade == nil }
    }

    /// Those, with the pages over them.
    private func plain(_ layers: [Layer], _ inputs: [Input], _ page: MTLTexture?, _ isolated: Bool,
                       _ encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer, _ held: inout Sources) throws {
        var params = [Float](repeating: 0, count: 56 * 3)
        var planes = [MTLTexture](repeating: blank, count: 6)
        for (i, layer) in layers.enumerated() {
            guard let movie = layer.movie, inputs.indices.contains(movie) else { throw Failure.plan }
            let pixel = try inputs[movie].next()
            params.replaceSubrange(i*56..<(i+1)*56, with: try placed(layer, inputs[movie], pixel))
            planes.replaceSubrange(2*i...2*i+1, with: try self.planes(pixel, inputs[movie], &held))
        }
        encoder.setComputePipelineState(pipeline)
        try color(layers.first, encoder)
        for (slot, plane) in planes.enumerated() { encoder.setTexture(plane, index: slot) }
        encoder.setTexture(page ?? blank, index: 6)
        var info = SIMD4<UInt32>(UInt32(job.width), UInt32(layers.count), page == nil ? 0 : 1, isolated ? 1 : 0)
        encoder.setBytes(params, length: params.count * MemoryLayout<Float>.size, index: 0)
        encoder.setBytes(&info, length: MemoryLayout.size(ofValue: info), index: 1)
        encoder.setBuffer(buffer, offset: 0, index: 2)
        everywhere(encoder)
    }

    private func everywhere(_ encoder: MTLComputeCommandEncoder) {
        encoder.dispatchThreads(MTLSize(width: job.width, height: job.height, depth: 1),
                                threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
    }

    /// A clip's grade, for whatever draws it next.
    private func color(_ layer: Layer?, _ encoder: MTLComputeCommandEncoder) throws {
        var edges = SIMD4<UInt32>()
        if let index = layer?.grade {
            guard grades.indices.contains(index) else { throw Failure.plan }
            let tables = try grades[index].tables()
            edges = tables.edges
            encoder.setBuffer(tables.colors, offset: 0, index: 4)
        } else {
            encoder.setBytes(&edges, length: MemoryLayout.size(ofValue: edges), index: 4)
        }
        encoder.setBytes(&edges, length: MemoryLayout.size(ofValue: edges), index: 5)
    }

    /// Any other frame, one clip after another over the stage's black (or over nothing, for a clip drawn on its own).
    private func stacked(_ layers: [Layer], _ inputs: [Input], _ page: MTLTexture?, _ isolated: Bool,
                         _ encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer, _ held: inout Sources) throws {
        guard let passes else { throw Failure.plan }
        passes.looks.clear(encoder, buffer, opaque: !isolated, width: job.width, height: job.height)
        let (width, height) = (job.width, job.height)
        func look(_ index: Int) throws -> [Float] {
            guard let looks = job.looks, looks.indices.contains(index) else { throw Failure.plan }
            return looks[index]
        }
        for layer in layers {
            // Its picture first: a photo's, or the next one of its footage.
            let first, second: MTLTexture, size: [Int], footage: (pixel: CVPixelBuffer, kind: Float)?
            if let still = layer.still {
                guard stills.indices.contains(still), let texture = try stills[still]?.texture() else { throw Failure.plan }
                held.stills.append(texture)
                (first, second, size, footage) = (texture, blank, [texture.width, texture.height], nil)
            } else if layer.movie == nil, layer.behind?.ink != nil {
                // A page of one colour: nothing of its own to read.
                (first, second, size, footage) = (blank, blank, [1, 1], nil)
            } else {
                guard let movie = layer.movie, inputs.indices.contains(movie) else { throw Failure.plan }
                let pixel = try inputs[movie].next(), turn = inputs[movie].turn
                let coded = [CVPixelBufferGetWidth(pixel), CVPixelBufferGetHeight(pixel)], planes = try planes(pixel, inputs[movie], &held)
                (first, second, size) = (planes[0], planes[1], [coded[turn % 2], coded[1 - turn % 2]])
                footage = (pixel, try inputs[movie].kind(layer))
            }
            var stage = buffer
            if let behind = layer.behind {
                if behind.together != nil { stage = try passes.looks.apart(encoder, width: width, height: height) }
                try color(layer, encoder)
                let back = try passes.looks.backdrop(behind, first, second, size: SIMD2(Float(size[0]), Float(size[1])), kind: footage?.kind, on: encoder)
                try color(nil, encoder)
                try passes.looks.draw(try look(behind.look), back, blank, on: encoder, stage, width: width, height: height)
                passes.looks.done(back)
            }
            try color(layer, encoder)
            if let index = layer.look {
                var values = try look(index)
                if let footage {
                    guard layer.size == size else { throw Failure.plan }
                    values[lookKind] = footage.kind
                }
                try passes.looks.draw(values, first, second, on: encoder, stage, width: width, height: height)
            } else if layer.params != nil {
                guard !isolated, let footage, let movie = layer.movie else { throw Failure.plan }
                let params = try placed(layer, inputs[movie], footage.pixel)
                encoder.setComputePipelineState(passes.over)
                encoder.setTexture(first, index: 0)
                encoder.setTexture(second, index: 1)
                encoder.setBytes(params, length: params.count * MemoryLayout<Float>.size, index: 0)
                row(encoder, stage)
            } else if layer.behind == nil {
                throw Failure.plan
            }
            if let together = layer.behind?.together { try passes.looks.join(stage, together, on: encoder, buffer, width: width, height: height) }
        }
        if let page {
            encoder.setComputePipelineState(passes.ink)
            encoder.setTexture(page, index: 0)
            row(encoder, buffer)
        }
        if isolated { passes.looks.straighten(encoder, buffer, width: job.width, height: job.height) }
    }

    private func row(_ encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer) {
        var width = UInt32(job.width)
        encoder.setBytes(&width, length: MemoryLayout.size(ofValue: width), index: 1)
        encoder.setBuffer(buffer, offset: 0, index: 2)
        everywhere(encoder)
    }

    func render(_ layers: [Layer], _ inputs: [Input], _ buffer: MTLBuffer, frame: Int) throws -> () throws -> Void {
        let page = try overlay(at: frame)
        let isolated = job.draftLayer == true
        guard !isolated || (layers.count <= 1 && page == nil) else { throw Failure.plan }
        var held = Sources()
        guard let cmd = queue.makeCommandBuffer(), let encoder = cmd.makeComputeCommandEncoder() else {
            throw Failure.render
        }
        do {
            defer { encoder.endEncoding() }
            if Renderer.simple(layers) {
                try plain(layers, inputs, page, isolated, encoder, buffer, &held)
            } else {
                try stacked(layers, inputs, page, isolated, encoder, buffer, &held)
            }
        }
        let surface = try delivery?.convert(cmd, buffer, cache, frame: frame)
        cmd.commit()
        return {
            withExtendedLifetime((held, page, surface)) { cmd.waitUntilCompleted() }
            guard cmd.status == .completed else { throw Failure.render }
            if let delivery = self.delivery {
                guard let surface else { throw Failure.output }
                try delivery.output.submit(surface.0, frame: frame)
                fputs("vt-frame\n", stderr)
                return
            }
            var offset = 0
            while offset < buffer.length {
                let n = Darwin.write(STDOUT_FILENO, buffer.contents() + offset, buffer.length - offset)
                if n < 0 && errno == EINTR { continue }
                guard n > 0 else { throw Failure.output }
                offset += n
            }
            fputs(isolated ? coverage(buffer, self.job.width, self.job.height) : ".\n", stderr)
        }
    }

    func run() throws {
        // Reject an unsupported late cut before reporting any progress. Only
        // start decoding when the cut is within the bounded lookahead.
        let inputs = try job.movies.map { request in
            try autoreleasepool { try Input(request, requireHardwareDecoder: job.requireHardwareDecoder == true) }
        }
        var started = 0
        // Photos too are opened as their cut comes near, and let go of after the last.
        let requests = job.stills ?? []
        stills = Array(repeating: nil, count: requests.count)
        var opened = 0
        var last = [Int](repeating: -1, count: requests.count)
        var halvings = [Float](repeating: 0, count: requests.count)
        for (index, layers) in job.frames.enumerated() {
            for layer in layers {
                guard let still = layer.still else { continue }
                guard requests.indices.contains(still), let look = layer.look, let looks = job.looks,
                      looks.indices.contains(look), looks[look].count == lookLength else { throw Failure.plan }
                last[still] = index
                halvings[still] = max(halvings[still], looks[look][lookHalving])
            }
        }
        let buffers = try (0..<3).map { _ -> MTLBuffer in
            guard let buffer = device.makeBuffer(length: job.width * job.height * 4,
                options: delivery == nil ? .storageModeShared : .storageModePrivate)
                else { throw Failure.device }
            return buffer
        }
        var pending = [() throws -> Void]()
        for (index, layers) in job.frames.enumerated() {
            try autoreleasepool {
                let next = (layers.compactMap(\.movie).max() ?? -1) + 3
                while started < min(inputs.count, next) { inputs[started].read(); started += 1 }
                let still = (layers.compactMap(\.still).max() ?? -1) + 3
                while let halve = passes?.looks.halve, opened < min(requests.count, still) {
                    stills[opened] = Still(requests[opened], queue, halving: halvings[opened], halve)
                    opened += 1
                }
                // What is drawn goes out while the browser is at the next page: only then is its picture's place free again.
                while pending.count == buffers.count || (!pending.isEmpty && live?.waiting == true) { try pending.removeFirst()() }
                pending.append(try render(layers, inputs, buffers[index % buffers.count], frame: index))
                for still in layers.compactMap(\.still) where last[still] == index { stills[still] = nil }
            }
        }
        for finish in pending { try finish() }
        if let delivery {
            try delivery.output.finish(job.frames.count)
            fputs("vt-complete\n", stderr)
        }
    }
}

@main
private struct MetalRender {
    static func main() {
        let words = Array(CommandLine.arguments.dropFirst())
        let requireHardwareDecoder = words.first == "--readable-hardware"
        if words.first == "--readable" || requireHardwareDecoder {
            // A word for each file it is given, in their order.
            var all = [Bool](repeating: false, count: words.count - 1)
            all.withUnsafeMutableBufferPointer { found in
                let found = found
                DispatchQueue.concurrentPerform(iterations: found.count) { i in
                    found[i] = autoreleasepool { readable(words[i + 1], requireHardwareDecoder: requireHardwareDecoder) }
                }
            }
            print(all.map { $0 ? "yes" : "no" }.joined(separator: "\n"))
            return
        }
        do {
            // The job is one line; pages a browser is still drawing are said on the lines after it.
            let lines = Lines()
            guard let said = lines.next() else { throw Failure.plan }
            let job = try JSONDecoder().decode(Job.self, from: said)
            guard (1...4096).contains(job.width), (1...4096).contains(job.height) else { throw Failure.plan }
            let native = words == ["--metal-vt-3"]
            guard native == (job.delivery != nil) else { throw Failure.plan }
            try Renderer(job, lines).run()
        } catch {
            fputs("openfilm-metal: \(error)\n", stderr)
            exit(1)
        }
    }
}
