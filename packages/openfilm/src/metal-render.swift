// A short SDR timeline, in display order. Chromium supplies the animation samples and
// transparent page images. Only uncompressed pixels pass between the decoders and encoder.
import Foundation
import Metal
import CoreVideo
import ImageIO

private struct Layer: Decodable {
    enum Fit: String, Decodable { case cover, contain, fill }
    let movie: Int
    let params: [Float]
    let fit: Fit?
}
private struct Job: Decodable {
    let width, height: Int
    let draftLayer: Bool?
    let overlay: Data?
    let overlays: [Data]?
    let overlayIndices: [Int]?
    let movies: [MovieRequest]
    let frames: [[Layer]]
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
#include <metal_stdlib>
using namespace metal;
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

// The export browser sees SDR sources retagged with the sRGB transfer.
// Convert SMPTE C primaries to the stage's BT.709 primaries in linear light.
float3 onStage(float3 rgb) {
    float3 c = select(pow((rgb + .055) / 1.055, float3(2.4)), rgb / 12.92, rgb <= .04045);
    c = saturate(float3(dot(c, float3(.939542, .050181, .010277)),
                        dot(c, float3(.017772, .965793, .016435)),
                        dot(c, float3(-.001622, -.004370, 1.005992))));
    return select(1.055 * pow(c, float3(1.0/2.4)) - .055, 12.92 * c, c <= .0031308);
}

float3 draw(float3 base, float2 pos, constant Layer& l, texture2d<float> y, texture2d<float> uv, thread float& coverage, bool isolated) {
    float2 size = l.box.zw;
    // The browser snaps the origin of a scaled video to a device pixel.
    float2 p = (pos - round(l.box.xy + size * (0.5 - l.style.x * 0.5))) / l.style.x;
    if (any(p < 0) || any(p >= size)) return base;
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
    constexpr sampler linearSampler(coord::normalized, address::clamp_to_edge, filter::linear);
    // A negative UV extent encodes the contained picture's device rectangle. Leave
    // its letterbox transparent, including when another video is underneath.
    float2 st;
    if (l.uv.z < 0) {
        float2 local = pos - l.uv.xy;
        if (any(local < 0) || any(local >= -l.uv.zw)) return base;
        st = local / -l.uv.zw;
    } else {
        st = l.uv.xy + (p / size) * l.uv.zw;
    }
    float v = y.sample(linearSampler, st).r;
    float2 cbcr = uv.sample(linearSampler, st).rg - 128.0/255.0;
    if (l.mask.w == 0) {
        v = (v * 255.0 - 16.0) / 219.0;
        cbcr *= 255.0/224.0;
    }
    float3 rgb = l.style.w == 1 ?
        v + float3(1.402 * cbcr.y, dot(cbcr, float2(-.344136, -.714136)), 1.772 * cbcr.x) :
        v + float3(1.5748 * cbcr.y, dot(cbcr, float2(-.187324, -.468124)), 1.8556 * cbcr.x);
    rgb = saturate(rgb);
    if (l.style.w == 1) rgb = onStage(rgb);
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
                    device uchar4* output [[buffer(2)]], uint2 pixel [[thread_position_in_grid]]) {
    float2 p = float2(pixel) + .5;
    float3 c = float3(0);
    float coverage = info.w == 0 ? 1.0 : 0.0;
    if (info.y > 0) c = draw(c, p, layers[0], y0, uv0, coverage, info.w != 0);
    if (info.y > 1) c = draw(c, p, layers[1], y1, uv1, coverage, false);
    if (info.y > 2) c = draw(c, p, layers[2], y2, uv2, coverage, false);
    if (info.z > 0) {
        float4 ink = overlay.read(pixel);
        c = c * (1 - ink.a) + ink.rgb;
    }
    output[pixel.y * info.x + pixel.x] = uchar4(round(saturate(float4(c.bgr, coverage)) * 255));
}
"""

// Each active clip has just one outstanding read. Preparing the next cuts hides
// GOP preroll without decoding the whole timeline into memory.
private final class Input {
    private var reader: MovieReader?
    private var result: Result<CVPixelBuffer, Error>?
    private let ready = DispatchSemaphore(value: 0)
    private var left: Int
    let is601: Bool

    init(_ request: MovieRequest) throws {
        let reader = try MovieReader(request)
        self.reader = reader
        self.is601 = reader.is601
        self.left = request.times.count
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

private final class Renderer {
    let device: MTLDevice
    let queue: MTLCommandQueue
    let pipeline: MTLComputePipelineState
    let cache: CVMetalTextureCache
    let blank: MTLTexture
    private var recent = [(index: Int, texture: MTLTexture)]()
    let job: Job

    init(_ job: Job) throws {
        self.job = job
        if job.overlays != nil || job.overlayIndices != nil {
            guard job.overlay == nil, let images = job.overlays, images.count <= 64,
                  let indices = job.overlayIndices, indices.count == job.frames.count,
                  indices.allSatisfy({ $0 == -1 || images.indices.contains($0) }) else { throw Failure.plan }
        }
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(),
              let fn = try device.makeLibrary(source: shader, options: nil).makeFunction(name: "compose") else {
            throw Failure.device
        }
        self.device = device
        self.queue = queue
        self.pipeline = try device.makeComputePipelineState(function: fn)
        var cache: CVMetalTextureCache?
        guard CVMetalTextureCacheCreate(nil, nil, device, nil, &cache) == kCVReturnSuccess, let cache else {
            throw Failure.texture
        }
        self.cache = cache
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm,
            width: 1, height: 1, mipmapped: false)
        guard let blank = device.makeTexture(descriptor: desc) else { throw Failure.texture }
        self.blank = blank
    }

    // Keep a pair of frequently alternating pages resident. Each miss creates a new immutable
    // texture: evicting a page must not overwrite one still being read by a submitted frame.
    private func overlay(at frame: Int) throws -> MTLTexture? {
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

    func render(_ layers: [Layer], _ inputs: [Input], _ buffer: MTLBuffer, frame: Int) throws -> () throws -> Void {
        guard layers.count <= 3 else { throw Failure.plan }
        let page = try overlay(at: frame)
        let isolated = job.draftLayer == true
        guard !isolated || (layers.count == 1 && page == nil) else { throw Failure.plan }
        var params = [Float](repeating: 0, count: 56 * 3)
        var pixels = [CVPixelBuffer]()
        var textures = [CVMetalTexture]()
        var planes = [MTLTexture](repeating: blank, count: 6)
        for (i, layer) in layers.enumerated() {
            guard layer.params.count == 56, inputs.indices.contains(layer.movie) else { throw Failure.plan }
            let pixel = try inputs[layer.movie].next()
            pixels.append(pixel)
            params.replaceSubrange(i*56..<(i+1)*56, with: layer.params)
            // Position the fitted content within the layer before applying its scale or mask.
            let u = i * 56
            let w = Float(CVPixelBufferGetWidth(pixel)), h = Float(CVPixelBufferGetHeight(pixel))
            if layer.fit == .fill {
                params[u+4] = 0
                params[u+5] = 0
                params[u+6] = 1
                params[u+7] = 1
            } else if layer.fit == .contain {
                // Chromium snaps the painted video's origin and size independently. Rounding
                // only the far edge can add a line of footage to a centered letterbox.
                let fit = min(params[u+2] / w, params[u+3] / h)
                for axis in 0...1 {
                    let box = params[u+2+axis]
                    let extent = (axis == 0 ? w : h) * fit
                    let length = extent.rounded()
                    guard length > 0 else { throw Failure.plan }
                    let offset = ((box - extent) * params[u+4+axis]).rounded()
                    let scale = params[u+8]
                    let center = params[u+axis] + box * 0.5
                    params[u+4+axis] = (center + (offset - box * 0.5) * scale).rounded()
                    params[u+6+axis] = -length * scale
                }
            } else {
                let fit = max(params[u+2] / w, params[u+3] / h)
                let sw = params[u+2] / (fit * w), sh = params[u+3] / (fit * h)
                params[u+4] *= 1 - sw
                params[u+5] *= 1 - sh
                params[u+6] = sw
                params[u+7] = sh
            }
            params[u+11] = inputs[layer.movie].is601 ? 1 : 0
            params[i*56+31] = CVPixelBufferGetPixelFormatType(pixel) == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange ? 1 : 0
            for plane in 0...1 {
                var ref: CVMetalTexture?
                let status = CVMetalTextureCacheCreateTextureFromImage(nil, cache, pixel, nil,
                    plane == 0 ? .r8Unorm : .rg8Unorm, CVPixelBufferGetWidthOfPlane(pixel, plane),
                    CVPixelBufferGetHeightOfPlane(pixel, plane), plane, &ref)
                guard status == kCVReturnSuccess, let ref, let texture = CVMetalTextureGetTexture(ref) else {
                    throw Failure.texture
                }
                textures.append(ref)
                planes[2*i + plane] = texture
            }
        }
        guard let cmd = queue.makeCommandBuffer(), let encoder = cmd.makeComputeCommandEncoder() else {
            throw Failure.render
        }
        encoder.setComputePipelineState(pipeline)
        for (slot, plane) in planes.enumerated() { encoder.setTexture(plane, index: slot) }
        encoder.setTexture(page ?? blank, index: 6)
        var info = SIMD4<UInt32>(UInt32(job.width), UInt32(layers.count), page == nil ? 0 : 1, isolated ? 1 : 0)
        encoder.setBytes(params, length: params.count * MemoryLayout<Float>.size, index: 0)
        encoder.setBytes(&info, length: MemoryLayout.size(ofValue: info), index: 1)
        encoder.setBuffer(buffer, offset: 0, index: 2)
        encoder.dispatchThreads(MTLSize(width: job.width, height: job.height, depth: 1),
                                threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        encoder.endEncoding()
        cmd.commit()
        return {
            withExtendedLifetime((pixels, textures, page)) { cmd.waitUntilCompleted() }
            guard cmd.status == .completed else { throw Failure.render }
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
        let inputs = try job.movies.map { request in try autoreleasepool { try Input(request) } }
        var started = 0
        let buffers = try (0..<3).map { _ -> MTLBuffer in
            guard let buffer = device.makeBuffer(length: job.width * job.height * 4, options: .storageModeShared)
                else { throw Failure.device }
            return buffer
        }
        var pending = [() throws -> Void]()
        for (index, layers) in job.frames.enumerated() {
            try autoreleasepool {
                let next = (layers.map(\.movie).max() ?? -1) + 3
                while started < min(inputs.count, next) { inputs[started].read(); started += 1 }
                if pending.count == buffers.count { try pending.removeFirst()() }
                pending.append(try render(layers, inputs, buffers[index % buffers.count], frame: index))
            }
        }
        for finish in pending { try finish() }
    }
}

@main
private struct MetalRender {
    static func main() {
        do {
            let job = try JSONDecoder().decode(Job.self, from: FileHandle.standardInput.readDataToEndOfFile())
            guard (1...4096).contains(job.width), (1...4096).contains(job.height) else { throw Failure.plan }
            try Renderer(job).run()
        } catch {
            fputs("openfilm-metal: \(error)\n", stderr)
            exit(1)
        }
    }
}
