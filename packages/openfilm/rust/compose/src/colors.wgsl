// How footage becomes the stage's colours: its numbers by their matrix, then through the tables of its grade.
// Goes before every shader that draws footage. The Mac's own is metal-colors.swift: what one says, the other says.
@group(0) @binding(2) var<storage, read> table: array<u32>;
@group(0) @binding(3) var tapped: sampler;

// Halves away from nought.
fn whole(v: vec2f) -> vec2f { return sign(v) * floor(abs(v) + .5); }

// The browser sees SDR footage retagged with the sRGB transfer. Convert SMPTE C primaries to the stage's BT.709
// primaries in linear light.
fn on_stage(rgb: vec3f) -> vec3f {
    let light = select(pow((rgb + .055) / 1.055, vec3f(2.4)), rgb / 12.92, rgb <= vec3f(.04045));
    let c = saturate(vec3f(dot(light, vec3f(.939542, .050181, .010277)),
                           dot(light, vec3f(.017772, .965793, .016435)),
                           dot(light, vec3f(-.001622, -.004370, 1.005992))));
    return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - .055, 12.92 * c, c <= vec3f(.0031308));
}

fn entry(i: u32) -> vec3f {
    return vec3f(bitcast<f32>(table[3u * i]), bitcast<f32>(table[3u * i + 1u]), bitcast<f32>(table[3u * i + 2u]));
}

// Through a grade's tables one after another, each between four corners of the cell a colour lies in, as FFmpeg goes
// between them: those of one of the six tetrahedra the cell is made of. Red goes fastest in a table.
fn graded(rgb: vec3f, edges: vec4u) -> vec3f {
    var c = rgb;
    var begins = 0u;
    for (var i = 0u; i < 4u; i++) {
        let n = edges[i];
        if (n == 0u) { break; }
        let at = saturate(c) * f32(n - 1u);
        let cell = min(vec3u(at), vec3u(n - 2u));
        var f = at - vec3f(cell);
        var stride = vec3u(1u, n, n * n);
        let first = begins + cell.x + n * (cell.y + n * cell.z);
        if (f.x < f.y) { f = f.yxz; stride = stride.yxz; }
        if (f.y < f.z) { f = f.xzy; stride = stride.xzy; }
        if (f.x < f.y) { f = f.yxz; stride = stride.yxz; }
        let a = entry(first);
        let b = entry(first + stride.x);
        let d = entry(first + stride.x + stride.y);
        let e = entry(first + 1u + n + n * n);
        c = saturate(a + f.x * (b - a) + f.y * (d - b) + f.z * (e - d));
        begins += n * n * n;
    }
    return c;
}

// The kind of footage: 1 for BT.601, twice its quarter turns, 8 for BT.2020, 16 for ten bits, 32 for full range.
fn footage(shown: vec2f, kind: u32, y: texture_2d<f32>, uv: texture_2d<f32>, edges: vec4u) -> vec3f {
    var st = shown;
    switch (kind >> 1u) & 3u {
        case 1u: { st = vec2f(st.y, 1.0 - st.x); }
        case 2u: { st = 1.0 - st; }
        case 3u: { st = vec2f(1.0 - st.y, st.x); }
        default: {}
    }
    // Ten bits lie in the top of sixteen. Either way in eight bits' steps.
    let deep = (kind & 16u) != 0u;
    let sd = (kind & 1u) != 0u;
    let unit = select(255.0, 65535.0 / 256.0, deep);
    var v = textureSampleLevel(y, tapped, st, 0.0).r * unit;
    var cbcr = textureSampleLevel(uv, tapped, st, 0.0).rg * unit - 128.0;
    // Of ten bits that are the stage's colours already a browser keeps the upper eight: three eighths less, on average.
    if (deep && edges.x == 0u) { v -= .375; cbcr -= .375; }
    if ((kind & 32u) != 0u) {
        v /= 255.0;
        cbcr /= 255.0;
    } else {
        v = (v - 16.0) / 219.0;
        cbcr /= 224.0;
    }
    var k = vec4f(1.5748, -.187324, -.468124, 1.8556);
    if ((kind & 8u) != 0u) { k = vec4f(1.4746, -.164553, -.571353, 1.8814); }
    else if (sd) { k = vec4f(1.402, -.344136, -.714136, 1.772); }
    let rgb = saturate(v + vec3f(k.x * cbcr.y, dot(cbcr, k.yz), k.w * cbcr.x));
    if (edges.x > 0u) { return graded(rgb, edges); }
    if (sd) { return on_stage(rgb); }
    return rgb;
}
