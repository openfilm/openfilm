// Keep the 4:2:0 planes in IOSurfaces. The only buffer uploaded from the CPU
// contains LUT coefficients. The HDR display transform, when applicable, is
// the first LUT in the chain, following the same ordering as gradeFilter.
let gradingShader = """
#include <metal_stdlib>
using namespace metal;

float3 rgb16(float3 c) {
    return rint(saturate(c) * 65535.0f) / 65535.0f;
}

// Select one of the six tetrahedra in this cell. Red is the fastest axis.
// Sorting the fractions alongside their strides gives four vertex offsets.
// Clamp the base cell, so that the upper edge has fraction exactly one.
float3 tetrahedron(device const float4 *table, uint n, float3 rgb) {
    float3 at = rgb * float(n - 1);
    uint3 cell = min(uint3(at), uint3(n - 2));
    float3 f = at - float3(cell);
    uint3 stride(1, n, n * n);
    uint base = cell.x + n * (cell.y + n * cell.z);
    if (f.x < f.y) { f.xy = f.yx; stride.xy = stride.yx; }
    if (f.y < f.z) { f.yz = f.zy; stride.yz = stride.zy; }
    if (f.x < f.y) { f.xy = f.yx; stride.xy = stride.yx; }
    float3 a = table[base].rgb;
    float3 b = table[base + stride.x].rgb;
    float3 c = table[base + stride.x + stride.y].rgb;
    float3 d = table[base + 1 + n + n * n].rgb;
    return rgb16(a + f.x * (b - a) + f.y * (c - b) + f.z * (d - c));
}

kernel void grade(texture2d<float, access::sample> luma [[texture(0)]],
                  texture2d<float, access::sample> chroma [[texture(1)]],
                  texture2d<float, access::write> destY [[texture(2)]],
                  texture2d<float, access::write> destUV [[texture(3)]],
                  texture2d<float, access::read> overlay [[texture(4)]],
                  device const float4 *tables [[buffer(0)]],
                  constant uint4 &edges [[buffer(1)]],
                  constant uint4 &params [[buffer(2)]],
                  uint2 gid [[thread_position_in_grid]]) {
    constexpr sampler linearSampler(coord::normalized, address::clamp_to_edge, filter::linear);
    bool thirds = params.w == 0;
    uint taps = thirds ? 2u : params.w;
    uint samples = taps * taps;
    float2 size = float2(destY.get_width(), destY.get_height()) * (thirds ? 1.5f : float(taps));
    // x420 stores ten significant bits in the top bits of each 16-bit word.
    float code = params.z == 10 ? 65535.0f / 256.0f : 255.0f;
    float kr = params.y == 2020 ? 0.2627f : 0.2126f;
    float kb = params.y == 2020 ? 0.0593f : 0.0722f;
    float2 sum(0.0f);
    for (uint i = 0; i < 4; ++i) {
        uint2 pixel = 2u * gid + uint2(i & 1u, i >> 1);
        // Match the CUDA area filter. Preserve isolated
        // highlights by applying every nonlinear curve at source resolution.
        float3 rgb(0.0f);
        for (uint k = 0; k < samples; ++k) {
            uint2 sub = uint2(k % taps, k / taps);
            uint2 source = (thirds ? (pixel * 3u) / 2u : pixel * taps) + sub;
            float weight = thirds ? ((pixel.x & 1u) == sub.x ? 2.0f : 1.0f)
                * ((pixel.y & 1u) == sub.y ? 2.0f : 1.0f) / 9.0f : 1.0f / float(samples);
            float2 uv = (float2(source) + 0.5f) / size;
            if (params.x == 90) uv = float2(uv.y, 1.0f - uv.x);
            if (params.x == 180) uv = 1.0f - uv;
            if (params.x == 270) uv = float2(1.0f - uv.y, uv.x);
            float y = (luma.sample(linearSampler, uv).r * code - 16.0f) / 219.0f;
            float2 cbcr = (chroma.sample(linearSampler, uv).rg * code - 128.0f) / 224.0f;
            float r = y + (2.0f - 2.0f * kr) * cbcr.y;
            float b = y + (2.0f - 2.0f * kb) * cbcr.x;
            float g = (y - kr * r - kb * b) / (1.0f - kr - kb);
            float3 graded = rgb16(float3(r, g, b));
            uint offset = 0;
            for (uint j = 0; j < 4; ++j) {
                uint edge = edges[j];
                if (!edge) break;
                graded = tetrahedron(tables + offset, edge, graded);
                offset += edge * edge * edge;
            }
            rgb += graded * weight;
        }
        if (overlay.get_width() > 1) {
            float4 layer = overlay.read(pixel);
            rgb = mix(rgb, layer.rgb, layer.a);
        }
        float value = dot(rgb, float3(0.2126f, 0.7152f, 0.0722f));
        destY.write(float4((16.0f + 219.0f * value) / 255.0f), pixel);
        sum += (rgb.br - value) / float2(1.8556f, 1.5748f);
    }
    destUV.write(float4((128.0f + 56.0f * sum) / 255.0f, 0.0f, 1.0f), gid);
}
"""
