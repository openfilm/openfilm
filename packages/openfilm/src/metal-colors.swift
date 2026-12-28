// How footage becomes the stage's colours: its numbers by their matrix, then through the tables of its grade.
import Foundation
import Metal

/// Goes before every shader that draws footage.
let colorsShader = """
#include <metal_stdlib>
using namespace metal;

// The export browser sees SDR sources retagged with the sRGB transfer.
// Convert SMPTE C primaries to the stage's BT.709 primaries in linear light.
float3 onStage(float3 rgb) {
    float3 c = select(pow((rgb + .055) / 1.055, float3(2.4)), rgb / 12.92, rgb <= .04045);
    c = saturate(float3(dot(c, float3(.939542, .050181, .010277)),
                        dot(c, float3(.017772, .965793, .016435)),
                        dot(c, float3(-.001622, -.004370, 1.005992))));
    return select(1.055 * pow(c, float3(1.0/2.4)) - .055, 12.92 * c, c <= .0031308);
}

// Through a grade's tables one after another, each between four corners of the cell a colour lies in, as FFmpeg goes
// between them: those of one of the six tetrahedra the cell is made of. Red goes fastest in a table.
float3 graded(float3 c, device const packed_float3* table, uint4 edges) {
    for (int i = 0; i < 4 && edges[i] > 0; ++i) {
        uint n = edges[i];
        float3 at = saturate(c) * float(n - 1);
        uint3 cell = min(uint3(at), uint3(n - 2)), stride(1, n, n * n);
        float3 f = at - float3(cell);
        device const packed_float3* from = table + cell.x + n * (cell.y + n * cell.z);
        if (f.x < f.y) { f.xy = f.yx; stride.xy = stride.yx; }
        if (f.y < f.z) { f.yz = f.zy; stride.yz = stride.zy; }
        if (f.x < f.y) { f.xy = f.yx; stride.xy = stride.yx; }
        float3 a = from[0], b = from[stride.x], d = from[stride.x + stride.y], e = from[1 + n + n * n];
        c = saturate(a + f.x * (b - a) + f.y * (d - b) + f.z * (e - d));
        table += n * n * n;
    }
    return c;
}

// The kind of footage: 1 for BT.601, twice its quarter turns, 8 for BT.2020, 16 for ten bits.
float3 footage(float2 st, int kind, texture2d<float> y, texture2d<float> uv, device const packed_float3* table, uint4 edges) {
    constexpr sampler smooth(coord::normalized, address::clamp_to_edge, filter::linear);
    int turn = (kind / 2) % 4;
    if (turn == 1) st = float2(st.y, 1 - st.x);
    else if (turn == 2) st = 1 - st;
    else if (turn == 3) st = float2(1 - st.y, st.x);
    // Ten bits lie in the top of sixteen. Either way in eight bits' steps.
    bool deep = kind & 16, sd = kind & 1;
    float unit = deep ? 65535.0/256.0 : 255.0, v = y.sample(smooth, st).r * unit;
    float2 cbcr = uv.sample(smooth, st).rg * unit - 128.0;
    // Of ten bits that are the stage's colours already a browser keeps the upper eight: three eighths less, on average.
    if (deep && edges.x == 0) { v -= .375; cbcr -= .375; }
    v = (v - 16.0) / 219.0;
    cbcr /= 224.0;
    float4 k = kind & 8 ? float4(1.4746, -.164553, -.571353, 1.8814)
        : sd ? float4(1.402, -.344136, -.714136, 1.772) : float4(1.5748, -.187324, -.468124, 1.8556);
    float3 rgb = saturate(v + float3(k.x * cbcr.y, dot(cbcr, k.yz), k.w * cbcr.x));
    return edges.x > 0 ? graded(rgb, table, edges) : sd ? onStage(rgb) : rgb;
}
"""

/// The tables a clip's colours go through: .cube files, read while the first pictures are.
final class Grade {
    private enum GradeError: Error { case table }
    private let ready = DispatchSemaphore(value: 0)
    private var result: Result<(MTLBuffer, SIMD4<UInt32>), Error>?

    init(_ files: [String], _ device: MTLDevice) {
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            result = Result { try autoreleasepool { try Grade.read(files, device) } }
            ready.signal()
        }
    }

    func tables() throws -> (colors: MTLBuffer, edges: SIMD4<UInt32>) {
        ready.wait()
        ready.signal()
        guard let result else { throw GradeError.table }
        return try result.get()
    }

    private static func read(_ files: [String], _ device: MTLDevice) throws -> (MTLBuffer, SIMD4<UInt32>) {
        guard (1...4).contains(files.count), files.allSatisfy({ $0.hasPrefix("/") }) else { throw GradeError.table }
        var edges = SIMD4<UInt32>(), all = [Float]()
        for (i, file) in files.enumerated() {
            let cube = try numbers(try Data(contentsOf: URL(fileURLWithPath: file)))
            edges[i] = UInt32(cube.edge)
            all += cube.values
        }
        guard let buffer = device.makeBuffer(bytes: all, length: all.count * MemoryLayout<Float>.size, options: .storageModeShared)
            else { throw GradeError.table }
        return (buffer, edges)
    }

    /// A line of words, then three numbers a line. The planner has looked at the words.
    private static func numbers(_ file: Data) throws -> (edge: Int, values: [Float]) {
        var text = file
        text.append(0)
        return try text.withUnsafeBytes { raw in
            guard var at = raw.bindMemory(to: CChar.self).baseAddress else { throw GradeError.table }
            let end = at + raw.count - 1
            var edge = 0, values = [Float]()
            while at < end {
                switch UInt8(bitPattern: at.pointee) {
                case 9, 10, 13, 32: at += 1
                case 35, 65...90: // a comment, or a word
                    if strncmp(at, "LUT_3D_SIZE", 11) == 0 {
                        edge = Int(strtol(at + 11, nil, 10))
                        guard edge >= 2, edge <= 129, values.isEmpty else { throw GradeError.table }
                        values.reserveCapacity(edge * edge * edge * 3)
                    }
                    while at < end, at.pointee != 10, at.pointee != 13 { at += 1 }
                default:
                    var next: UnsafeMutablePointer<CChar>?
                    let value = strtof(at, &next)
                    guard let next, UnsafePointer(next) > at, value.isFinite, values.count < edge * edge * edge * 3 else { throw GradeError.table }
                    values.append(value)
                    at = UnsafePointer(next)
                }
            }
            guard edge > 0, values.count == edge * edge * edge * 3 else { throw GradeError.table }
            return (edge, values)
        }
    }
}
