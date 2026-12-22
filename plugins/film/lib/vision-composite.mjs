import { BEAUTY_KEYS } from './vision-config.mjs';
const empty = { w: 1, h: 1, data: new Uint8Array(1) };
const zeroGlasses = new Float32Array(4), zeroAnchors = new Float32Array(96);
const controls = [...BEAUTY_KEYS, 'cutout', 'mode', 'edge', 'shrink', 'despill', 'keyTolerance', 'keySoftness', 'texture', 'protectGlasses'];
const pigments = [['keyColor', 'keyColor', '#00ff00'], ['lipColor', 'lipPigment', '#000000'], ['blushColor', 'blushPigment', '#000000'], ['shadowColor', 'shadowPigment', '#000000']];
const vertex = `attribute vec2 point; varying vec2 uv; void main(){ gl_Position=vec4(point,0.,1.); uv=vec2((point.x+1.)*.5,(1.-point.y)*.5); }`;
const fragment = `precision highp float;
varying vec2 uv;
uniform sampler2D source,person,skin,features,makeup;
uniform vec2 pixel,maskPixel;
uniform vec4 anchors[24];
uniform vec4 glasses;
uniform float texture,protectGlasses;
uniform float faceCount,cutout,mode,edge,shrink,despill,keyTolerance,keySoftness;
uniform vec3 keyColor,lipPigment,blushPigment,shadowPigment;
uniform float ${BEAUTY_KEYS.join(',')};
float luminance(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
float redness(vec3 c){return c.r-.5*(c.g+c.b);}
float region(vec2 p,vec2 c,vec2 r){return pow(max(0.,1.-dot((p-c)/max(r,vec2(.00001)),(p-c)/max(r,vec2(.00001)))),2.);}
vec2 bulge(vec2 p,vec2 c,vec2 r,float amount){return p-(p-c)*region(p,c,r)*amount;}
vec2 localPoint(vec2 p,vec2 center,vec2 axis,vec2 vertical,vec2 aspect){
  vec2 d=p*aspect-center;return vec2(dot(d,axis),dot(d,vertical));
}
// Sample outwards at each measured contour. A compact falloff lets the edge move without
// squeezing everything between the two landmarks, or stretching distant scenery.
float contour(vec2 q,vec2 a,vec2 b,vec2 radius){
  return sign(a.x-b.x)*(region(q,a,radius)-region(q,b,radius));
}
vec2 warp(vec2 p,out float faceScale){
  faceScale=0.;float nearest=2.;
  vec2 aspect=vec2(pixel.y/pixel.x,1.);
  for(int i=0;i<4;i++){
    if(float(i)>=faceCount)break;
    vec4 box=anchors[i*6],eyesAt=anchors[i*6+1],noseAt=anchors[i*6+2],ends=anchors[i*6+5];
    vec2 center=box.xy*aspect,size=box.zw*aspect;
    vec2 axis=normalize((eyesAt.zw-eyesAt.xy)*aspect+vec2(.000001,0.));
    if(axis.x<0.)axis=-axis;
    vec2 vertical=vec2(-axis.y,axis.x);
    vec2 q=localPoint(p,center,axis,vertical,aspect);
    vec2 le=localPoint(eyesAt.xy,center,axis,vertical,aspect),re=localPoint(eyesAt.zw,center,axis,vertical,aspect);
    vec2 np=localPoint(noseAt.xy,center,axis,vertical,aspect),chinAt=localPoint(ends.xy,center,axis,vertical,aspect);
    if(min(size.x,size.y)<=.0001)continue;
    vec2 offset=q/size;
    if(max(abs(offset.x),abs(offset.y))>.85)continue;
    float distance2=dot(offset,offset);
    if(distance2<nearest){faceScale=size.x;nearest=distance2;}
    // Suppress frontal reshape on strongly turned faces; protect spectacles from eye/nose warps.
    float pose=clamp(1.-abs(np.x-(le.x+re.x)*.5)/max(.0001,abs(re.x-le.x))*.85,.25,1.);
    float eyeGuard=1.-protectGlasses*glasses[i]*.85;
    if(slim>0.||jaw>0.){
      vec4 cheeks=anchors[i*6+4],corners=anchors[i*6+3];
      vec2 ca=localPoint(cheeks.xy,center,axis,vertical,aspect),cb=localPoint(cheeks.zw,center,axis,vertical,aspect);
      vec2 ja=localPoint(corners.xy,center,axis,vertical,aspect),jb=localPoint(corners.zw,center,axis,vertical,aspect);
      vec2 mouth=localPoint(noseAt.zw,center,axis,vertical,aspect);
      float side=contour(q,ca,cb,size*vec2(.28,.34));
      float lower=contour(q,ja,jb,size*vec2(.25,.29));
      // Protect the eyes and lips even where the visible contour comes close on a turned face.
      vec2 d=(q-mouth)/(size*vec2(.32,.18));
      float guard=smoothstep(.42,1.,dot(d,d));
      vec2 dl=(q-le)/(size*vec2(.21,.14)),dr=(q-re)/(size*vec2(.21,.14));
      guard*=smoothstep(.33,1.,min(dot(dl,dl),dot(dr,dr)));
      q.x+=size.x*pose*guard*(slim*.046*side+jaw*.042*lower);
    }
    q.y-=chin*size.y*.045*region(q,chinAt,size*vec2(.42,.24));
    q=bulge(q,le,size*vec2(.20,.14),eyes*.24*eyeGuard);
    q=bulge(q,re,size*vec2(.20,.14),eyes*.24*eyeGuard);
    q.x+=(q.x-np.x)*nose*.22*region(q,np,size*vec2(.20,.22))*eyeGuard*pose;
    p=(center+axis*q.x+vertical*q.y)/aspect;
  }
  return clamp(p,vec2(0.),vec2(1.));
}
vec3 chroma(vec3 c){return vec3(luminance(c),c.b-luminance(c),c.r-luminance(c));}
float rawAlpha(vec2 p,vec3 rgb){
  if(mode>2.5&&mode<3.5){vec3 a=chroma(rgb),b=chroma(keyColor);float d=length(a.yz-b.yz);return smoothstep(keyTolerance*.9,keyTolerance*.9+.005+keySoftness*.45,d);}
  float a=texture2D(person,p).r;
  return a;
}
vec3 retouch(vec2 p,vec4 original,float faceScale){
  // Cutout-only frames do not sample face textures. Even when a face is
  // present, only pixels inside the soft skin mask use the 25-tap blur.
  if(faceCount<=0.)return original.rgb;
  float face=texture2D(skin,p).r;
  vec3 sum=vec3(0.);float weight=0.;vec2 stepSize=pixel*(2.+smooth*5.);
  if(face>0.&&(smooth>0.||detail>0.)){
  for(int x=-2;x<=2;x++)for(int y=-2;y<=2;y++){
    vec3 c=texture2D(source,p+vec2(float(x),float(y))*stepSize).rgb;
    vec3 diff=c-original.rgb;float w=exp(-dot(diff,diff)*48.-float(x*x+y*y)*.28);
    sum+=c*w;weight+=w;
  }
  }else{sum=original.rgb;weight=1.;}
  vec3 blurred=sum/max(weight,.00001);
  // Reject highly saturated cosmetics and very dark hair inside the face oval.
  float spread=max(original.r,max(original.g,original.b))-min(original.r,min(original.g,original.b));
  float lightness=luminance(original.rgb);
  float skinWeight=face*smoothstep(.06,.20,lightness)*(1.-smoothstep(.5,.85,spread));
  vec4 feat=texture2D(features,p),paint=texture2D(makeup,p);
  // Frequency separation: smooth broad unevenness while retaining fine pores and protected feature edges.
  vec3 micro=vec3(0.);
  if(skinWeight>0.&&(smooth>0.||even>0.)){
    vec3 fine=(texture2D(source,p+vec2(pixel.x,0.)).rgb+texture2D(source,p-vec2(pixel.x,0.)).rgb+
      texture2D(source,p+vec2(0.,pixel.y)).rgb+texture2D(source,p-vec2(0.,pixel.y)).rgb)*.25;
    micro=original.rgb-fine;
  }
  vec3 retouched=mix(original.rgb,blurred,smooth*.8)+micro*texture*smooth*.65;
  retouched+=detail*(original.rgb-blurred)*.7;
  // Two rings measured in face widths. Share the samples between spot repair and tone
  // correction, ignoring masked features and large lighting discontinuities.
  if(skinWeight>0.&&(blemish>0.||even>0.)){
    float radius=max(2.*pixel.y,faceScale>0.?faceScale*.024:.019);
    vec2 ring=vec2(pixel.x/pixel.y,1.)*radius;
    vec3 around=vec3(0.);float cover=0.;vec2 votes=vec2(0.);
    for(int i=0;i<16;i++){
      float a=float(i)*.785398+(i<8?0.:.392699);
      vec2 q=p+vec2(cos(a),sin(a))*ring*(i<8?1.:2.75);
      vec3 c=texture2D(source,q).rgb;
      float dl=luminance(c)-lightness;
      float w=texture2D(skin,q).r*(1.-smoothstep(.24,.46,abs(dl)));
      around+=c*w;cover+=w;
      if(blemish>0.)votes+=w*smoothstep(vec2(.01,.02),vec2(.05,.075),vec2(redness(original.rgb)-redness(c),dl));
    }
    if(cover>6.){
      around/=cover;
      float support=smoothstep(6.,12.,cover);
      // A spot stands out on most sides. A broad blush or shadow edge does not.
      vec2 spot=smoothstep(vec2(.45),vec2(.82),votes/cover);
      vec3 delta=around-retouched;
      float dy=luminance(delta);
      retouched+=blemish*support*((delta-dy)*max(spot.x,.65*spot.y)+min(.22,max(0.,dy))*.85*spot.y);
      // Even nearby skin tones without imposing a fixed tint or flattening pore detail.
      delta=around-retouched+micro*(1.-blemish*support*max(spot.x,spot.y));
      dy=luminance(delta);
      float sameTone=1.-smoothstep(.09,.22,abs(luminance(around)-lightness));
      retouched+=even*support*sameTone*(.8*clamp(delta-dy,-.12,.12)+.45*clamp(dy,-.07,.07));
    }
  }
  vec3 color=mix(original.rgb,retouched,skinWeight);
  color=mix(color,1.-(1.-color)*(1.-light*.23),skinWeight);
  // Reduce highlight intensity without inventing detail in clipped source pixels.
  float highlightGate=smoothstep(.68,.98,luminance(color));
  color*=1.-skinWeight*highlights*highlightGate*.22;
  color+=skinWeight*(warm*vec3(.055,.009,-.025)+rosy*vec3(.035,-.006,.009));
  color+=feat.a*darkCircles*(1.-color)*.13*skinWeight;
  float whiteGate=smoothstep(.28,.65,lightness)*(1.-smoothstep(.14,.35,spread));
  color=mix(color,vec3(luminance(color)),feat.b*teeth*whiteGate*.65);
  color+=feat.b*teeth*whiteGate*(1.-color)*.32;
  // Lift the iris proportionally to preserve its hue. Only the brighter, neutral
  // parts of the eye approach white. Keep dark pupils and lashes untouched.
  float eyeGate=smoothstep(.10,.85,feat.g)*smoothstep(.12,.34,lightness);
  float sclera=smoothstep(.28,.55,lightness)*(1.-smoothstep(.10,.28,spread));
  vec3 irisLift=color*(1.-max(color.r,max(color.g,color.b)))*.55;
  color+=eyeBright*eyeGate*mix(irisLift,(1.-color)*.42,sclera);
  // Luminance-preserving pigments retain skin texture and lighting.
  vec3 lipColor=lipPigment*(luminance(color)/max(.05,luminance(lipPigment)));
  color=mix(color,lipColor,feat.r*lip*.48);
  vec3 blushColor=blushPigment*(luminance(color)/max(.05,luminance(blushPigment)));
  color=mix(color,blushColor,paint.r*blush*.24*skinWeight);
  color=mix(color,color*mix(vec3(1.),shadowPigment,.55),paint.g*shadow*.38*(1.-feat.g));
  return color;
}
void main(){
  float faceScale;vec2 p=warp(uv,faceScale);vec4 original=texture2D(source,p);
  vec3 color=retouch(p,original,faceScale);
  float alpha=original.a;
  if(cutout>.5){
    float a=rawAlpha(p,original.rgb),sumA=a,total=1.,lo=a,hi=a;
    vec3 back=vec3(0.);float backWeight=0.;
    for(int x=-1;x<=1;x++)for(int y=-1;y<=1;y++){
      vec2 offset=vec2(float(x),float(y));
      vec2 q=p+offset*maskPixel*(.25+edge*1.75);
      vec3 c=texture2D(source,q).rgb;vec3 d=c-original.rgb;float b=rawAlpha(q,c);
      float w=exp(-dot(d,d)*55.-float(x*x+y*y)*.35);
      sumA+=b*w;total+=w;lo=min(lo,b);hi=max(hi,b);
      if(despill>0.){
        vec2 outside=p+offset*max(maskPixel*3.,pixel*6.);
        vec3 bg=texture2D(source,outside).rgb;
        float ba=rawAlpha(outside,bg),bw=pow(1.-ba,6.);
        back+=bg*bw;backWeight+=bw;
      }
    }
    a=mix(a,sumA/total,edge);
    a=mix(a,shrink>0.?lo:hi,abs(shrink));
    if(mode<.5)a=smoothstep(.25,.75,a);
    if(backWeight>.1&&a>.015&&a<.985){
      vec3 foreground=clamp((color-(1.-a)*back/backWeight)/max(a,.15),0.,1.);
      color=mix(color,foreground,despill*(1.-smoothstep(.7,1.,a)));
    }
    if(mode>2.5&&mode<3.5){float green=max(0.,color.g-max(color.r,color.b));float keyGreen=max(0.,keyColor.g-max(keyColor.r,keyColor.b));color.g-=green*despill*step(.1,keyGreen);}
    alpha*=a;
  }
  gl_FragColor=vec4(clamp(color,0.,1.),alpha);
}`;
export class VisionComposite {
  constructor() {
    this.canvas = new OffscreenCanvas(1, 1);
    const gl = (this.gl = this.canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      /* on the stronger graphics chip where a computer has two */
      powerPreference: 'high-performance',
    }));
    if (!gl) throw new Error('WebGL is required for video effects. Enable graphics acceleration and retry.');
    const shader = (kind, source) => {
      const s = gl.createShader(kind);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = (this.program = gl.createProgram()),
      vs = shader(gl.VERTEX_SHADER, vertex),
      fs = shader(gl.FRAGMENT_SHADER, fragment);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const point = gl.getAttribLocation(program, 'point');
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
    this.sideLimit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const uniforms = [...controls, ...pigments.map(([, key]) => key), 'glasses', 'anchors[0]', 'pixel', 'maskPixel', 'faceCount'];
    this.locations = Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(program, name)]));
    this.values = {};
    this.uploadedMasks = [];
    this.textures = ['source', 'person', 'skin', 'features', 'makeup'].map((name, i) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
      gl.uniform1i(gl.getUniformLocation(program, name), i);
      return t;
    });
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }
  render(frame, analysis, settings, maxSide = Infinity, texture) {
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error('The graphics context was lost. Disable video effects and retry.');
    // A key-color or edge-slider edit can reuse the bound source, but
    // another layer (or a new context) may have replaced it meanwhile.
    if (!frame && (!texture || this.source?.texture !== texture)) return null;
    const { width, height } = frame ?? this.source;
    const scale = Math.min(1, maxSide / Math.max(width, height)),
      w = Math.max(1, Math.round(width * scale)),
      h = Math.max(1, Math.round(height * scale));
    if (w > this.sideLimit || h > this.sideLimit)
      throw new Error('This video exceeds the graphics device texture limit.');
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.program);
    if (frame && (!texture || this.source?.texture !== texture)) {
      const reuse = this.source?.width === width && this.source.height === height;
      this.source = null;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
      if (reuse) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
      this.source = { width, height, texture };
    }
    [analysis.person, analysis.skin, analysis.features, analysis.makeup].forEach((mask, i) => {
      mask ??= empty;
      const previous = this.uploadedMasks[i];
      if (previous?.mask === mask) return;
      gl.activeTexture(gl.TEXTURE1 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[i + 1]);
      const format = mask.rgba ? gl.RGBA : gl.LUMINANCE;
      if (previous?.w === mask.w && previous?.h === mask.h && previous?.format === format)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, mask.w, mask.h, format, gl.UNSIGNED_BYTE, mask.data);
      else gl.texImage2D(gl.TEXTURE_2D, 0, format, mask.w, mask.h, 0, format, gl.UNSIGNED_BYTE, mask.data);
      this.uploadedMasks[i] = { mask, w: mask.w, h: mask.h, format };
    });
    const { locations, values } = this;
    for (const key of controls) {
      const value = Number(settings[key] ?? 0);
      if (values[key] === value) continue;
      gl.uniform1f(locations[key], value);
      values[key] = value;
    }
    const count = analysis.faceCount ?? 0;
    gl.uniform1f(locations.faceCount, count);
    if (count) {
      gl.uniform4fv(locations.glasses, analysis.glasses ?? zeroGlasses);
      gl.uniform4fv(locations['anchors[0]'], analysis.anchors ?? zeroAnchors);
    }
    gl.uniform2f(locations.pixel, 1 / width, 1 / height);
    gl.uniform2f(locations.maskPixel, 1 / (analysis.person?.w ?? width), 1 / (analysis.person?.h ?? height));
    for (const [key, uniform, fallback] of pigments) {
      const c = settings[key] ?? fallback;
      if (values[key] === c) continue;
      values[key] = c;
      gl.uniform3f(
        locations[uniform],
        parseInt(c.slice(1, 3), 16) / 255,
        parseInt(c.slice(3, 5), 16) / 255,
        parseInt(c.slice(5, 7), 16) / 255,
      );
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    return this.canvas.transferToImageBitmap();
  }
}
