// What a clip can be besides footage filling its box: a photo, a turned or mirrored box, any of CSS's blends. Each is
// drawn over the picture so far on its own, so there may be as many as the film has, and only where it shows.
import CoreGraphics
import Foundation
import ImageIO
import Metal
import simd

/// The rows of a look, as plugins/film/lib/metal-look.mjs works them out, in delivery pixels.
let lookRows = 44
let lookLength = 4 * lookRows
/// Where the kind of footage goes in them, which only the reader knows, and which of a photo's halvings it is drawn from.
let lookKind = 19
let lookHalving = 17
/// Its effects start here, a row each but for a shadow's two.
private let lookEffects = 144

let looksShader = """
struct Look {
    float4 turn;     // a point of the stage in the box's own axes: (dot(turn.xy, p), dot(turn.zw, p)) + at.xy
    float4 at;       // zw: the box's size
    float4 picture;  // where the whole picture lies in the box: its corner and its size
    float4 crop;     // what of the box shows: two corners
    float4 source;   // 0 footage, 1 a photo; which of its halvings; whether its edges are whole pixels; the footage's kind
    float4 style;    // opacity, blend, the shape it is cut to; 1 for round corners, 2 for a stroke under the picture
    float4 bounds;   // the pixels it may touch: two corners
    float4 inside;   // before its effects: two corners
    float4 core;     // and what of those is painted
    float4 rx, ry;   // its corners' radii, from the top left round
    float4 line;     // a stroke's inner and outer edge, out from the box's, each across and down
    float4 lineInk;  // premultiplied, as every ink here
    float4 masks;    // what each layer of its mask is: 1 a straight gradient, 2 a round one, 4 for each way it meets those under it
    float4 shade[6]; // shadows of the box: offset, blur, spread; ink
    float4 cut[4];
    float4 mask[12]; // a layer's place, its stops, how much each leaves
    float4 fx[8];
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
    if (f.x == 6) return mix(c, float3(dot(c, float3(.2126, .7152, .0722))), saturate(a));
    if (f.x == 7) return mix(c, 1 - c, saturate(a));
    float3 lum = float3(.213, .715, .072);
    float3 perp(dot(c, float3(-.213, -.715, .928)), dot(c, float3(.143, .140, -.283)),
                dot(c, float3(-.787, .715, .072)));
    return mix(float3(dot(c, lum)), c, f.z) + perp * f.w;
}

float light(float3 c) { return dot(c, float3(.3, .59, .11)); }
float spread(float3 c) { return max3(c.r, c.g, c.b) - min3(c.r, c.g, c.b); }
float3 lit(float3 c, float l) {
    c += l - light(c);
    float low = min3(c.r, c.g, c.b), high = max3(c.r, c.g, c.b);
    if (low < 0) c = l + (c - l) * l / (l - low);
    if (high > 1) c = l + (c - l) * (1 - l) / (high - l);
    return c;
}
float3 saturated(float3 c, float s) {
    float low = min3(c.r, c.g, c.b), range = spread(c);
    return range > 0 ? (c - low) * s / range : float3(0);
}
float3 hard(float3 b, float3 s) {
    return select(1 - 2 * (1 - b) * (1 - s), 2 * b * s, s <= .5);
}
// CSS's mix-blend-mode, in its own order. https://www.w3.org/TR/compositing-1/#blending
float3 blended(int mode, float3 b, float3 s) {
    switch (mode) {
    case 1: return b * s;
    case 2: return b + s - b * s;
    case 3: return hard(s, b);
    case 4: return min(b, s);
    case 5: return max(b, s);
    case 6: return select(select(min(1, b / (1 - s)), float3(1), s >= 1), float3(0), b <= 0);
    case 7: return select(select(1 - min(1, (1 - b) / s), float3(0), s <= 0), float3(1), b >= 1);
    case 8: return hard(b, s);
    case 9: {
        float3 d = select(sqrt(b), ((16 * b - 12) * b + 4) * b, b <= .25);
        return select(b + (2 * s - 1) * (d - b), b - (1 - 2 * s) * b * (1 - b), s <= .5);
    }
    case 10: return abs(b - s);
    case 11: return b + s - 2 * b * s;
    case 12: return lit(saturated(s, spread(b)), light(b));
    case 13: return lit(saturated(b, spread(s)), light(b));
    case 14: return lit(s, light(b));
    case 15: return lit(b, light(s));
    default: return s;
    }
}

// How much of a pixel at p lies between two edges along one axis.
float2 within(float2 p, float2 low, float2 high) {
    return saturate(min(p + .5, high) - max(p - .5, low));
}

// How far p lies outside a box with round corners, less than 0 inside it.
float outside(float2 p, float2 low, float2 high, float4 rx, float4 ry) {
    float2 c = p - (low + high) * .5, reach = (high - low) * .5, q = abs(c) - reach;
    float d = max(q.x, q.y);
    for (int i = 0; i < 4; ++i) {
        // From the middle of a corner's arc, out toward the corner.
        float2 r = float2(rx[i], ry[i]), e = c * float2(i == 0 || i == 3 ? -1 : 1, i < 2 ? -1 : 1) - reach + r;
        if (any(r <= 0) || any(e <= 0)) continue;
        float2 z = e / (r * r);
        d = max(d, r.x == r.y ? length(e) - r.x : (dot(z, e) - 1) / (2 * max(length(z), 1e-6)));
    }
    return d;
}
float covered(float2 p, float2 low, float2 high, float4 rx, float4 ry) {
    if (any(high <= low)) return 0;
    if (any(rx > 0)) return saturate(.5 - outside(p, low, high, rx, ry));
    float2 both = within(p, low, high);
    return min(both.x, both.y);
}

// A corner's radius that far out; a sharp one stays sharp.
float4 grown(float4 r, float by) { return select(max(r + by, 0), float4(0), r <= 0); }

float bell(float x) {
    float a = abs(x), d = 1 + (.278393 + (.230389 + .078108 * a * a) * a) * a;
    d *= d;
    return sign(x) * (1 - 1 / (d * d));
}

// The same box blurred: exactly along x, in steps along y.
float blurred(float2 p, float2 low, float2 high, float4 rx, float4 ry, float s) {
    if (s < .05) return covered(p, low, high, rx, ry);
    float2 half_ = (high - low) * .5;
    if (any(half_ <= 0)) return 0;
    p -= (low + high) * .5;
    float from = max(-half_.y, p.y - 3 * s), to = min(half_.y, p.y + 3 * s);
    if (from >= to) return 0;
    const int steps = 24;
    float step = (to - from) / steps, sum = 0;
    for (int i = 0; i < steps; ++i) {
        float y = from + (i + .5) * step;
        // How far the corners take each side in at this height.
        float4 down = saturate(1 - (half_.y + float4(y, y, -y, -y)) / max(ry, 1e-6));
        float4 in = rx * (1 - sqrt(1 - down * down));
        float left = max(in[0], in[3]) - half_.x, right = half_.x - max(in[1], in[2]);
        if (right <= left) continue;
        float d = (y - p.y) / s;
        sum += (bell((right - p.x) / (s * M_SQRT2_F)) - bell((left - p.x) / (s * M_SQRT2_F))) * exp(-.5 * d * d);
    }
    return saturate(sum * step * .5 / (s * 2.5066283 * .9973));
}

// What a clip-path leaves of a pixel: 1 whole pixels, 2 a box with round corners, 3 an ellipse, 4 to 8 that many corners
// whose lines may cross, 8 more where what they go round twice is left out.
float cutTo(constant Look& l, float2 p) {
    int shape = int(l.style.z);
    if (shape == 0) return 1;
    if (shape == 1) return all(p >= l.cut[0].xy) && all(p < l.cut[0].zw) ? 1 : 0;
    if (shape == 2) return covered(p, l.cut[0].xy, l.cut[0].zw, l.cut[1], l.cut[2]);
    if (shape == 3) {
        float2 e = p - l.cut[0].xy, r = l.cut[0].zw;
        if (any(r <= 0)) return 0;
        if (r.x == r.y) return saturate(r.x - length(e) + .5);
        float2 z = e / (r * r);
        return saturate(.5 - (dot(z, e) - 1) / (2 * max(length(z), 1e-6)));
    }
    // The browser asks four points of a pixel which side of the corners' lines they lie on.
    bool odd = shape > 8;
    int corners = odd ? shape - 8 : shape, in = 0;
    for (float2 at : { float2(-.125, -.375), float2(.375, -.125), float2(-.375, .125), float2(.125, .375) }) {
        float2 q = p + float2(dot(l.turn.xy, at), dot(l.turn.zw, at));
        int around = 0;
        for (int i = 0, j = corners - 1; i < corners; j = i++) {
            float2 a = i % 2 ? l.cut[i / 2].zw : l.cut[i / 2].xy, b = j % 2 ? l.cut[j / 2].zw : l.cut[j / 2].xy;
            if ((a.y > q.y) != (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) around += a.y > b.y ? 1 : -1;
        }
        in += odd ? around & 1 : around != 0;
    }
    return in * .25;
}

// What a mask leaves at a point, its layers put together from the lowest up.
float masked(constant Look& l, float2 p) {
    float2 rim = int(l.style.w) & 2 ? l.line.zw : 0, both = within(p, -rim, l.at.zw + rim);
    float out = 0;
    for (int i = 3; i >= 0; --i) {
        int kind = int(l.masks[i]);
        if (kind == 0) continue;
        float4 place = l.mask[3 * i], stops = l.mask[3 * i + 1], leaves = l.mask[3 * i + 2];
        float t = (kind & 3) == 1 ? dot(p, place.xy) + place.z : length((p - place.xy) * place.zw);
        float a = leaves[0];
        for (int k = 1; k < 4 && t >= stops[k - 1]; ++k)
            a = t >= stops[k] ? leaves[k] : mix(leaves[k - 1], leaves[k], (t - stops[k - 1]) / (stops[k] - stops[k - 1]));
        int way = i == 3 || l.masks[i + 1] == 0 ? 0 : kind >> 2;
        out = way == 0 ? a + out * (1 - a) : way == 1 ? a * (1 - out) : way == 2 ? a * out : a + out - 2 * a * out;
    }
    return out * both.x * both.y;
}

// What a clip paints at a point of its box: its shadows, the picture over them, a stroke over that.
float4 painted(constant Look& l, float2 p, texture2d<float> first, texture2d<float> second,
               device const packed_float3* table, uint4 edges) {
    float4 out = 0;
    bool round = int(l.style.w) & 1, border = int(l.style.w) & 2;
    float rounds = round ? covered(p, float2(0), l.at.zw, l.rx, l.ry) : 1, line = 0;
    if (l.shade[1].a > 0 || l.shade[3].a > 0 || l.shade[5].a > 0) {
        float2 rim = border ? l.line.zw : 0;
        float box = round && !border ? rounds : covered(p, -rim, l.at.zw + rim, grown(l.rx, rim.x), grown(l.ry, rim.y));
        if (box < 1) for (int i = 4; i >= 0; i -= 2) {
            float4 s = l.shade[i];
            if (l.shade[i + 1].a <= 0) continue;
            // Out from a small radius by less, so that a nearly sharp corner stays so.
            float4 rx = l.rx, ry = l.ry;
            if (s.w != 0) {
                float4 t = select(float4(1), 1 + pow(max(rx, ry) / s.w - 1, float4(3)), max(rx, ry) < s.w);
                rx = select(max(rx + s.w * t, 0), float4(0), rx <= 0);
                ry = select(max(ry + s.w * t, 0), float4(0), ry <= 0);
            }
            float4 ink = l.shade[i + 1] * blurred(p - s.xy, float2(-s.w), l.at.zw + s.w, rx, ry, s.z) * (1 - box);
            out = ink + out * (1 - ink.a);
        }
    }
    if (l.lineInk.a > 0) {
        float2 a = l.line.xy, b = l.line.zw;
        line = covered(p, -b, l.at.zw + b, grown(l.rx, b.x), grown(l.ry, b.y))
            * (1 - covered(p, -a, l.at.zw + a, grown(l.rx, a.x), grown(l.ry, a.y)));
        if (border) out = l.lineInk * line + out * (1 - l.lineInk.a * line);
    }
    float2 low = max(l.crop.xy, l.picture.xy), high = min(l.crop.zw, l.picture.xy + l.picture.zw);
    float2 edge = l.source.z > 0 ? select(float2(0), float2(1), p >= low && p < high) : within(p, low, high);
    float alpha = min3(edge.x, edge.y, rounds);
    if (alpha > 0) {
        float2 st = (p - l.picture.xy) / l.picture.zw;
        float4 ink;
        if (l.source.x > 0) {
            constexpr sampler smooth(coord::normalized, address::clamp_to_edge, filter::linear, mip_filter::linear);
            ink = first.sample(smooth, st, level(l.source.y));
            if (edges.x > 0 && ink.a > 0) ink.rgb = graded(ink.rgb / ink.a, table, edges) * ink.a;
        } else {
            ink = float4(footage(st, int(l.source.w), first, second, table, edges), 1);
        }
        out = ink * alpha + out * (1 - ink.a * alpha);
    }
    return line > 0 && !border ? l.lineInk * line + out * (1 - l.lineInk.a * line) : out;
}

float4 toned(float4 ink, constant float4* fx, int from, int to) {
    if (ink.a <= 0) return ink;
    float3 c = ink.rgb / ink.a;
    for (int i = from; i < to && fx[i].x != 0; ++i) c = saturate(grade(c, fx[i]));
    return float4(c * ink.a, ink.a);
}

float2 inBox(constant Look& l, float2 pos) {
    return float2(dot(l.turn.xy, pos), dot(l.turn.zw, pos)) + l.at.xy;
}

// Ink over the picture so far, as much of it as shows.
void lay(float4 ink, float alpha, int blend, device uchar4& at) {
    if (ink.a <= 0 || alpha <= 0) return;
    float3 c = ink.rgb / ink.a;
    float4 under = float4(at.zyxw) / 255;
    if (blend > 0 && under.a > 0) c = mix(c, saturate(blended(blend, under.rgb / under.a, c)), under.a);
    alpha *= ink.a;
    float4 over = float4(c * alpha + under.rgb * (1 - alpha), alpha + under.a * (1 - alpha));
    at = uchar4(round(saturate(over.bgra) * 255));
}

// What is painted, cut to its shape.
void settle(constant Look& l, float4 ink, float2 p, device uchar4& at) {
    float alpha = ink.a <= 0 ? 0 : cutTo(l, p) * l.style.x;
    if (l.masks[0] > 0 && alpha > 0) alpha *= masked(l, p);
    lay(ink, alpha, int(l.style.y), at);
}

kernel void look(texture2d<float> first [[texture(0)]], texture2d<float> second [[texture(1)]],
                 constant Look& l [[buffer(0)]], constant uint& width [[buffer(1)]],
                 device uchar4* output [[buffer(2)]], device const packed_float3* table [[buffer(4)]],
                 constant uint4& edges [[buffer(5)]], uint2 id [[thread_position_in_grid]]) {
    uint2 pixel = id + uint2(l.bounds.xy);
    float2 p = inBox(l, float2(pixel) + .5);
    float4 ink = toned(painted(l, p, first, second, table, edges), l.fx, 0, 8);
    settle(l, ink, p, output[pixel.y * width + pixel.x]);
}

// A clip whose effects reach beyond a pixel is painted aside first, blurred there, and only then laid down.
kernel void aside(texture2d<float> first [[texture(0)]], texture2d<float> second [[texture(1)]],
                  texture2d<float, access::write> to [[texture(2)]], constant Look& l [[buffer(0)]],
                  device const packed_float3* table [[buffer(4)]], constant uint4& edges [[buffer(5)]],
                  uint2 id [[thread_position_in_grid]]) {
    to.write(painted(l, inBox(l, float2(id) + l.inside.xy + .5), first, second, table, edges), id);
}
kernel void tone(texture2d<float, access::read> from [[texture(0)]], texture2d<float, access::write> to [[texture(1)]],
                 constant Look& l [[buffer(0)]], constant int2& steps [[buffer(1)]], uint2 id [[thread_position_in_grid]]) {
    to.write(toned(from.read(id), l.fx, steps.x, steps.y), id);
}
// A picture in another size: each way, how many of its pixels one of these is, and where the first begins.
kernel void resize(texture2d<float> from [[texture(0)]], texture2d<float, access::write> to [[texture(1)]],
                   constant float4& how [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    constexpr sampler smooth(coord::pixel, address::clamp_to_zero, filter::linear);
    to.write(from.sample(smooth, (float2(id) + .5) * how.xy + how.zw), id);
}
kernel void blur(texture2d<float, access::read> from [[texture(0)]], texture2d<float, access::write> to [[texture(1)]],
                 constant float4& how [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    int2 size = int2(from.get_width(), from.get_height()), way = int2(how.xy);
    int reach = int(ceil(3 * how.z));
    float4 sum = 0;
    float weight = 0;
    for (int i = -reach; i <= reach; ++i) {
        float w = exp(-.5 * i * i / (how.z * how.z));
        int2 at = int2(id) + way * i;
        if (all(at >= 0) && all(at < size)) sum += w * from.read(uint2(at));
        weight += w;
    }
    to.write(sum / weight, id);
}
// A shadow under what cast it: the blurred coverage, moved and filled.
kernel void shadow(texture2d<float, access::read> from [[texture(0)]], texture2d<float> soft [[texture(1)]],
                   texture2d<float, access::write> to [[texture(2)]], constant float4& how [[buffer(0)]],
                   constant float4& ink [[buffer(1)]], uint2 id [[thread_position_in_grid]]) {
    constexpr sampler smooth(coord::pixel, address::clamp_to_zero, filter::linear);
    float4 over = from.read(id);
    to.write(over + ink * soft.sample(smooth, float2(id) + .5 - how.yz).a * (1 - over.a), id);
}
kernel void laid(texture2d<float, access::read> from [[texture(0)]], constant Look& l [[buffer(0)]],
                 constant uint& width [[buffer(1)]], device uchar4* output [[buffer(2)]], uint2 id [[thread_position_in_grid]]) {
    uint2 pixel = id + uint2(l.bounds.xy);
    float2 at = float2(pixel) - l.inside.xy;
    if (any(at < 0) || any(at >= float2(from.get_width(), from.get_height()))) return;
    settle(l, from.read(uint2(at)), inBox(l, float2(pixel) + .5), output[pixel.y * width + pixel.x]);
}

// What a clip fills the stage behind it with is worked out small, as the page does (plugins/film/lib/video-fill.mjs):
// its picture over all of that and a margin, blurred, and the middle of it, clear where the clip lies.
kernel void around(texture2d<float> first [[texture(0)]], texture2d<float> second [[texture(1)]],
                   texture2d<float, access::write> to [[texture(2)]], constant float4& how [[buffer(0)]],
                   device const packed_float3* table [[buffer(4)]], constant uint4& edges [[buffer(5)]],
                   uint2 id [[thread_position_in_grid]]) {
    float2 st = (float2(id) + .5 - float2(to.get_width(), to.get_height()) * .5) * how.xy + .5;
    if (how.z < 0) {
        constexpr sampler smooth(coord::normalized, address::clamp_to_edge, filter::linear);
        to.write(first.sample(smooth, st, level(how.w)), id);
        return;
    }
    // Between four of the picture's own pixels, each a colour already.
    int kind = int(how.z);
    float2 size(first.get_width(), first.get_height());
    if ((kind / 2) % 2 == 1) size = size.yx;
    float2 at = st * size - .5, low = floor(at), f = at - low;
    float3 c[4];
    for (int i = 0; i < 4; ++i)
        c[i] = footage((clamp(low + float2(i & 1, i >> 1), float2(0), size - 1) + .5) / size, kind, first, second, table, edges);
    to.write(float4(mix(mix(c[0], c[1], f.x), mix(c[2], c[3], f.x), f.y), 1), id);
}
kernel void opened(texture2d<float, access::read> from [[texture(0)]], texture2d<float, access::write> to [[texture(1)]],
                   constant int4& clear [[buffer(0)]], constant float4& ink [[buffer(1)]], constant uint& margin [[buffer(2)]],
                   uint2 id [[thread_position_in_grid]]) {
    bool clips = all(int2(id) >= clear.xy) && all(int2(id) < clear.zw);
    to.write(clips ? 0 : round((ink.a >= 0 ? ink : from.read(id + margin)) * 255) / 255, id);
}
// The two of them, put together aside.
kernel void together(constant float2& how [[buffer(0)]], constant uint& width [[buffer(1)]], device uchar4* output [[buffer(2)]],
                     device const uchar4* both [[buffer(3)]], uint2 pixel [[thread_position_in_grid]]) {
    uint i = pixel.y * width + pixel.x;
    lay(float4(both[i].zyxw) / 255, how.x, int(how.y), output[i]);
}

// A photo at half its size, as the browser halves one: the mean of two pixels each way, of three (the middle one
// twice) where there is an odd one, rounded down.
kernel void halve(texture2d<float, access::read> from [[texture(0)]], texture2d<float, access::write> to [[texture(1)]],
                  uint2 id [[thread_position_in_grid]]) {
    uint2 size(from.get_width(), from.get_height());
    uint2 taps = select(select(uint2(2), uint2(3), (size & 1) == 1), uint2(1), size == 1);
    float4 sum = 0;
    float weight = 0;
    for (uint y = 0; y < taps.y; ++y) for (uint x = 0; x < taps.x; ++x) {
        float w = (taps.x == 3 && x == 1 ? 2 : 1) * (taps.y == 3 && y == 1 ? 2 : 1);
        sum += w * round(from.read(id * 2 + uint2(x, y)) * 255);
        weight += w;
    }
    to.write(floor(sum / weight + 1e-3) / 255, id);
}

kernel void clear(constant uint& width [[buffer(1)]], device uchar4* output [[buffer(2)]],
                  constant uchar4& ground [[buffer(3)]], uint2 pixel [[thread_position_in_grid]]) {
    output[pixel.y * width + pixel.x] = ground;
}

// A clip on its own is kept as straight RGBA. Its editor applies the coverage when placing it among the others.
kernel void straighten(constant uint& width [[buffer(1)]], device uchar4* output [[buffer(2)]],
                       uint2 pixel [[thread_position_in_grid]]) {
    device uchar4& at = output[pixel.y * width + pixel.x];
    if (at.w > 0) at.xyz = uchar3(min(round(float3(at.xyz) * 255 / at.w), 255));
}
"""

struct StillRequest: Decodable {
    let file: String
    /// Its size as the page has it: upright.
    let size: [Int]
}

/// What a clip fills the stage behind it with.
struct Behind: Decodable {
    /// Of a small picture over the stage.
    let size: [Int]
    /// How far its blur reaches in that, or the one colour it is.
    let blur: Float?
    let ink: [Float]?
    /// Where the clip lies on it: two corners.
    let clear: [Int32]?
    /// The look that lays it down, one of the job's.
    let look: Int
    /// The opacity and the blend of it and the clip as one.
    let together: [Float]?
}

/// A photo as the browser shows it: upright, in the stage's sRGB, with as many halvings of itself as it is drawn from.
final class Still {
    private enum StillError: Error { case unsupported }
    private let ready = DispatchSemaphore(value: 0)
    private var result: Result<MTLTexture, Error>?

    init(_ request: StillRequest, _ queue: MTLCommandQueue, halving: Float, _ halve: MTLComputePipelineState) {
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            result = Result { try autoreleasepool { try Still.read(request, queue, halving, halve) } }
            ready.signal()
        }
    }

    func texture() throws -> MTLTexture {
        ready.wait()
        ready.signal()
        guard let result else { throw StillError.unsupported }
        return try result.get()
    }

    private static func read(_ request: StillRequest, _ queue: MTLCommandQueue, _ halving: Float,
                             _ halve: MTLComputePipelineState) throws -> MTLTexture {
        let device = queue.device
        guard request.file.hasPrefix("/"), request.size.count == 2,
              let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: request.file) as CFURL, nil),
              CGImageSourceGetCount(source) == 1,
              let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary),
              let model = image.colorSpace?.model, [.rgb, .monochrome, .indexed].contains(model) else { throw StillError.unsupported }
        let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any]
        let orientation = info?[kCGImagePropertyOrientation as String] as? Int ?? 1
        let sideways = (5...8).contains(orientation)
        let w = sideways ? image.height : image.width, h = sideways ? image.width : image.height
        guard (1...8).contains(orientation), [w, h] == request.size, max(w, h) <= 16384,
              let color = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                space: color, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue),
              let bytes = context.data else { throw StillError.unsupported }
        context.setBlendMode(.copy)
        context.interpolationQuality = .none
        // Exif's eight ways to hold a camera. A CGContext's axes start at the bottom left.
        let W = CGFloat(w), H = CGFloat(h)
        let upright: [CGAffineTransform] = [
            .identity, CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: W, ty: 0),
            CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: W, ty: H), CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: 0, ty: H),
            CGAffineTransform(a: 0, b: -1, c: -1, d: 0, tx: W, ty: H), CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: H),
            CGAffineTransform(a: 0, b: 1, c: 1, d: 0, tx: 0, ty: 0), CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: W, ty: 0),
        ]
        context.concatenate(upright[orientation - 1])
        context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: w, height: h, mipmapped: halving > 0)
        desc.mipmapLevelCount = min(desc.mipmapLevelCount, Int(halving.rounded(.up)) + 1)
        desc.usage = [.shaderRead, .shaderWrite]
        guard let texture = device.makeTexture(descriptor: desc) else { throw StillError.unsupported }
        texture.replace(region: MTLRegionMake2D(0, 0, w, h), mipmapLevel: 0, withBytes: bytes, bytesPerRow: w * 4)
        if texture.mipmapLevelCount > 1 {
            guard let cmd = queue.makeCommandBuffer(), let encoder = cmd.makeComputeCommandEncoder() else { throw StillError.unsupported }
            encoder.setComputePipelineState(halve)
            for level in 1..<texture.mipmapLevelCount {
                for (slot, one) in [level - 1, level].enumerated() {
                    encoder.setTexture(texture.makeTextureView(pixelFormat: .rgba8Unorm, textureType: .type2D, levels: one..<one + 1, slices: 0..<1), index: slot)
                }
                encoder.dispatchThreads(MTLSize(width: max(1, w >> level), height: max(1, h >> level), depth: 1),
                                        threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
            }
            encoder.endEncoding()
            cmd.commit()
            cmd.waitUntilCompleted()
            guard cmd.status == .completed else { throw StillError.unsupported }
        }
        return texture
    }
}

/// Draws looks one after another over a frame's BGRA, which is premultiplied meanwhile.
final class Looks {
    private enum LookError: Error { case plan, device }
    private let device: MTLDevice
    private let look, clear, straighten, aside, tone, resize, blur, shadow, laid, around, opened, together: MTLComputePipelineState
    let halve: MTLComputePipelineState
    /// Pictures painted aside. A frame's are free for the next one: the chip takes their work in order.
    private var spare = [MTLTexture]()
    /// And where a clip and what lies behind it are put together.
    private var both: MTLBuffer?

    init(_ device: MTLDevice) throws {
        self.device = device
        let library = try device.makeLibrary(source: colorsShader + looksShader, options: nil)
        func made(_ name: String) throws -> MTLComputePipelineState {
            guard let function = library.makeFunction(name: name) else { throw LookError.device }
            return try device.makeComputePipelineState(function: function)
        }
        look = try made("look")
        clear = try made("clear")
        straighten = try made("straighten")
        aside = try made("aside")
        tone = try made("tone")
        resize = try made("resize")
        blur = try made("blur")
        shadow = try made("shadow")
        laid = try made("laid")
        around = try made("around")
        opened = try made("opened")
        together = try made("together")
        halve = try made("halve")
    }

    private func run(_ encoder: MTLComputeCommandEncoder, _ pipeline: MTLComputePipelineState, _ buffer: MTLBuffer,
                     _ width: Int, _ size: MTLSize) {
        var row = UInt32(width)
        encoder.setComputePipelineState(pipeline)
        encoder.setBytes(&row, length: MemoryLayout.size(ofValue: row), index: 1)
        encoder.setBuffer(buffer, offset: 0, index: 2)
        encoder.dispatchThreads(size, threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
    }

    func clear(_ encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer, opaque: Bool, width: Int, height: Int) {
        var ground = SIMD4<UInt8>(0, 0, 0, opaque ? 255 : 0)
        encoder.setBytes(&ground, length: MemoryLayout.size(ofValue: ground), index: 3)
        run(encoder, clear, buffer, width, MTLSize(width: width, height: height, depth: 1))
    }

    func straighten(_ encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer, width: Int, height: Int) {
        run(encoder, straighten, buffer, width, MTLSize(width: width, height: height, depth: 1))
    }

    private func borrow(_ width: Int, _ height: Int) throws -> MTLTexture {
        if let i = spare.firstIndex(where: { $0.width == width && $0.height == height }) { return spare.remove(at: i) }
        let desc = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba16Float, width: width, height: height, mipmapped: false)
        desc.usage = [.shaderRead, .shaderWrite]
        desc.storageMode = .private
        guard let texture = device.makeTexture(descriptor: desc) else { throw LookError.device }
        return texture
    }

    private func giveBack(_ texture: MTLTexture) {
        spare.append(texture)
        if spare.count > 12 { spare.removeFirst() }
    }

    /// Over all of `to`, from the textures before it.
    private func pass(_ encoder: MTLComputeCommandEncoder, _ pipeline: MTLComputePipelineState, _ from: [MTLTexture], to: MTLTexture) {
        encoder.setComputePipelineState(pipeline)
        for (slot, texture) in (from + [to]).enumerated() { encoder.setTexture(texture, index: slot) }
        encoder.dispatchThreads(MTLSize(width: to.width, height: to.height, depth: 1),
                                threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
    }

    private func set<T>(_ value: T, _ encoder: MTLComputeCommandEncoder, _ index: Int) {
        var value = value
        encoder.setBytes(&value, length: MemoryLayout.size(ofValue: value), index: index)
    }

    /// Blurred by `s` pixels. A wide blur is worked out on a picture as small as makes it four of its pixels, brought there
    /// as the browser does: by halves, and the rest at the end or with the last of them when that is little, the middle of
    /// what is painted always between two pixels.
    private func softened(_ picture: MTLTexture, _ middle: SIMD2<Float>, _ s: Float, _ encoder: MTLComputeCommandEncoder) throws -> MTLTexture {
        var steps = 0
        let net = min(1, 4 / s)
        while Float(1 << steps) < (1 / net).rounded(.up) { steps += 1 }
        if steps > 0, net * Float(1 << (steps - 1)) >= (steps == 1 ? 0.999 : 0.9) { steps -= 1 }
        var from = picture, at = middle, share: Float = 1
        for step in 0..<steps {
            let scale = step < steps - 1 ? 0.5 : net / share
            let size = SIMD2<Float>(Float(from.width), Float(from.height))
            let low = (at * scale).rounded(.up), high = ((size - at) * scale).rounded(.up), first = at - low / scale
            let small = try borrow(Int(low.x + high.x), Int(low.y + high.y))
            set(SIMD4<Float>(1 / scale, 1 / scale, first.x, first.y), encoder, 0)
            pass(encoder, resize, [from], to: small)
            if from !== picture { giveBack(from) }
            (from, at, share) = (small, low, share * scale)
        }
        for way in [SIMD2<Float>(1, 0), SIMD2<Float>(0, 1)] {
            let next = try borrow(from.width, from.height)
            set(SIMD4<Float>(way.x, way.y, steps > 0 ? 4 : s, 0), encoder, 0)
            pass(encoder, blur, [from], to: next)
            if from !== picture { giveBack(from) }
            from = next
        }
        guard steps > 0 else { return from }
        let whole = try borrow(picture.width, picture.height), first = at - middle * share
        set(SIMD4<Float>(share, share, first.x, first.y), encoder, 0)
        pass(encoder, resize, [from], to: whole)
        giveBack(from)
        return whole
    }

    /// The small picture of what a clip has behind it, from the clip's own: `kind` of footage, or a photo. Its grade's
    /// tables are set already.
    func backdrop(_ behind: Behind, _ first: MTLTexture, _ second: MTLTexture, size: SIMD2<Float>, kind: Float?,
                  on encoder: MTLComputeCommandEncoder) throws -> MTLTexture {
        guard behind.size.count == 2, behind.size.allSatisfy({ (1...4096).contains($0) }), size.min() > 0,
              behind.clear.map({ $0.count == 4 }) ?? true else { throw LookError.plan }
        let reach = behind.blur ?? 0, margin = Int((3 * reach).rounded(.up)), (w, h) = (behind.size[0], behind.size[1])
        guard (0...512).contains(reach) else { throw LookError.plan }
        var picture = first
        if behind.ink == nil {
            picture = try borrow(w + 2 * margin, h + 2 * margin)
            let whole = SIMD2<Float>(Float(picture.width), Float(picture.height)), cover = (whole / size).max()
            // A large photo from as small a halving of it as there is, not past what it is shrunk to.
            let halved = min(Float(first.mipmapLevelCount - 1), max(0, -log2(cover)).rounded(.down))
            set(SIMD4<Float>(1 / (size.x * cover), 1 / (size.y * cover), kind ?? -1, halved), encoder, 0)
            pass(encoder, around, [first, second], to: picture)
            if reach > 0 {
                let soft = try softened(picture, whole / 2, reach, encoder)
                giveBack(picture)
                picture = soft
            }
        }
        let out = try borrow(w, h), ink = behind.ink ?? [0, 0, 0, -1], clear = behind.clear ?? [0, 0, 0, 0]
        guard ink.count == 4 else { throw LookError.plan }
        set(SIMD4<Int32>(clear[0], clear[1], clear[2], clear[3]), encoder, 0)
        set(SIMD4<Float>(ink[0], ink[1], ink[2], ink[3]), encoder, 1)
        set(UInt32(margin), encoder, 2)
        pass(encoder, opened, [picture], to: out)
        if behind.ink == nil { giveBack(picture) }
        return out
    }

    func done(_ backdrop: MTLTexture) { giveBack(backdrop) }

    /// An empty stage, for a clip that is one with what is behind it, and that laid down.
    func apart(_ encoder: MTLComputeCommandEncoder, width: Int, height: Int) throws -> MTLBuffer {
        both = both ?? device.makeBuffer(length: 4 * width * height, options: .storageModePrivate)
        guard let both else { throw LookError.device }
        clear(encoder, both, opaque: false, width: width, height: height)
        return both
    }
    func join(_ both: MTLBuffer, _ how: [Float], on encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer, width: Int, height: Int) throws {
        guard how.count == 2 else { throw LookError.plan }
        set(SIMD2<Float>(how[0], how[1]), encoder, 0)
        encoder.setBuffer(both, offset: 0, index: 3)
        run(encoder, together, buffer, width, MTLSize(width: width, height: height, depth: 1))
    }

    /// Its grade's tables are set already.
    func draw(_ values: [Float], _ first: MTLTexture, _ second: MTLTexture, on encoder: MTLComputeCommandEncoder, _ buffer: MTLBuffer,
              width: Int, height: Int) throws {
        guard values.count == lookLength else { throw LookError.plan }
        let edges = values[24..<32].map { Int($0) }, bounds = edges[0..<4], inside = Array(edges[4..<8])
        guard bounds[0] >= 0, bounds[1] >= 0, bounds[2] <= width, bounds[3] <= height,
              bounds[2] > bounds[0], bounds[3] > bounds[1] else { throw LookError.plan }
        let area = MTLSize(width: bounds[2] - bounds[0], height: bounds[3] - bounds[1], depth: 1)
        func whole() { encoder.setBytes(values, length: values.count * MemoryLayout<Float>.size, index: 0) }
        // Only blur and shadow need intermediate passes. Read the opcodes in place on the common path.
        guard (0..<8).contains(where: { values[lookEffects + 4 * $0] >= 8 }) else {
            encoder.setTexture(first, index: 0)
            encoder.setTexture(second, index: 1)
            whole()
            run(encoder, look, buffer, width, area)
            return
        }
        let steps = (0..<8).map { Array(values[(lookEffects + 4 * $0)..<(lookEffects + 4 * $0 + 4)]) }
        let w = inside[2] - inside[0], h = inside[3] - inside[1]
        guard w > 0, h > 0, w <= 16384, h <= 16384 else { throw LookError.plan }
        let middle = SIMD2<Float>((values[32] + values[34]) / 2 - values[28], (values[33] + values[35]) / 2 - values[29])
        var picture = try borrow(w, h)
        whole()
        pass(encoder, aside, [first, second], to: picture)
        func take(_ next: MTLTexture) { giveBack(picture); picture = next }
        var i = 0
        while i < steps.count, steps[i][0] != 0 {
            let step = steps[i]
            if step[0] == 8 {
                if step[1] > 0 { take(try softened(picture, middle, step[1], encoder)) }
                i += 1
            } else if step[0] == 9 {
                guard i + 1 < steps.count else { throw LookError.plan }
                let soft = step[3] > 0 ? try softened(picture, middle, step[3], encoder) : picture
                let next = try borrow(w, h)
                set(SIMD4<Float>(step[0], step[1], step[2], step[3]), encoder, 0)
                set(SIMD4<Float>(steps[i + 1][0], steps[i + 1][1], steps[i + 1][2], steps[i + 1][3]), encoder, 1)
                pass(encoder, shadow, [picture, soft], to: next)
                if soft !== picture { giveBack(soft) }
                take(next)
                i += 2
            } else {
                var end = i
                while end < steps.count, (1...7).contains(steps[end][0]) { end += 1 }
                guard end > i else { throw LookError.plan }
                let next = try borrow(w, h)
                whole()
                set(SIMD2<Int32>(Int32(i), Int32(end)), encoder, 1)
                pass(encoder, tone, [picture], to: next)
                take(next)
                i = end
            }
        }
        encoder.setTexture(picture, index: 0)
        whole()
        run(encoder, laid, buffer, width, area)
        giveBack(picture)
    }
}
