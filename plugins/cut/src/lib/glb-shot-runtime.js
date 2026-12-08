// A bounded subset of glTF 2.0 (Khronos): self-contained static triangle meshes with opaque base colors.
// Kept free of imports so the same reader and camera can draw the Studio review and the saved film page.
export const GLB_MAX_BYTES = 16 * 1024 * 1024;
const MAX_TRIANGLES = 60000, MAX_POINTS = 3 * MAX_TRIANGLES;
export class GlbShotProblem extends Error {
  constructor(kind) { super('GLB ' + kind); this.kind = kind; }
}
const fail = kind => { throw new GlbShotProblem(kind); };
const requireGlb = (condition, kind = 'invalid') => { if (!condition) fail(kind); };
const num = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const vec = (v, length, cap = 10_000_000) => Array.isArray(v) && v.length === length
  && v.every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= cap);
const nonempty = value => value != null && (!Array.isArray(value) || value.length > 0);
const last = (a, i) => Array.isArray(a) && num(i, 0, a.length - 1) ? a[i] : fail('invalid');
const identity = [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const norm = v => {
  const len = Math.hypot(...v);
  return len > 1e-20 ? v.map(x=>x/len) : null;
};
const minus = (a,b) => a.map((x,i)=>x-b[i]);
function multiply(a,b) {
  const out = new Array(16);
  for(let col=0;col<4;col++)for(let row=0;row<4;row++){
    out[4*col+row] = a[row]*b[4*col]+a[row+4]*b[4*col+1]+a[row+8]*b[4*col+2]+a[row+12]*b[4*col+3];
  }
  return out;
}
function transform(node) {
  if (node.matrix != null) {
    const m=node.matrix;
    requireGlb(vec(m,16) && node.translation == null && node.rotation == null && node.scale == null
      && m[3]===0 && m[7]===0 && m[11]===0 && m[15]===1);
    return m;
  }
  const t=node.translation??[0,0,0], s=node.scale??[1,1,1], q=node.rotation??[0,0,0,1];
  requireGlb(vec(t,3) && vec(s,3) && vec(q,4,1.00001) && Math.abs(Math.hypot(...q)-1)<1e-4);
  const [x,y,z,w]=q;
  return [
    s[0]*(1-2*(y*y+z*z)), s[0]*2*(x*y+w*z), s[0]*2*(x*z-w*y),0,
    s[1]*2*(x*y-w*z), s[1]*(1-2*(x*x+z*z)), s[1]*2*(y*z+w*x),0,
    s[2]*2*(x*z+w*y), s[2]*2*(y*z-w*x), s[2]*(1-2*(x*x+y*y)),0,
    ...t,1,
  ];
}
const point = (m,v) => [0,1,2].map(i=>m[i]*v[0]+m[i+4]*v[1]+m[i+8]*v[2]+m[i+12]);

/** Parse only local GLB bytes. No URLs, extension execution, secondary fetches or GPU work. */
export function readGlbModel(buffer) {
  requireGlb(buffer instanceof ArrayBuffer && buffer.byteLength>=32,'invalid');
  requireGlb(buffer.byteLength<=GLB_MAX_BYTES,'limit');
  const view=new DataView(buffer), u=i=>view.getUint32(i,true);
  requireGlb(u(0)===0x46546c67 && u(4)===2 && u(8)===buffer.byteLength);
  const jsonLength=u(12), binStart=20+jsonLength+8;
  requireGlb(jsonLength>0 && jsonLength<=1024*1024 && jsonLength%4===0 && u(16)===0x4e4f534a && binStart<buffer.byteLength);
  const binLength=u(binStart-8);
  requireGlb(u(binStart-4)===0x004e4942 && binStart+binLength===buffer.byteLength && binLength%4===0);
  let gltf;
  try { gltf=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(buffer,20,jsonLength))); }
  catch { fail('invalid'); }
  requireGlb(gltf?.asset?.version==='2.0' && (gltf.asset.minVersion==null || gltf.asset.minVersion==='2.0'));
  requireGlb(Array.isArray(gltf.buffers) && gltf.buffers.length===1 && gltf.buffers[0] && gltf.buffers[0].uri==null,'unsupported');
  requireGlb(['extensionsUsed','extensionsRequired','images','textures','skins','animations','cameras']
    .every(key=>!nonempty(gltf[key])) && gltf.extensions==null,'unsupported');
  const bytes=gltf.buffers[0].byteLength;
  requireGlb(num(bytes,Math.max(1,binLength-3),binLength));
  requireGlb(Array.isArray(gltf.nodes) && gltf.nodes.length>0 && gltf.nodes.length<=128 &&
    Array.isArray(gltf.meshes) && gltf.meshes.length>0 && gltf.meshes.length<=128 &&
    Array.isArray(gltf.accessors) && gltf.accessors.length<=512 && Array.isArray(gltf.bufferViews) && gltf.bufferViews.length<=512,'limit');

  const accessor = (i,shape) => {
    const a=last(gltf.accessors,i);
    requireGlb(a && a.sparse==null && !a.normalized && a.extensions==null,'unsupported');
    const components=shape==='SCALAR'?1:3;
    const componentBytes=({5121:1,5123:2,5125:4,5126:4})[a.componentType];
    requireGlb(a.type===shape && componentBytes && (components===3?a.componentType===5126:a.componentType!==5126),'unsupported');
    const b=last(gltf.bufferViews,a.bufferView), width=components*componentBytes;
    requireGlb(b && b.buffer===0 && b.extensions==null);
    const base=b.byteOffset??0, offset=a.byteOffset??0, stride=b.byteStride??width;
    requireGlb(num(base,0,bytes) && num(b.byteLength,1,bytes-base) && num(offset,0,b.byteLength)
      && (base+offset)%componentBytes===0 && num(a.count,1,MAX_POINTS) && num(stride,width,252)
      && (b.byteStride==null || (components!==1 && stride%4===0))
      && offset+(a.count-1)*stride+width<=b.byteLength);
    const start=binStart+base+offset;
    const index=j=>{
      const at=start+j*stride;
      const n=componentBytes===1?view.getUint8(at):componentBytes===2?view.getUint16(at,true):view.getUint32(at,true);
      requireGlb(n < (componentBytes===1?255:componentBytes===2?65535:4294967295));
      return n;
    };
    return { count:a.count,index,vertex:j=>[0,4,8].map(n=>view.getFloat32(start+j*stride+n,true)) };
  };
  const items=[], seen=new Set(), paints=new Set();
  let triangles=0, usedMeshes=0;
  const chosen=last(gltf.scenes,gltf.scene??0);
  requireGlb(chosen && Array.isArray(chosen.nodes) && chosen.nodes.length>0 && chosen.nodes.length<=128);
  const visit=(id,parent,depth)=>{
    requireGlb(!seen.has(id) && depth<=24);
    seen.add(id);
    const n=last(gltf.nodes,id);
    requireGlb(n && n.skin==null && n.weights==null && n.camera==null && n.extensions==null,'unsupported');
    const m=multiply(parent,transform(n));
    requireGlb(vec(m,16));
    if(n.mesh!=null){
      const mesh=last(gltf.meshes,n.mesh);
      requireGlb(mesh && mesh.extensions==null && mesh.weights==null && Array.isArray(mesh.primitives)
        && mesh.primitives.length>0 && mesh.primitives.length<=32,'unsupported');
      const cols=[m.slice(0,3),m.slice(4,7),m.slice(8,11)];
      const co=[cross(cols[1],cols[2]),cross(cols[2],cols[0]),cross(cols[0],cols[1])];
      const det=dot(cols[0],co[0]);
      requireGlb(Math.abs(det)>1e-18);
      usedMeshes++;
      for(const p of mesh.primitives){
        requireGlb(p && (p.mode??4)===4 && p.targets==null && p.extensions==null && p.attributes
          && Object.keys(p.attributes).every(k=>k==='POSITION'||k==='NORMAL'||/^TEXCOORD_\d+$/.test(k)), 'unsupported');
        const material=p.material==null?{}:last(gltf.materials,p.material);
        requireGlb(material && material.extensions==null && (material.alphaMode??'OPAQUE')==='OPAQUE' &&
          material.normalTexture==null && material.occlusionTexture==null && material.emissiveTexture==null &&
          (material.emissiveFactor==null || (vec(material.emissiveFactor,3,0))) &&
          material.pbrMetallicRoughness?.baseColorTexture==null && material.pbrMetallicRoughness?.metallicRoughnessTexture==null,'unsupported');
        const color=material.pbrMetallicRoughness?.baseColorFactor??[1,1,1,1];
        requireGlb(vec(color,4,1) && color.every(v=>v>=0) && color[3]===1,'unsupported');
        paints.add(color.slice(0,3).join(','));
        const pos=accessor(p.attributes.POSITION,'VEC3'), normal=p.attributes.NORMAL==null?null:accessor(p.attributes.NORMAL,'VEC3');
        requireGlb(!normal || normal.count===pos.count);
        const index=p.indices==null?null:accessor(p.indices,'SCALAR'), count=index?.count??pos.count;
        requireGlb(count>=3&&count%3===0);
        requireGlb(triangles+count/3<=MAX_TRIANGLES,'limit');
        triangles+=count/3;
        for(let i=0;i<count;i+=3){
          const ids=[i,i+1,i+2].map(j=>index?index.index(j):j);
          requireGlb(ids.every(j=>num(j,0,pos.count-1)));
          const points=ids.map(j=>{
            const v=pos.vertex(j); requireGlb(vec(v,3));
            const p=point(m,v); requireGlb(vec(p,3)); return p;
          });
          const face=norm(cross(minus(points[1],points[0]),minus(points[2],points[0])));
          if(!face)continue;
          for(const [k,v] of points.entries()){
            let out=face;
            if(normal){
              const n=normal.vertex(ids[k]);requireGlb(vec(n,3,1.1));
              out=norm([0,1,2].map(j=>(co[0][j]*n[0]+co[1][j]*n[1]+co[2][j]*n[2])*Math.sign(det)))??face;
            }
            items.push(...v,...out,color[0],color[1],color[2]);
          }
        }
      }
    }
    if(n.children!=null){
      requireGlb(Array.isArray(n.children)&&n.children.length<=128);
      for(const child of n.children)visit(child,m,depth+1);
    }
  };
  for(const node of chosen.nodes)visit(node,identity,0);
  requireGlb(items.length>=27);
  const lo=[Infinity,Infinity,Infinity], hi=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<items.length;i+=9)for(let j=0;j<3;j++){
    lo[j]=Math.min(lo[j],items[i+j]); hi[j]=Math.max(hi[j],items[i+j]);
  }
  const center=lo.map((n,j)=>(n+hi[j])/2);
  let radius=0;
  for(let i=0;i<items.length;i+=9){
    for(let j=0;j<3;j++)items[i+j]-=center[j];
    radius=Math.max(radius,Math.hypot(items[i],items[i+1],items[i+2]));
  }
  requireGlb(radius>1e-8 && Number.isFinite(radius));
  for(let i=0;i<items.length;i+=9)for(let j=0;j<3;j++)items[i+j]/=radius;
  return { data:new Float32Array(items), triangles:items.length/27, meshes:usedMeshes, materials:paints.size, bounds:{lo,hi} };
}

export function glbDigest(bytes) {
  return crypto.subtle.digest('SHA-256',bytes).then(hash=>
    [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join(''));
}

const vert = [
  'attribute vec3 aPoint,aNormal,aColor;',
  'uniform vec2 uY,uX; uniform float uAspect,uFit;',
  'varying vec3 rgb;',
  'vec3 rot(vec3 p){p=vec3(uY.x*p.x+uY.y*p.z,p.y,-uY.y*p.x+uY.x*p.z);',
  'return vec3(p.x,uX.x*p.y-uX.y*p.z,uX.y*p.y+uX.x*p.z);}',
  'void main(){ vec3 n=rot(aNormal),p=rot(aPoint); float d=4.4-p.z;',
  'float key=max(dot(n,normalize(vec3(-0.5,1.0,1.0))),0.0);',
  'float rim=max(dot(n,normalize(vec3(1.0,0.0,-0.7))),0.0);',
  'rgb=clamp(aColor*(0.39+0.60*key)+0.05*rim,0.,1.);',
  'gl_Position=vec4(4.1*uFit*p.x/uAspect,4.1*uFit*p.y,0.95*d-1.4,d); }',
].join('\n');
const frag='precision mediump float; varying vec3 rgb; void main(){gl_FragColor=vec4(pow(rgb,vec3(0.454545)),1.);}';

export function glbCamera(t, orbit=1) {
  const x=Math.min(1,Math.max(0,Number.isFinite(t)?t/6:0));
  const rate=Number.isFinite(orbit)?Math.min(2,Math.max(-2,orbit)):1;
  return { yaw:-.65+1.48*x*x*(3-2*x)*rate, pitch:-.24 };
}

export function mountGlbCamera(canvas, model) {
  const gl=canvas.getContext('webgl',{alpha:true,antialias:true,preserveDrawingBuffer:true});
  if(!gl)fail('webgl');
  const shader=(type,source)=>{
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){gl.deleteShader(shader);fail('webgl');}
    return shader;
  };
  const vertex=shader(gl.VERTEX_SHADER,vert), fragment=shader(gl.FRAGMENT_SHADER,frag);
  const program=gl.createProgram(), buffer=gl.createBuffer();
  gl.attachShader(program,vertex);gl.attachShader(program,fragment);gl.linkProgram(program);
  gl.deleteShader(vertex);gl.deleteShader(fragment);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)){gl.deleteProgram(program);gl.deleteBuffer(buffer);fail('webgl');}
  gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,model.data,gl.STATIC_DRAW);
  const attribs=['aPoint','aNormal','aColor'].map(key=>gl.getAttribLocation(program,key));
  const [yaw,tilt,aspect,fit]=['uY','uX','uAspect','uFit'].map(key=>gl.getUniformLocation(program,key));
  return {
    draw(t, orbit=1) {
      if (gl.isContextLost()) fail('webgl');
      const {yaw:y,pitch:x}=glbCamera(t,orbit);
      const box=canvas.getBoundingClientRect(), d=Math.min(2,window.devicePixelRatio||1);
      const w=Math.max(1,Math.min(4096,Math.round(box.width*d))), h=Math.max(1,Math.min(4096,Math.round(box.height*d)));
      if(canvas.width!==w)canvas.width=w;
      if(canvas.height!==h)canvas.height=h;
      gl.viewport(0,0,w,h);gl.enable(gl.DEPTH_TEST);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      attribs.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,3,gl.FLOAT,false,36,i*12);});
      gl.uniform2f(yaw,Math.cos(y),Math.sin(y));gl.uniform2f(tilt,Math.cos(x),Math.sin(x));
      gl.uniform1f(aspect,w/h);gl.uniform1f(fit,.83*Math.min(1,w/h));
      gl.drawArrays(gl.TRIANGLES,0,model.data.length/9);
    },
    dispose() { gl.deleteBuffer(buffer);gl.deleteProgram(program); },
  };
}
