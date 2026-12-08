import assert from 'node:assert/strict';
import test from 'node:test';
import { GLB_MAX_BYTES, glbCamera, glbDigest, GlbShotProblem, readGlbModel } from './glb-shot-runtime.js';

function encode(change = (_: any) => {}, indices = [0, 1, 2]) {
  const bytes = Buffer.alloc(80);
  for (const [i, v] of [0,0,0, 2,0,0, 0,2,0, 0,0,1, 0,0,1, 0,0,1].entries()) bytes.writeFloatLE(v, i*4);
  indices.forEach((n,i)=>bytes.writeUInt16LE(n,72+i*2));
  const data = {
    asset:{version:'2.0'},
    buffers:[{byteLength:78}],
    bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:36},{buffer:0,byteOffset:72,byteLength:6}],
    accessors:[
      {bufferView:0,componentType:5126,count:3,type:'VEC3'},
      {bufferView:1,componentType:5126,count:3,type:'VEC3'},
      {bufferView:2,componentType:5123,count:3,type:'SCALAR'},
    ],
    nodes:[{translation:[3,0,0],children:[1]},{mesh:0,scale:[2,1,1]}],
    scene:0,scenes:[{nodes:[0]}],
    meshes:[{primitives:[{mode:4,material:0,indices:2,attributes:{POSITION:0,NORMAL:1}}]}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:[.1,.4,.7,1]}}],
  };
  change(data);
  const json = Buffer.from(JSON.stringify(data));
  const padded = Math.ceil(json.length/4)*4;
  const glb = Buffer.alloc(12+8+padded+8+bytes.length,32);
  glb.writeUInt32LE(0x46546c67,0);glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);
  glb.writeUInt32LE(padded,12);glb.writeUInt32LE(0x4e4f534a,16);json.copy(glb,20);
  glb.writeUInt32LE(bytes.length,20+padded);glb.writeUInt32LE(0x004e4942,24+padded);bytes.copy(glb,28+padded);
  return Uint8Array.from(glb).buffer;
}
const reason = (kind: string) => (error: unknown) => error instanceof GlbShotProblem && error.kind===kind;

test('checked GLB preserves instance translation, scale, winding-normal direction and base color in the normalized mesh', async ()=>{
  const data=encode();
  const model=readGlbModel(data);
  assert.equal(model.triangles,1);
  assert.equal(model.meshes,1);
  assert.equal(model.materials,1);
  assert.deepEqual(model.bounds,{lo:[3,0,0],hi:[7,2,0]});
  assert.equal(model.data.length,27);
  assert.deepEqual([...model.data.subarray(3,6)],[0,0,1]);
  assert.deepEqual([...model.data.subarray(6,9)],Array.from(new Float32Array([.1,.4,.7])));
  const transformed=readGlbModel(encode(glb=>{
    glb.nodes[1]={mesh:0,matrix:[0,1,0,0,-1,0,0,0,0,0,1,0,0,0,0,1]};
  }));
  assert.deepEqual(transformed.bounds,{lo:[1,0,0],hi:[3,2,0]});
  assert.notEqual(await glbDigest(data),await glbDigest(encode(x=>x.nodes[0].translation[0]=4)));
  const missingNormal=readGlbModel(encode(x=>delete x.meshes[0].primitives[0].attributes.NORMAL));
  assert.deepEqual([...missingNormal.data.subarray(3,6)],[0,0,1]);
  const withoutIndex=readGlbModel(encode(x=>delete x.meshes[0].primitives[0].indices));
  assert.equal(withoutIndex.triangles,1);
});

test('invalid offsets, indices, cycles, skinning, external resources and unsupported material data fail closed',()=>{
  assert.throws(()=>readGlbModel(encode(()=>{},[0,1,3])),reason('invalid'));
  for(const edit of [
    (g:any)=>g.nodes[1].children=[0],
    (g:any)=>g.accessors[0].byteOffset=36,
    (g:any)=>g.bufferViews[0].byteStride=18,
    (g:any)=>g.nodes[1].scale=[1,0,0],
    (g:any)=>g.bufferViews[0].byteLength=79,
  ])assert.throws(()=>readGlbModel(encode(edit)),reason('invalid'));
  for(const edit of [
    (g:any)=>g.buffers[0].uri='https://example.invalid/model.bin',
    (g:any)=>g.images=[{uri:'data:image/png;fake'}],
    (g:any)=>g.extensionsRequired=['KHR_draco_mesh_compression'],
    (g:any)=>g.animations=[{}],
    (g:any)=>g.nodes[1].skin=0,
    (g:any)=>g.materials[0].alphaMode='BLEND',
    (g:any)=>g.accessors[0].sparse={},
    (g:any)=>g.meshes[0].primitives[0].attributes.COLOR_0=1,
  ])assert.throws(()=>readGlbModel(encode(edit)),reason('unsupported'));
  const broken=encode();
  new DataView(broken).setUint32(8,broken.byteLength-1,true);
  assert.throws(()=>readGlbModel(broken),reason('invalid'));
  assert.throws(()=>readGlbModel(new ArrayBuffer(GLB_MAX_BYTES+1)),reason('limit'));
});

test('camera pose is a pure function of shot time and clamps invalid inspector input',()=>{
  const initial=glbCamera(0),middle=glbCamera(3),end=glbCamera(6);
  assert.notDeepEqual(initial,middle);assert.notDeepEqual(middle,end);
  assert.deepEqual(middle,glbCamera(3));
  assert.deepEqual(end,glbCamera(7));
  assert.deepEqual(glbCamera(3,NaN),middle);
  assert.deepEqual(glbCamera(3,99),glbCamera(3,2));
});
