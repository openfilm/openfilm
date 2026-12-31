/*
 * An on-demand WebGL2 turntable for our Blender exports. One GLB, one draw
 * call per frame and no idle animation. Reproject the two original Blender
 * exposures onto the relief. Only newly revealed surfaces need full
 * procedural shading. No external glTF resources are fetched.
 */
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function modelMatrix(parent, node) {
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const scale = node.scale ?? [1, 1, 1];
  const local = node.matrix ?? [
    1-2*(y*y+z*z), 2*(x*y+w*z), 2*(x*z-w*y), 0,
    2*(x*y-w*z), 1-2*(x*x+z*z), 2*(y*z+w*x), 0,
    2*(x*z+w*y), 2*(y*z-w*x), 1-2*(x*x+y*y), 0,
    ...node.translation ?? [0, 0, 0], 1,
  ].map((n, i) => i < 12 ? n * scale[i >> 2] : n);
  return local.map((_, i) => {
    const c = i & 12, r = i & 3;
    return parent[r] * local[c] + parent[r+4] * local[c+1] +
      parent[r+8] * local[c+2] + parent[r+12] * local[c+3];
  });
}

// Flatten node transforms and pack the material with each vertex. All
// primitive indices refer to a single buffer after the offset adjustment.
const stride = 16;
function badgeMesh(bytes, badgeId) {
  const file = new DataView(bytes);
  const u32 = offset => file.getUint32(offset, true);
  const length = u32(12), binary = 28 + length;
  if (u32(0) !== 0x46546c67 || u32(4) !== 2 || u32(8) !== bytes.byteLength ||
      u32(16) !== 0x4e4f534a || u32(binary-4) !== 0x004e4942) throw Error('Invalid badge GLB');
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, length)));
  function read(index, kind) {
    const a = doc.accessors[index], b = doc.bufferViews[a.bufferView];
    const width = kind === 'indices' ? 1 : kind === 'color' && a.type === 'VEC4' ? 4 : 3;
    let Type;
    if (kind === 'indices') Type = ({5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array})[a.componentType];
    else if (kind === 'color' && a.normalized) Type = ({5121: Uint8Array, 5123: Uint16Array})[a.componentType];
    else if (a.componentType === 5126) Type = Float32Array;
    if (!Type || b.buffer || a.sparse || a.type !== (width === 1 ? 'SCALAR' : 'VEC' + width)) {
      throw Error('Unsupported badge geometry');
    }
    const step = b.byteStride ? b.byteStride / Type.BYTES_PER_ELEMENT : width;
    const offset = binary + (b.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const data = new Type(bytes, offset, (a.count - 1) * step + width);
    return { data, step, count: a.count, divisor: a.normalized ? 2 ** (8 * Type.BYTES_PER_ELEMENT) - 1 : 1 };
  }

  const parts = [];
  let count = 0, elements = 0;
  function visit(index, parent) {
    const node = doc.nodes[index], matrix = modelMatrix(parent, node);
    if (node.mesh != null) {
      for (const primitive of doc.meshes[node.mesh].primitives) {
        if ((primitive.mode ?? 4) !== 4) throw Error('Only triangle meshes are supported');
        const position = read(primitive.attributes.POSITION, 'position');
        const normal = read(primitive.attributes.NORMAL, 'normal');
        // Blender stores the enamel gradient as linear RGB. Opaque medals use
        // the same RGB components when the exporter includes an alpha channel.
        const tint = primitive.attributes.COLOR_0;
        const color = tint == null ? null : read(tint, 'color');
        if (color && color.count !== position.count) throw Error('Invalid badge colors');
        const indices = primitive.indices == null ? null : read(primitive.indices, 'indices');
        const material = doc.materials?.[primitive.material] ?? {};
        const pbr = material.pbrMetallicRoughness ?? {};
        const surface = [
          ...(pbr.baseColorFactor ?? [1, 1, 1]).slice(0, 3), pbr.metallicFactor ?? 1,
          ...(material.emissiveFactor ?? [0, 0, 0]), pbr.roughnessFactor ?? 1,
          material.extensions?.KHR_materials_clearcoat?.clearcoatFactor ?? 0,
          material.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1,
        ];
        parts.push({ position, normal, color, matrix, indices, surface });
        count += position.count;
        elements += indices?.count ?? position.count;
      }
    }
    for (const child of node.children ?? []) visit(child, matrix);
  }
  for (const index of doc.scenes[doc.scene ?? 0].nodes) visit(index, identity);
  if (!count || !elements) throw Error('Empty badge geometry');

  const vertices = new Float32Array(count * stride), triangles = new Uint32Array(elements);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let base = 0, write = 0;
  for (const { position, normal, color, matrix: m, indices, surface } of parts) {
    // Cofactors are proportional to the inverse transpose for normals.
    const n = [];
    for (let col = 0; col < 3; col++) {
      const u = (col+1)%3 * 4, v = (col+2)%3 * 4;
      n.push(m[u+1]*m[v+2]-m[u+2]*m[v+1], m[u+2]*m[v]-m[u]*m[v+2], m[u]*m[v+1]-m[u+1]*m[v]);
    }
    const p = position.data, a = normal.data;
    for (let i = 0; i < position.count; i++) {
      const k = (base + i) * stride, j = i * position.step, h = i * normal.step;
      for (let axis = 0; axis < 3; axis++) {
        const value = m[axis]*p[j] + m[axis+4]*p[j+1] + m[axis+8]*p[j+2] + m[axis+12];
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
        vertices[k+axis] = value;
        vertices[k+3+axis] = n[axis]*a[h] + n[axis+3]*a[h+1] + n[axis+6]*a[h+2];
      }
      vertices.set(surface, k+6);
      if (color) {
        for (let channel = 0; channel < 3; channel++) {
          vertices[k+6+channel] *= color.data[i*color.step+channel] / color.divisor;
        }
      }
    }
    for (let i = 0; i < (indices?.count ?? position.count); i++) {
      triangles[write++] = base + (indices ? indices.data[i*indices.step] : i);
    }
    base += position.count;
  }
  // The artwork was photographed around the Blender origin, not a per-object
  // bounding box. Preserve the actual setback of the rim and raised details.
  const root = doc.nodes[doc.scenes[doc.scene ?? 0].nodes[0]];
  const unit = root.scale?.[0] ?? 1;
  // The Makers medal carries no mark of its rig: the badge says which it is.
  const rig = badgeId === 'makers' ? 'makers' : doc.asset.extras?.portrait;
  if (!(unit > 0) || !max.every((n,i) => n > min[i] && Number.isFinite(n - min[i]))) throw Error('Invalid badge dimensions');
  for (let i = 0; i < vertices.length; i += stride) {
    for (let j = 0; j < 3; j++) vertices[i+j] /= unit;
    if (rig === 'makers') vertices[i+1] -= .01;
  }
  return { vertices, triangles, rig };
}

function rotation(yaw, pitch) {
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch);
  return [a,d*b,-c*b, 0,c,d, b,-d*a,c*a];
}

// Same framing as the Cycles renders. The festival medals were shot with
// a 105 mm lens. The inset inscriptions use a flatter view on the reverse.
function cameras(rig) {
  // Both Makers exposures use a 105 mm lens aimed straight at (0, 0, .01)
  // from 6.16 units away. Keep the projected seams in register on a turn.
  if (rig === 'makers') {
    return {
      framing: [210 / (36 * 6.16), 1 / 6.16],
      faces: [0, Math.PI].map(yaw => ({ yaw, pitch: 0, matrix: rotation(yaw, 0) })),
    };
  }
  const festival = rig === 'festival';
  const distance = Math.hypot(1.55,5.88,.84);
  const framing = festival ? [210 / (36 * distance), 1/distance] : [2/2.37,0];
  const faces = [false,true].map(back => {
    const [x,z,y] = festival ? [1.55,5.88,.83] : back && rig === 'mint' ? [.6,8,.68] : [.83,8,1.05];
    const yaw = (back ? Math.PI : 0) - Math.atan2(x,z);
    const pitch = Math.atan2(y,Math.hypot(x,z));
    return { yaw, pitch, matrix:rotation(yaw,pitch) };
  });
  return { faces, framing };
}

const lens = `
uniform vec2 framing;
uniform mat3 exposure;
vec4 project(vec3 p) {
  vec3 q = exposure * p;
  return vec4(q.xy * framing.x, -.45*q.z, 1.-framing.y*q.z);
}`;

// A small offset in the direction of the key light leaves a contact
// shadow under the relief. Both sides share a single static depth atlas.
const shadow = `
vec3 lightSpace(vec3 p, float side) {
  float z = side * p.z;
  return vec3((p.xy - vec2(-.17*side,.22)*z)*.82, -z);
}`;

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 baseMetal;
layout(location=3) in vec4 lightRough;
layout(location=4) in vec2 coatGlow;
uniform mat3 turn;
uniform vec2 scale;
${lens}
out vec3 world, norm, local, localNorm;
out vec4 color, glow;
out float coat;
void main() {
  local = position;
  localNorm = normalize(normal);
  world = turn * local;
  norm = turn * localNorm;
  color = baseMetal;
  glow = vec4(lightRough.rgb * coatGlow.y, lightRough.a);
  coat = coatGlow.x;
  gl_Position = vec4(world.xy * scale, -.45 * world.z, 1. - world.z * framing.y);
}`;

const fragment = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 world, norm, local, localNorm;
in vec4 color, glow;
in float coat;
out vec4 result;
uniform sampler2DShadow atlas;
uniform sampler2D positive;
uniform sampler2D negative;
uniform vec2 pose;
uniform float sweep;
${lens}
${shadow}

float contact() {
  float side = localNorm.z >= 0. ? 1. : -1.;
  vec3 uv = .5 + .5 * lightSpace(local, side);
  uv.x = uv.x * .5 + (side > 0. ? 0. : .5);
  uv.y *= .5;
  uv.z -= .0011;
  float lit = texture(atlas, uv);
  vec2 dir = vec2(1.,0.);
  for(int i=1;i<=12;i++) {
    dir = mat2(-.73737,.67549,-.67549,-.73737)*dir;
    vec2 delta = vec2(.5,.5) * dir * (.00125*float(i));
    lit += texture(atlas, uv + vec3(delta,0.));
  }
  return 1. - .52 * smoothstep(.45,.98,abs(localNorm.z)) * (1. - lit/13.);
}

// Broad warm key, cool fill and narrow white strips reflected along
// curved edges. The reflection softens with the exported roughness.
vec3 studio(vec3 r, float rough) {
  float w = .032 + .52 * rough * rough;
  vec3 c = mix(vec3(.11,.08,.09), vec3(.63,.68,.80), .5+.5*r.y);
  float key = dot(r, normalize(vec3(-.48,.62,.76)));
  float fill = dot(r, normalize(vec3(.86,.08,.50)));
  c += vec3(3.6,3.4,3.0) * smoothstep(.85-w,.94+w,key);
  c += vec3(1.5,1.9,2.6) * smoothstep(.86-w,1.+w,fill);
  float strip = abs(r.x + .52*r.y + .203*r.z);
  c += vec3(1.4,1.22,1.09) * (.019/w) * (1.-smoothstep(.02,.07+w,strip));
  c += vec3(2.9,2.5,2.1) * (1. - smoothstep(.035,.07+w,abs(r.y+.67-.19*r.x)));
  c += vec3(1.5,1.8,2.1) * (1. - smoothstep(.03,.11+w,abs(r.z+.48)));
  return mix(c, vec3(.54), rough * rough);
}

void main() {
  vec3 n = normalize(norm);
  vec3 v = normalize(vec3(0.,0.,6.) - world);
  if (dot(n,v)<0.) n = -n;
  float rough = clamp(glow.a,.04,1.);
  float metal = color.a;
  vec3 base = color.rgb;
  vec3 r = reflect(-v,n);
  vec3 reflection = studio(r, rough);
  float softbox = smoothstep(-.06,.33,-r.x + .35*r.y);
  reflection += vec3(.34,.28,.26) * softbox;
  float edge = pow(1.-clamp(dot(n,v),0.,1.),5.);
  vec3 fresnel = mix(mix(vec3(.026),base,metal),vec3(1.-rough*.55),edge);
  vec3 keyDir = vec3(-1.65,1.26,2.4) - world;
  vec3 fillDir = vec3(1.87,.0,1.7) - world;
  float key = max(0.,dot(n,normalize(keyDir)));
  float fill = max(0.,dot(n,normalize(fillDir)));
  vec3 light = vec3(.32,.37,.5)
    + vec3(1.12,.94,.85)*key*(10./dot(keyDir,keyDir))
    + vec3(.32,.40,.56)*fill*(6./dot(fillDir,fillDir));
  vec3 c = base * light * (1.-metal) + reflection * (fresnel + .017*coat);
  float hot = smoothstep(.15,1.32,max(max(c.r,c.g),c.b));
  c = mix(c, vec3(dot(c,vec3(.27,.54,.19))), hot*.26);
  c *= vec3(1.0,.91,1.07);
  c *= 1. - .09 * smoothstep(.54,1.,length(local.xy));
  c = c * contact() + glow.rgb;
  // A soft shoulder preserves the warm color of polished highlights.
  c = max(vec3(0.),c-.016);
  vec3 high = max(c-.50,0.);
  c = min(c,vec3(.50)) + .50*high/(high+.50);
  vec3 shaded = pow(c,vec3(.45));
  // Project only where this point was actually visible to the original
  // camera. In particular, never paint the face across the coin's edge.
  vec4 clip = project(local);
  vec3 p = .5 + .5*clip.xyz / clip.w;
  vec2 uv = vec2(p.x,1.-p.y);
  vec4 baked = pose.y > 0. ? texture(negative,uv) : texture(positive,uv);
  vec3 address = vec3((p.xy + vec2(pose.y,1.))*.5,p.z-.0014);
  float visible = texture(atlas,address);
  float amount = smoothstep(.3,.98,baked.a) * pose.x * visible;
  vec3 photo = mix(shaded,baked.rgb,amount);
  // The short reveal has a moving softbox. Portraits and manual turns use the unmodified exposure.
  if (abs(sweep) < 2.) {
    float beam = world.x - .41*world.y - sweep;
    float curve = pow(max(0.,1.-abs(dot(n,v))),.45);
    float band = .26*exp(-12.*beam*beam) + .54*exp(-140.*beam*beam);
    float shine = (.28 + .34*metal + .7*curve) * band;
    photo += min(1.-.68*photo,vec3(.86))*shine*vec3(1.,.96,.86);
  }
  result = vec4(photo,1.);
}`;

function renderer(gl, mesh, release, camera, portraits) {
  function program(v, f) {
    const p = gl.createProgram();
    release.push(() => gl.deleteProgram(p));
    for (const [type, source] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(p, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p) || 'Invalid badge shader');
    return p;
  }
  const plate = program(`#version 300 es
    layout(location=0) in vec3 position;
    uniform float side;
    ${shadow}
    ${lens}
    void main(){ gl_Position = side == 0. ? project(position) : vec4(lightSpace(position,side),1.); }`,
    '#version 300 es\nvoid main(){}');
  const enamel = program(vertex, fragment);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  release.push(() => gl.deleteVertexArray(vao));
  for (const [target, data] of [[gl.ARRAY_BUFFER, mesh.vertices], [gl.ELEMENT_ARRAY_BUFFER, mesh.triangles]]) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(target, buffer);
    gl.bufferData(target, data, gl.STATIC_DRAW);
    release.push(() => gl.deleteBuffer(buffer));
  }
  for (const [location, size, start] of [[0,3,0], [1,3,3], [2,4,6], [3,4,10], [4,2,14]]) {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride*4, start*4);
  }
  const count = mesh.triangles.length;
  const draw = () => gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);

  const map = gl.createTexture(), target = gl.createFramebuffer();
  release.push(() => { gl.deleteTexture(map); gl.deleteFramebuffer(target); });
  gl.bindTexture(gl.TEXTURE_2D, map);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 2048, 2048);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('No badge depth atlas');
  gl.useProgram(plate);
  gl.enable(gl.DEPTH_TEST);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  for (const side of [1,-1]) {
    gl.viewport(side > 0 ? 0 : 1024, 0, 1024, 1024);
    gl.uniform1f(gl.getUniformLocation(plate,'side'), side);
    draw();
  }
  gl.uniform1f(gl.getUniformLocation(plate,'side'), 0);
  gl.uniform2fv(gl.getUniformLocation(plate,'framing'),camera.framing);
  for (const [index,face] of camera.faces.entries()) {
    gl.viewport(index * 1024, 1024, 1024, 1024);
    gl.uniformMatrix3fv(gl.getUniformLocation(plate,'exposure'),false,face.matrix);
    draw();
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.useProgram(enamel);
  gl.uniform2fv(gl.getUniformLocation(enamel,'framing'),camera.framing);
  for (const [i,name] of ['positive','negative'].entries()) {
    const texture = gl.createTexture();
    release.push(() => gl.deleteTexture(texture));
    gl.activeTexture(gl.TEXTURE1+i);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    if (portraits) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,portraits[i]);
    else gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(gl.getUniformLocation(enamel,name),i+1);
  }
  gl.activeTexture(gl.TEXTURE0);
  const exposure = gl.getUniformLocation(enamel,'exposure'), pose = gl.getUniformLocation(enamel,'pose');
  const turn = gl.getUniformLocation(enamel,'turn'), scale = gl.getUniformLocation(enamel,'scale');
  if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw Error('Badge rendering unavailable');
  const beam = gl.getUniformLocation(enamel,'sweep');
  return (yaw, pitch, zoom = 1, sweep = 3) => {
    gl.uniform1f(beam,sweep);
    const { width, height } = gl.canvas;

    const matrix = rotation(yaw,pitch);
    const side = Math.cos(yaw) < 0 ? 1 : 0;
    const reference = camera.faces[side].matrix;
    const alignment = matrix[2]*reference[2] + matrix[5]*reference[5] + matrix[8]*reference[8];
    const size = zoom * camera.framing[0] * Math.min(width,height);
    gl.viewport(0,0,width,height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(scale,size / width,size / height);
    gl.uniformMatrix3fv(turn,false,matrix);
    gl.uniformMatrix3fv(exposure,false,reference);
    gl.uniform2f(pose,Math.pow(Math.max(0,alignment),1.35),side);
    draw();
  };
}

/**
 * Mount on a canvas sized by its parent. A rejected promise leaves the
 * static poster in charge. Pass a signal to cancel an in-flight load.
 * @param {HTMLCanvasElement} canvas
 * @param {string | Blob} url
 * @param {{ badgeId?: string, onSide?: (back: boolean) => void, onRest?: (back: boolean) => void, onMotion?: () => void,
 *   portraits?: CanvasImageSource[], isBack?: () => boolean, signal?: AbortSignal, reducedMotion?: boolean }} [options]
 */
export async function mountBadge(canvas, url, {
  badgeId, onSide, onRest, onMotion, portraits, isBack, signal, reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches,
} = {}) {
  const response = url instanceof Blob ? new Response(url) : await fetch(url, { signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(20000)]) });
  if (!response.ok) throw Error('Badge could not be loaded');
  const bytes = await response.arrayBuffer();
  signal?.throwIfAborted();
  const mesh = badgeMesh(bytes, badgeId);
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) throw Error('WebGL2 unavailable');

  const release = [];
  const camera = cameras(mesh.rig);
  // The owner may have flipped the photographs while the model was loading.
  let {yaw,pitch} = camera.faces[isBack?.() ? 1 : 0];
  let frame, destination, destroyed = false, back;
  let zoom = 1, sweep = 3;
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (frame != null) cancelAnimationFrame(frame);
    gl.useProgram(null);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const clean of release.reverse()) clean();
    release.length = 0;
  }

  try {
    const draw = renderer(gl, mesh, release, camera, portraits);
    const { PI } = Math;
    const paint = () => {
      if (destroyed) return;
      draw(yaw, pitch, zoom, sweep);
      const side = Math.cos(yaw) < 0;
      if (back !== side) { back = side; onSide?.(side); }
    };
    const initial = [canvas.width, canvas.height];
    release.push(() => { [canvas.width, canvas.height] = initial; });
    let sized = false;
    function resize() {
      if (destroyed) return;
      const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
      const density = Math.min(3, Math.max(2, 1.5 * devicePixelRatio), 1280 / Math.max(w,h));
      const width = Math.max(1, Math.round(w * density)), height = Math.max(1, Math.round(h * density));
      if (sized && width === canvas.width && height === canvas.height) return;
      canvas.width = width;
      canvas.height = height;
      sized = true;
      paint();
    }

    function face(wantBack) {
      if (destroyed) return;
      cancelAnimationFrame(frame);
      destination = wantBack;
      const start = performance.now(), from = yaw, tilt = pitch;
      const dest = camera.faces[wantBack ? 1 : 0];
      const to = 2*PI*Math.round((yaw - dest.yaw) / (2*PI)) + dest.yaw;
      onMotion?.();
      function animate(time) {
        const t = reducedMotion ? 1 : Math.min(1, Math.max(0, (time - start)/495));
        const eased = t*t*(3-2*t);
        yaw = from + (to-from)*eased;
        pitch = tilt + (dest.pitch-tilt)*eased;
        paint();
        if (t === 1) { destination = undefined; onRest?.(wantBack); }
        if (!destroyed && t < 1) frame = requestAnimationFrame(animate);
      }
      animate(start);
    }
    const flip = () => face(!(destination ?? back));
    const reset = () => face(false);
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    release.push(() => observer.disconnect());
    signal?.addEventListener('abort', destroy, { once: true });
    release.push(() => signal?.removeEventListener('abort', destroy));
    function startDrag() {
      cancelAnimationFrame(frame);
      destination = undefined;
      const from = yaw, tilt = pitch;
      const speed = 1.38 * PI / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
      onMotion?.();
      return (dx, dy) => {
        if (destroyed) return;
        yaw = from + dx * speed;
        pitch = Math.max(-1.14, Math.min(1.14, tilt + dy * speed));
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(paint);
      };
    }
    resize();
    // The reveal borrows the same camera. Give it back at the exact front pose
    // before enabling pointer input, including after replaying from the back.
    function present(yawDelta = 0, pitchDelta = 0, size = 1, light = 3) {
      if (destroyed) return;
      cancelAnimationFrame(frame);
      destination = undefined;
      yaw = camera.faces[0].yaw + yawDelta;
      pitch = camera.faces[0].pitch + pitchDelta;
      zoom = size;
      sweep = light;
      paint();
    }
    return { flip, reset, startDrag, present, destroy };
  } catch (error) {
    destroy();
    throw error;
  }
}
