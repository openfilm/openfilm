// Footage that fills its box, at most cut to a shape, faded and toned: up to three clips of it in one pass, or one over
// what is drawn already. The Mac's own is metal-render.swift.
struct Layer {
    place: vec4f, uv: vec4f, style: vec4f, clip: vec4f, ab: vec4f, cd: vec4f, ellipse: vec4f, mask: vec4f,
    fx: array<vec4f, 6>,
}
struct Block {
    stage: vec2u,
    area: vec2u,
    edges: vec4u,
    info: vec4f, // how many clips; whether a page lies over them; whether the clip is drawn on its own
    spare: vec4f,
    layers: array<Layer, 3>,
}
@group(0) @binding(0) var<uniform> block: Block;
@group(0) @binding(1) var<storage, read_write> stage: array<u32>;
@group(0) @binding(4) var y0: texture_2d<f32>;
@group(0) @binding(5) var uv0: texture_2d<f32>;
@group(0) @binding(6) var y1: texture_2d<f32>;
@group(0) @binding(7) var uv1: texture_2d<f32>;
@group(0) @binding(8) var y2: texture_2d<f32>;
@group(0) @binding(9) var uv2: texture_2d<f32>;
@group(0) @binding(10) var page: texture_2d<f32>;

fn grade(c: vec3f, f: vec4f) -> vec3f {
    let a = f.y;
    if (f.x == 1.0) { return (c - 0.5) * a + 0.5; }
    if (f.x == 2.0) { return c * a; }
    if (f.x == 3.0) { return mix(vec3f(dot(c, vec3f(.213, .715, .072))), c, a); }
    if (f.x == 4.0) {
        let sepia = vec3f(dot(c, vec3f(.393, .769, .189)), dot(c, vec3f(.349, .686, .168)), dot(c, vec3f(.272, .534, .131)));
        return mix(c, sepia, a);
    }
    // CSS hue-rotate. Sine and cosine are constant across a layer.
    let lum = vec3f(.213, .715, .072);
    let perp = vec3f(dot(c, vec3f(-.213, -.715, .928)), dot(c, vec3f(.143, .140, -.283)), dot(c, vec3f(-.787, .715, .072)));
    return mix(vec3f(dot(c, lum)), c, f.z) + perp * f.w;
}

fn edge(p: vec2f, a: vec2f, b: vec2f) -> f32 {
    let d = normalize(b - a);
    return dot(p - a, vec2f(-d.y, d.x));
}

// One clip over `base`, whose last number is how much of the pixel is covered.
fn draw(base: vec4f, pos: vec2f, l: Layer, y: texture_2d<f32>, uv: texture_2d<f32>, edges: vec4u, isolated: bool) -> vec4f {
    let size = l.place.zw;
    let corner = l.place.xy + size * (0.5 - l.style.x * 0.5);
    // The picture's own rectangle on the stage: outside it a letterbox is transparent, including when another
    // video is underneath. The box cuts a larger one, keeping every pixel it touches.
    let local = pos - l.uv.xy;
    if (any(local < vec2f(0.0)) || any(local >= l.uv.zw) || any(pos < floor(corner + 1e-3))
        || any(pos >= ceil(corner + size * l.style.x - 1e-3))) { return base; }
    // The browser snaps the origin of a scaled video to a device pixel.
    let p = (pos - whole(corner)) / l.style.x;
    var alpha = l.style.y;
    if (l.mask.z == 1.0) {
        // Rectangular clips use a scissor encompassing every touched pixel.
        if (any(p < floor(l.clip.xy)) || any(p >= ceil(l.clip.zw))) { return base; }
    } else if (l.mask.z == 2.0) {
        alpha *= saturate((l.clip.z - distance(p, l.clip.xy)) * l.style.x + 0.5);
    } else if (l.mask.z == 3.0) {
        // The half-plane approximation can otherwise add a pixel beyond a
        // sharp vertex. A pixel outside the polygon's bounds has zero area.
        if (isolated) {
            let lo = min(min(l.ab.xy, l.ab.zw), min(l.cd.xy, l.cd.zw));
            let hi = max(max(l.ab.xy, l.ab.zw), max(l.cd.xy, l.cd.zw));
            if (any(p + 0.5 / l.style.x <= lo) || any(p - 0.5 / l.style.x >= hi)) { return base; }
        }
        let d = min(min(edge(p, l.ab.xy, l.ab.zw), edge(p, l.ab.zw, l.cd.xy)),
                    min(edge(p, l.cd.xy, l.cd.zw), edge(p, l.cd.zw, l.ab.xy)));
        alpha *= saturate(d * l.style.x + 0.5);
    }
    if (l.ellipse.z > 0.0) {
        let r = length((p - l.ellipse.xy) / l.ellipse.zw);
        alpha *= saturate((l.mask.y - r) / (l.mask.y - l.mask.x));
    }
    if (alpha <= 0.0) { return base; }
    // Everything above is in the shown picture's axes, the sample in the coded one's.
    var rgb = footage(local / l.uv.zw, u32(l.style.w), y, uv, edges);
    for (var i = 0; i < 6; i++) {
        let f = l.fx[i];
        if (f.x == 0.0) { break; }
        rgb = saturate(grade(rgb, f));
    }
    // A draft stores the isolated layer as straight RGBA. Its editor applies
    // coverage when placing it above the other, independently movable tracks.
    if (isolated) { return vec4f(rgb, alpha); }
    if (l.style.z == 1.0) { rgb = 1.0 - (1.0 - base.rgb) * (1.0 - rgb); }
    return vec4f(mix(base.rgb, rgb, alpha), base.a);
}

@compute @workgroup_size(16, 16)
fn compose(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let p = vec2f(id.xy) + .5;
    let isolated = block.info.z > 0.0;
    var c = vec4f(0.0, 0.0, 0.0, select(1.0, 0.0, isolated));
    if (block.info.x > 0.0) { c = draw(c, p, block.layers[0], y0, uv0, block.edges, isolated); }
    if (block.info.x > 1.0) { c = draw(c, p, block.layers[1], y1, uv1, vec4u(0u), false); }
    if (block.info.x > 2.0) { c = draw(c, p, block.layers[2], y2, uv2, vec4u(0u), false); }
    if (block.info.y > 0.0) {
        let ink = textureLoad(page, id.xy, 0);
        c = vec4f(c.rgb * (1.0 - ink.a) + ink.rgb, c.a);
    }
    stage[id.y * block.stage.x + id.x] = pack4x8unorm(c.bgra);
}

// One plain clip over the picture so far, among looks (looks.wgsl) or graded.
@compute @workgroup_size(16, 16)
fn over(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let i = id.y * block.stage.x + id.x;
    let c = draw(vec4f(unpack4x8unorm(stage[i]).zyx, 1.0), vec2f(id.xy) + .5, block.layers[0], y0, uv0, block.edges, false);
    stage[i] = pack4x8unorm(c.bgra);
}

// The film's pages over all of it.
@compute @workgroup_size(16, 16)
fn ink(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let i = id.y * block.stage.x + id.x;
    let over = textureLoad(y0, id.xy, 0);
    stage[i] = pack4x8unorm(vec4f(unpack4x8unorm(stage[i]).xyz * (1.0 - over.a) + over.bgr, 1.0));
}

// The finished picture as an encoder takes it: BT.709 in video range, the brightness of each pixel, then one colour for
// every two by two. Four pixels across and two down at a time, as bytes lie four to a number here.
@compute @workgroup_size(16, 16)
fn to709(@builtin(global_invocation_id) id: vec3u) {
    if (any(id.xy >= block.area)) { return; }
    let row = block.area.x;
    var luma = vec2u(0u);
    var sum = array<vec2f, 2>(vec2f(0.0), vec2f(0.0));
    for (var y = 0u; y < 2u; y++) {
        for (var x = 0u; x < 4u; x++) {
            let at = vec2u(min(4u * id.x + x, block.stage.x - 1u), 2u * id.y + y);
            let c = unpack4x8unorm(table[at.y * block.stage.x + at.x]).zyx;
            let v = dot(c, vec3f(0.2126, 0.7152, 0.0722));
            luma[y] |= u32(floor(16.5 + 219.0 * v)) << (8u * x);
            sum[x / 2u] += (c.br - v) / vec2f(1.8556, 1.5748);
        }
    }
    stage[2u * id.y * row + id.x] = luma[0];
    stage[(2u * id.y + 1u) * row + id.x] = luma[1];
    let one = vec2u(floor(128.5 + 56.0 * sum[0]));
    let two = vec2u(floor(128.5 + 56.0 * sum[1]));
    stage[(block.stage.y + id.y) * row + id.x] = one.x | (one.y << 8u) | (two.x << 16u) | (two.y << 24u);
}
