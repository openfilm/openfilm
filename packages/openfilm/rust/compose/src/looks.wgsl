// A clip that is more than footage filling its box: a photo, a turned or mirrored box, a part of the picture, round
// corners, a stroke, shadows, a blur, a mask, any of CSS's blends. The numbers come from plugins/film/lib/metal-look.mjs.
// The Mac's own is metal-looks.swift: what one draws, the other draws.
struct Look {
    turn: vec4f,     // a point of the stage in the box's own axes: (dot(turn.xy, p), dot(turn.zw, p)) + at.xy
    at: vec4f,       // zw: the box's size
    picture: vec4f,  // where the whole picture lies in the box: its corner and its size
    crop: vec4f,     // what of the box shows: two corners
    source: vec4f,   // 0 footage, 1 a photo; which of its halvings; whether its edges are whole pixels; the footage's kind
    style: vec4f,    // opacity, blend, the shape it is cut to; 1 for round corners, 2 for a stroke under the picture
    bounds: vec4f,   // the pixels it may touch: two corners
    inside: vec4f,   // before its effects: two corners
    core: vec4f,     // and what of those is painted
    rx: vec4f,       // its corners' radii, from the top left round
    ry: vec4f,
    line: vec4f,     // a stroke's inner and outer edge, out from the box's, each across and down
    line_ink: vec4f, // premultiplied, as every ink here
    masks: vec4f,    // what each layer of its mask is: 1 a straight gradient, 2 a round one, 4 for each way it meets those under it
    shade: array<vec4f, 6>, // shadows of the box: offset, blur, spread; ink
    cut: array<vec4f, 4>,
    mask: array<vec4f, 12>, // a layer's place, its stops, how much each leaves
    fx: array<vec4f, 8>,
}
struct Block {
    stage: vec2u,
    area: vec2u,  // how many pixels this pass covers
    edges: vec4u, // the tables of its grade
    how: vec4f,
    ink: vec4f,
    look: Look,
}
@group(0) @binding(0) var<uniform> block: Block;
@group(0) @binding(1) var<storage, read_write> stage: array<u32>;
@group(0) @binding(4) var first: texture_2d<f32>;
@group(0) @binding(5) var second: texture_2d<f32>;
@group(0) @binding(11) var to: texture_storage_2d<rgba16float, write>;
@group(0) @binding(11) var half_of: texture_storage_2d<rgba8unorm, write>;

fn min3(c: vec3f) -> f32 { return min(c.r, min(c.g, c.b)); }
fn max3(c: vec3f) -> f32 { return max(c.r, max(c.g, c.b)); }

fn grade(c: vec3f, f: vec4f) -> vec3f {
    let a = f.y;
    if (f.x == 1.0) { return (c - 0.5) * a + 0.5; }
    if (f.x == 2.0) { return c * a; }
    if (f.x == 3.0) { return mix(vec3f(dot(c, vec3f(.213, .715, .072))), c, a); }
    if (f.x == 4.0) {
        let sepia = vec3f(dot(c, vec3f(.393, .769, .189)), dot(c, vec3f(.349, .686, .168)), dot(c, vec3f(.272, .534, .131)));
        return mix(c, sepia, a);
    }
    if (f.x == 6.0) { return mix(c, vec3f(dot(c, vec3f(.2126, .7152, .0722))), saturate(a)); }
    if (f.x == 7.0) { return mix(c, 1.0 - c, saturate(a)); }
    let lum = vec3f(.213, .715, .072);
    let perp = vec3f(dot(c, vec3f(-.213, -.715, .928)), dot(c, vec3f(.143, .140, -.283)), dot(c, vec3f(-.787, .715, .072)));
    return mix(vec3f(dot(c, lum)), c, f.z) + perp * f.w;
}

fn light(c: vec3f) -> f32 { return dot(c, vec3f(.3, .59, .11)); }
fn spread(c: vec3f) -> f32 { return max3(c) - min3(c); }
fn lit(ink: vec3f, l: f32) -> vec3f {
    var c = ink + (l - light(ink));
    let low = min3(c);
    let high = max3(c);
    if (low < 0.0) { c = l + (c - l) * l / (l - low); }
    if (high > 1.0) { c = l + (c - l) * (1.0 - l) / (high - l); }
    return c;
}
fn saturated(c: vec3f, s: f32) -> vec3f {
    let range = spread(c);
    if (range <= 0.0) { return vec3f(0.0); }
    return (c - min3(c)) * s / range;
}
fn hard(b: vec3f, s: vec3f) -> vec3f { return select(1.0 - 2.0 * (1.0 - b) * (1.0 - s), 2.0 * b * s, s <= vec3f(.5)); }
// CSS's mix-blend-mode, in its own order. https://www.w3.org/TR/compositing-1/#blending
fn blended(mode: i32, b: vec3f, s: vec3f) -> vec3f {
    switch mode {
        case 1: { return b * s; }
        case 2: { return b + s - b * s; }
        case 3: { return hard(s, b); }
        case 4: { return min(b, s); }
        case 5: { return max(b, s); }
        case 6: { return select(select(min(vec3f(1.0), b / max(1.0 - s, vec3f(1e-9))), vec3f(1.0), s >= vec3f(1.0)), vec3f(0.0), b <= vec3f(0.0)); }
        case 7: { return select(select(1.0 - min(vec3f(1.0), (1.0 - b) / max(s, vec3f(1e-9))), vec3f(0.0), s <= vec3f(0.0)), vec3f(1.0), b >= vec3f(1.0)); }
        case 8: { return hard(b, s); }
        case 9: {
            let d = select(sqrt(b), ((16.0 * b - 12.0) * b + 4.0) * b, b <= vec3f(.25));
            return select(b + (2.0 * s - 1.0) * (d - b), b - (1.0 - 2.0 * s) * b * (1.0 - b), s <= vec3f(.5));
        }
        case 10: { return abs(b - s); }
        case 11: { return b + s - 2.0 * b * s; }
        case 12: { return lit(saturated(s, spread(b)), light(b)); }
        case 13: { return lit(saturated(b, spread(s)), light(b)); }
        case 14: { return lit(s, light(b)); }
        case 15: { return lit(b, light(s)); }
        default: { return s; }
    }
}

// How much of a pixel at p lies between two edges along one axis.
fn within(p: vec2f, low: vec2f, high: vec2f) -> vec2f { return saturate(min(p + .5, high) - max(p - .5, low)); }

// How far p lies outside a box with round corners, less than 0 inside it.
fn outside(p: vec2f, low: vec2f, high: vec2f, rx: vec4f, ry: vec4f) -> f32 {
    let c = p - (low + high) * .5;
    let reach = (high - low) * .5;
    let q = abs(c) - reach;
    var d = max(q.x, q.y);
    for (var i = 0; i < 4; i++) {
        // From the middle of a corner's arc, out toward the corner.
        let r = vec2f(rx[i], ry[i]);
        let e = c * vec2f(select(1.0, -1.0, i == 0 || i == 3), select(1.0, -1.0, i < 2)) - reach + r;
        if (any(r <= vec2f(0.0)) || any(e <= vec2f(0.0))) { continue; }
        let z = e / (r * r);
        if (r.x == r.y) { d = max(d, length(e) - r.x); }
        else { d = max(d, (dot(z, e) - 1.0) / (2.0 * max(length(z), 1e-6))); }
    }
    return d;
}
fn covered(p: vec2f, low: vec2f, high: vec2f, rx: vec4f, ry: vec4f) -> f32 {
    if (any(high <= low)) { return 0.0; }
    if (any(rx > vec4f(0.0))) { return saturate(.5 - outside(p, low, high, rx, ry)); }
    let both = within(p, low, high);
    return min(both.x, both.y);
}

// A corner's radius that far out; a sharp one stays sharp.
fn grown(r: vec4f, by: f32) -> vec4f { return select(max(r + by, vec4f(0.0)), vec4f(0.0), r <= vec4f(0.0)); }

fn bell(x: f32) -> f32 {
    let a = abs(x);
    var d = 1.0 + (.278393 + (.230389 + .078108 * a * a) * a) * a;
    d *= d;
    return sign(x) * (1.0 - 1.0 / (d * d));
}

// The same box blurred: exactly along x, in steps along y.
fn blurred(shown: vec2f, low: vec2f, high: vec2f, rx: vec4f, ry: vec4f, s: f32) -> f32 {
    if (s < .05) { return covered(shown, low, high, rx, ry); }
    let half_box = (high - low) * .5;
    if (any(half_box <= vec2f(0.0))) { return 0.0; }
    let p = shown - (low + high) * .5;
    let begins = max(-half_box.y, p.y - 3.0 * s);
    let ends = min(half_box.y, p.y + 3.0 * s);
    if (begins >= ends) { return 0.0; }
    let step = (ends - begins) / 24.0;
    var sum = 0.0;
    for (var i = 0; i < 24; i++) {
        let y = begins + (f32(i) + .5) * step;
        // How far the corners take each side in at this height.
        let down = saturate(1.0 - (half_box.y + vec4f(y, y, -y, -y)) / max(ry, vec4f(1e-6)));
        let taken = rx * (1.0 - sqrt(1.0 - down * down));
        let left = max(taken.x, taken.w) - half_box.x;
        let right = half_box.x - max(taken.y, taken.z);
        if (right <= left) { continue; }
        let d = (y - p.y) / s;
        sum += (bell((right - p.x) / (s * 1.41421356)) - bell((left - p.x) / (s * 1.41421356))) * exp(-.5 * d * d);
    }
    return saturate(sum * step * .5 / (s * 2.5066283 * .9973));
}

fn corner_of(i: i32) -> vec2f {
    let two = block.look.cut[i / 2];
    if (i % 2 == 1) { return two.zw; }
    return two.xy;
}

// What a clip-path leaves of a pixel: 1 whole pixels, 2 a box with round corners, 3 an ellipse, 4 to 8 that many corners
// whose lines may cross, 8 more where what they go round twice is left out.
fn cut_to(p: vec2f) -> f32 {
    let shape = i32(block.look.style.z);
    if (shape == 0) { return 1.0; }
    let one = block.look.cut[0];
    if (shape == 1) { return select(0.0, 1.0, all(p >= one.xy) && all(p < one.zw)); }
    if (shape == 2) { return covered(p, one.xy, one.zw, block.look.cut[1], block.look.cut[2]); }
    if (shape == 3) {
        let e = p - one.xy;
        let r = one.zw;
        if (any(r <= vec2f(0.0))) { return 0.0; }
        if (r.x == r.y) { return saturate(r.x - length(e) + .5); }
        let z = e / (r * r);
        return saturate(.5 - (dot(z, e) - 1.0) / (2.0 * max(length(z), 1e-6)));
    }
    // The browser asks four points of a pixel which side of the corners' lines they lie on.
    let odd = shape > 8;
    let corners = select(shape, shape - 8, odd);
    var found = 0.0;
    for (var tap = 0; tap < 4; tap++) {
        var at = vec2f(-.125, -.375);
        if (tap == 1) { at = vec2f(.375, -.125); }
        else if (tap == 2) { at = vec2f(-.375, .125); }
        else if (tap == 3) { at = vec2f(.125, .375); }
        let q = p + vec2f(dot(block.look.turn.xy, at), dot(block.look.turn.zw, at));
        var around = 0;
        var b = corner_of(corners - 1);
        for (var i = 0; i < corners; i++) {
            let a = corner_of(i);
            if ((a.y > q.y) != (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) {
                around += select(-1, 1, a.y > b.y);
            }
            b = a;
        }
        if (select(around != 0, (around & 1) != 0, odd)) { found += .25; }
    }
    return found;
}

// What a mask leaves at a point, its layers put together from the lowest up.
fn masked(p: vec2f) -> f32 {
    let framed = (i32(block.look.style.w) & 2) != 0;
    let rim = select(vec2f(0.0), block.look.line.zw, framed);
    let both = within(p, -rim, block.look.at.zw + rim);
    var out = 0.0;
    for (var i = 3; i >= 0; i--) {
        let kind = i32(block.look.masks[i]);
        if (kind == 0) { continue; }
        let place = block.look.mask[3 * i];
        let stops = block.look.mask[3 * i + 1];
        let leaves = block.look.mask[3 * i + 2];
        var t = length((p - place.xy) * place.zw);
        if ((kind & 3) == 1) { t = dot(p, place.xy) + place.z; }
        var a = leaves[0];
        for (var k = 1; k < 4; k++) {
            if (t < stops[k - 1]) { break; }
            if (t >= stops[k]) { a = leaves[k]; }
            else { a = mix(leaves[k - 1], leaves[k], (t - stops[k - 1]) / (stops[k] - stops[k - 1])); }
        }
        var way = kind >> 2u;
        if (i == 3) { way = 0; }
        else if (block.look.masks[i + 1] == 0.0) { way = 0; }
        switch way {
            case 0: { out = a + out * (1.0 - a); }
            case 1: { out = a * (1.0 - out); }
            case 2: { out = a * out; }
            default: { out = a + out - 2.0 * a * out; }
        }
    }
    return out * both.x * both.y;
}

// A radius out to where a shadow is: out from a small one by less, so that a nearly sharp corner stays so.
fn thrown(r: vec4f, most: vec4f, by: f32) -> vec4f {
    let q = most / by - 1.0;
    let t = select(vec4f(1.0), 1.0 + q * q * q, most < vec4f(by));
    return select(max(r + by * t, vec4f(0.0)), vec4f(0.0), r <= vec4f(0.0));
}

// What a clip paints at a point of its box: its shadows, the picture over them, a stroke over that.
fn painted(p: vec2f) -> vec4f {
    var out = vec4f(0.0);
    let extent = block.look.at.zw;
    let flags = i32(block.look.style.w);
    let round_box = (flags & 1) != 0;
    let border = (flags & 2) != 0;
    var rounds = 1.0;
    if (round_box) { rounds = covered(p, vec2f(0.0), extent, block.look.rx, block.look.ry); }
    var line = 0.0;
    if (block.look.shade[1].a > 0.0 || block.look.shade[3].a > 0.0 || block.look.shade[5].a > 0.0) {
        let rim = select(vec2f(0.0), block.look.line.zw, border);
        var shut = rounds;
        if (!round_box || border) { shut = covered(p, -rim, extent + rim, grown(block.look.rx, rim.x), grown(block.look.ry, rim.y)); }
        if (shut < 1.0) {
            for (var i = 4; i >= 0; i -= 2) {
                let s = block.look.shade[i];
                let ink = block.look.shade[i + 1];
                if (ink.a <= 0.0) { continue; }
                var rx = block.look.rx;
                var ry = block.look.ry;
                if (s.w != 0.0) {
                    let most = max(rx, ry);
                    rx = thrown(rx, most, s.w);
                    ry = thrown(ry, most, s.w);
                }
                let laid = ink * blurred(p - s.xy, vec2f(-s.w), extent + s.w, rx, ry, s.z) * (1.0 - shut);
                out = laid + out * (1.0 - laid.a);
            }
        }
    }
    let line_ink = block.look.line_ink;
    if (line_ink.a > 0.0) {
        let a = block.look.line.xy;
        let b = block.look.line.zw;
        line = covered(p, -b, extent + b, grown(block.look.rx, b.x), grown(block.look.ry, b.y))
            * (1.0 - covered(p, -a, extent + a, grown(block.look.rx, a.x), grown(block.look.ry, a.y)));
        if (border) { out = line_ink * line + out * (1.0 - line_ink.a * line); }
    }
    let low = max(block.look.crop.xy, block.look.picture.xy);
    let high = min(block.look.crop.zw, block.look.picture.xy + block.look.picture.zw);
    var edge = within(p, low, high);
    if (block.look.source.z > 0.0) { edge = select(vec2f(0.0), vec2f(1.0), (p >= low) & (p < high)); }
    let alpha = min(edge.x, min(edge.y, rounds));
    if (alpha > 0.0) {
        let st = (p - block.look.picture.xy) / block.look.picture.zw;
        var ink: vec4f;
        if (block.look.source.x > 0.0) {
            ink = textureSampleLevel(first, tapped, st, block.look.source.y);
            if (block.edges.x > 0u && ink.a > 0.0) { ink = vec4f(graded(ink.rgb / ink.a, block.edges) * ink.a, ink.a); }
        } else {
            ink = vec4f(footage(st, u32(block.look.source.w), first, second, block.edges), 1.0);
        }
        out = ink * alpha + out * (1.0 - ink.a * alpha);
    }
    if (line > 0.0 && !border) { return line_ink * line + out * (1.0 - line_ink.a * line); }
    return out;
}

fn toned(ink: vec4f, begins: i32, ends: i32) -> vec4f {
    if (ink.a <= 0.0) { return ink; }
    var c = ink.rgb / ink.a;
    for (var i = begins; i < ends; i++) {
        let f = block.look.fx[i];
        if (f.x == 0.0) { break; }
        c = saturate(grade(c, f));
    }
    return vec4f(c * ink.a, ink.a);
}

fn in_box(at: vec2f) -> vec2f {
    return vec2f(dot(block.look.turn.xy, at), dot(block.look.turn.zw, at)) + block.look.at.xy;
}

// Ink over the picture so far, as much of it as shows.
fn lay(ink: vec4f, shows: f32, blend: i32, i: u32) {
    if (ink.a <= 0.0 || shows <= 0.0) { return; }
    var c = ink.rgb / ink.a;
    let under = unpack4x8unorm(stage[i]).zyxw;
    if (blend > 0 && under.a > 0.0) { c = mix(c, saturate(blended(blend, under.rgb / under.a, c)), under.a); }
    let alpha = shows * ink.a;
    let over = vec4f(c * alpha + under.rgb * (1.0 - alpha), alpha + under.a * (1.0 - alpha));
    stage[i] = pack4x8unorm(over.bgra);
}

// What is painted, cut to its shape.
fn settle(ink: vec4f, p: vec2f, i: u32) {
    if (ink.a <= 0.0) { return; }
    var alpha = cut_to(p) * block.look.style.x;
    if (block.look.masks[0] > 0.0 && alpha > 0.0) { alpha *= masked(p); }
    lay(ink, alpha, i32(block.look.style.y), i);
}

@compute @workgroup_size(16, 16)
fn look(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let pixel = id.xy + vec2u(block.look.bounds.xy);
    let p = in_box(vec2f(pixel) + .5);
    settle(toned(painted(p), 0, 8), p, pixel.y * block.stage.x + pixel.x);
}

// A clip whose effects reach beyond a pixel is painted aside first, blurred there, and only then laid down.
@compute @workgroup_size(16, 16)
fn aside(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    textureStore(to, id.xy, painted(in_box(vec2f(id.xy) + block.look.inside.xy + .5)));
}
@compute @workgroup_size(16, 16)
fn tone(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    textureStore(to, id.xy, toned(textureLoad(first, id.xy, 0), i32(block.how.x), i32(block.how.y)));
}

// Between four pixels of a picture, with nothing beyond its edges.
fn between(picture: texture_2d<f32>, at: vec2f) -> vec4f {
    let size = vec2i(textureDimensions(picture));
    let low = floor(at - .5);
    let f = at - .5 - low;
    var sum = vec4f(0.0);
    for (var i = 0; i < 4; i++) {
        let step = vec2i(i & 1, i >> 1u);
        let pixel = vec2i(low) + step;
        if (any(pixel < vec2i(0)) || any(pixel >= size)) { continue; }
        let share = select(1.0 - f, f, step == vec2i(1));
        sum += share.x * share.y * textureLoad(picture, pixel, 0);
    }
    return sum;
}
// A picture in another size: each way, how many of its pixels one of these is, and where the first begins.
@compute @workgroup_size(16, 16)
fn resize(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    textureStore(to, id.xy, between(first, (vec2f(id.xy) + .5) * block.how.xy + block.how.zw));
}
@compute @workgroup_size(16, 16)
fn blur(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let size = vec2i(textureDimensions(first));
    let way = vec2i(block.how.xy);
    let s = block.how.z;
    let reach = i32(ceil(3.0 * s));
    var sum = vec4f(0.0);
    var weight = 0.0;
    for (var i = -reach; i <= reach; i++) {
        let w = exp(-.5 * f32(i * i) / (s * s));
        let at = vec2i(id.xy) + way * i;
        if (all(at >= vec2i(0)) && all(at < size)) { sum += w * textureLoad(first, at, 0); }
        weight += w;
    }
    textureStore(to, id.xy, sum / weight);
}
// A shadow under what cast it: the blurred coverage, moved and filled.
@compute @workgroup_size(16, 16)
fn shadow(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let over = textureLoad(first, id.xy, 0);
    textureStore(to, id.xy, over + block.ink * between(second, vec2f(id.xy) + .5 - block.how.yz).a * (1.0 - over.a));
}
@compute @workgroup_size(16, 16)
fn laid(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let pixel = id.xy + vec2u(block.look.bounds.xy);
    let at = vec2f(pixel) - block.look.inside.xy;
    if (any(at < vec2f(0.0)) || any(at >= vec2f(textureDimensions(first)))) { return; }
    settle(textureLoad(first, vec2u(at), 0), in_box(vec2f(pixel) + .5), pixel.y * block.stage.x + pixel.x);
}

// What a clip fills the stage behind it with is worked out small, as the page does (plugins/film/lib/video-fill.mjs):
// its picture over all of that and a margin, blurred, and the middle of it, clear where the clip lies.
@compute @workgroup_size(16, 16)
fn around(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let st = (vec2f(id.xy) + .5 - vec2f(block.area) * .5) * block.how.xy + .5;
    if (block.how.z < 0.0) {
        textureStore(to, id.xy, textureSampleLevel(first, tapped, st, block.how.w));
        return;
    }
    // Between four of the picture's own pixels, each a colour already.
    let kind = u32(block.how.z);
    var size = vec2f(textureDimensions(first));
    if (((kind >> 1u) & 1u) == 1u) { size = size.yx; }
    let at = st * size - .5;
    let low = floor(at);
    let f = at - low;
    var c = array<vec3f, 4>();
    for (var i = 0; i < 4; i++) {
        let pixel = clamp(low + vec2f(f32(i & 1), f32(i >> 1u)), vec2f(0.0), size - 1.0);
        c[i] = footage((pixel + .5) / size, kind, first, second, block.edges);
    }
    textureStore(to, id.xy, vec4f(mix(mix(c[0], c[1], f.x), mix(c[2], c[3], f.x), f.y), 1.0));
}
@compute @workgroup_size(16, 16)
fn opened(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    // Its first row says where the clip lies, and how wide the margin is.
    let clear = block.look.turn;
    let margin = u32(block.look.at.x);
    var out = vec4f(0.0);
    if (!(all(vec2f(id.xy) >= clear.xy) && all(vec2f(id.xy) < clear.zw))) {
        var ink = block.ink;
        if (ink.a < 0.0) { ink = textureLoad(first, id.xy + margin, 0); }
        out = floor(ink * 255.0 + .5) / 255.0;
    }
    textureStore(to, id.xy, out);
}
// The two of them, put together aside.
@compute @workgroup_size(16, 16)
fn together(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let i = id.y * block.stage.x + id.x;
    lay(unpack4x8unorm(table[i]).zyxw, block.how.x, i32(block.how.y), i);
}

// A photo at half its size, as the browser halves one: the mean of two pixels each way, of three (the middle one
// twice) where there is an odd one, rounded down.
@compute @workgroup_size(16, 16)
fn halve(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let size = textureDimensions(first);
    let taps = select(select(vec2u(2u), vec2u(3u), (size & vec2u(1u)) == vec2u(1u)), vec2u(1u), size == vec2u(1u));
    var sum = vec4f(0.0);
    var weight = 0.0;
    for (var y = 0u; y < taps.y; y++) {
        for (var x = 0u; x < taps.x; x++) {
            let w = select(1.0, 2.0, taps.x == 3u && x == 1u) * select(1.0, 2.0, taps.y == 3u && y == 1u);
            sum += w * floor(textureLoad(first, id.xy * 2u + vec2u(x, y), 0) * 255.0 + .5);
            weight += w;
        }
    }
    textureStore(half_of, id.xy, floor(sum / weight + 1e-3) / 255.0);
}

@compute @workgroup_size(16, 16)
fn clear(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    stage[id.y * block.stage.x + id.x] = pack4x8unorm(vec4f(0.0, 0.0, 0.0, block.how.x));
}

// A clip on its own is kept as straight RGBA. Its editor applies the coverage when placing it among the others.
@compute @workgroup_size(16, 16)
fn straighten(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let i = id.y * block.stage.x + id.x;
    let at = unpack4x8unorm(stage[i]);
    if (at.a > 0.0) { stage[i] = pack4x8unorm(vec4f(at.xyz / at.a, at.a)); }
}
