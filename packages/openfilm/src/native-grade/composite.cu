// Same 56-float layer ABI as metalParams / COMPOSITE_WGSL. Parameters
// are passed by value, never copied to a global table between launches.
struct Surface {
    const unsigned char *data;
    const unsigned *cube;
    int pitch, width, height, kind, turn;
    float p[56];
};
struct Stack { Surface layers[3]; };

__device__ float mixChannel(float a, float b, float t) { return a + t*(b-a); }

template<int step>
__device__ float samplePlane(const unsigned char *data, int pitch, int w, int h, float u, float v) {
    float x = fminf(fmaxf(u*w-.5f, 0.f), w-1.f);
    float y = fminf(fmaxf(v*h-.5f, 0.f), h-1.f);
    int i = (int)x, j = (int)y;
    const unsigned char *a = data + j*pitch;
    const unsigned char *b = a + (j < h-1 ? pitch : 0);
    int k = min(i+1, w-1);
    return mixChannel(mixChannel(a[i*step], a[k*step], x-i),
                      mixChannel(b[i*step], b[k*step], x-i), y-j);
}

__device__ Pixel clipped(float r, float g, float b) {
    return {__saturatef(r), __saturatef(g), __saturatef(b)};
}

__device__ float hlgScene(float e) {
    return e <= .5f ? e*e/3.f : (__expf((e-.55991073f)/.17883277f)+.28466892f)/12.f;
}
__device__ float hlgSignal(float scene) {
    return scene <= 1.f/12.f ? sqrtf(3.f*scene) : .17883277f*__logf(12.f*scene-.28466892f)+.55991073f;
}
__device__ float srgbScene(float c) {
    return c <= .04045f ? c/12.92f : __powf((c+.055f)/1.055f,2.4f);
}

// SDR graphics use reference white at 75% HLG. Convert linear sRGB
// primaries to BT.2020 before applying the HLG transfer function.
__device__ Pixel graphic(Pixel c) {
    const float w = hlgScene(.75f);
    float r = srgbScene(c.r)*w, g = srgbScene(c.g)*w, b = srgbScene(c.b)*w;
    return {hlgSignal(.627404f*r+.329283f*g+.043313f*b),
            hlgSignal(.069097f*r+.919540f*g+.011363f*b),
            hlgSignal(.016392f*r+.088013f*g+.895595f*b)};
}
__device__ float blendScene(float a, float b, float t) {
    return hlgSignal(mixChannel(hlgScene(a),hlgScene(b),t));
}
template<class T>
__device__ float imageChannel(const Surface &s, float u, float v, int k, float norm) {
    float x = fminf(fmaxf(u*s.width-.5f,0.f),s.width-1.f);
    float y = fminf(fmaxf(v*s.height-.5f,0.f),s.height-1.f);
    int i = (int)x, j = (int)y;
    const T *a = (const T *)(s.data+j*s.pitch);
    const T *b = (const T *)(s.data+min(j+1,s.height-1)*s.pitch);
    int left = i*4+k, right = min(i+1,s.width-1)*4+k;
    return mixChannel(mixChannel(a[left],a[right],x-i),mixChannel(b[left],b[right],x-i),y-j)*norm;
}
__device__ Pixel media(const Surface &s, float u, float v, float &alpha) {
    if (s.kind >= 2) {
        float c[4];
        #pragma unroll
        for (int i=0; i<4; ++i) c[i] = s.kind == 3
            ? imageChannel<unsigned short>(s,u,v,i,1.f/65535.f)
            : imageChannel<unsigned char>(s,u,v,i,1.f/255.f);
        alpha *= c[3];
        return {c[0],c[1],c[2]};
    }
    const unsigned char *uv = s.data + s.height*s.pitch;
    if (s.kind == 1) {
        float x = (s.turn==90 ? v : s.turn==180 ? 1.f-u : s.turn==270 ? 1.f-v : u)*s.width-.5f;
        float y = (s.turn==90 ? 1.f-u : s.turn==180 ? 1.f-v : s.turn==270 ? u : v)*s.height-.5f;
        float l = (bilinear(s.data,s.pitch,x,y,s.width,s.height,1,0,10)-16.f)/219.f;
        x = x*.5f-.25f; y = y*.5f-.25f;
        float cb = (bilinear(uv,s.pitch,x,y,s.width/2,s.height/2,2,0,10)-128.f)/224.f;
        float cr = (bilinear(uv,s.pitch,x,y,s.width/2,s.height/2,2,1,10)-128.f)/224.f;
        float r = l+1.4746f*cr, b = l+1.8814f*cb;
        return clipped(r,(l-.2627f*r-.0593f*b)/.678f,b);
    }
    float y = (samplePlane<1>(s.data,s.pitch,s.width,s.height,u,v)-16.f)/219.f;
    float cb = (samplePlane<2>(uv,s.pitch,s.width/2,s.height/2,u,v)-128.f)/224.f;
    float cr = (samplePlane<2>(uv+1,s.pitch,s.width/2,s.height/2,u,v)-128.f)/224.f;
    return clipped(y+1.5748f*cr, y-.187324f*cb-.468124f*cr, y+1.8556f*cb);
}

__device__ Pixel effect(Pixel c, const float *f) {
    float a = f[1], r = c.r, g = c.g, b = c.b;
    if (f[0] == 1) return clipped((r-.5f)*a+.5f,(g-.5f)*a+.5f,(b-.5f)*a+.5f);
    if (f[0] == 2) return clipped(r*a,g*a,b*a);
    float l = .213f*r + .715f*g + .072f*b;
    if (f[0] == 3) return clipped(mixChannel(l,r,a),mixChannel(l,g,a),mixChannel(l,b,a));
    if (f[0] == 4) return clipped(mixChannel(r,.393f*r+.769f*g+.189f*b,a),
                                  mixChannel(g,.349f*r+.686f*g+.168f*b,a),
                                  mixChannel(b,.272f*r+.534f*g+.131f*b,a));
    return clipped(mixChannel(l,r,f[2])+f[3]*(-.213f*r-.715f*g+.928f*b),
                   mixChannel(l,g,f[2])+f[3]*( .143f*r+.140f*g-.283f*b),
                   mixChannel(l,b,f[2])+f[3]*(-.787f*r+.715f*g+.072f*b));
}

__device__ float edgeDistance(float x, float y, const float *a, const float *b) {
    float dx = b[0]-a[0], dy = b[1]-a[1];
    return ((y-a[1])*dx - (x-a[0])*dy) * rsqrtf(dx*dx+dy*dy);
}

__device__ Pixel drawLayer(Pixel base, float px, float py, const Surface &s, int hlg) {
    const float *p = s.p;
    float scale = p[8], alpha = p[9];
    float x = (px-roundf(p[0]+p[2]*(.5f-.5f*scale)))/scale;
    float y = (py-roundf(p[1]+p[3]*(.5f-.5f*scale)))/scale;
    if (x < 0 || y < 0 || x >= p[2] || y >= p[3]) return base;
    if (p[30] == 1) {
        if (x < p[12] || y < p[13] || x >= p[14] || y >= p[15]) return base;
    } else if (p[30] == 2) {
        float dx = x-p[12], dy = y-p[13];
        alpha *= __saturatef((p[14]-sqrtf(dx*dx+dy*dy))*scale+.5f);
    } else if (p[30] == 3) {
        float d = fminf(fminf(edgeDistance(x,y,p+16,p+18), edgeDistance(x,y,p+18,p+20)),
                        fminf(edgeDistance(x,y,p+20,p+22), edgeDistance(x,y,p+22,p+16)));
        alpha *= __saturatef(d*scale+.5f);
    }
    if (p[26] > 0) {
        float dx = (x-p[24])/p[26], dy = (y-p[25])/p[27];
        alpha *= __saturatef((p[29]-sqrtf(dx*dx+dy*dy))/(p[29]-p[28]));
    }
    if (alpha <= 0.f) return base;
    float u, v;
    if (p[6] < 0) {
        u = (px-p[4])/-p[6]; v = (py-p[5])/-p[7];
        if (u < 0 || v < 0 || u >= 1 || v >= 1) return base;
    } else {
        u = p[4] + x/p[2]*p[6]; v = p[5] + y/p[3]*p[7];
    }
    Pixel c = media(s,u,v,alpha);
    // Display delivery alone uses the calibrated browser transform. For
    // Main 10 keep camera layers in BT.2020 HLG until final quantization.
    if (s.cube) c = tetrahedral(c,(const float *)(s.cube+1),*s.cube);
    #pragma unroll 1
    for (int i=32; i<56 && p[i]; i+=4) c = effect(c,p+i);
    if (hlg && s.kind == 2) c = graphic(c);
    if (p[10]) {
        c.r += base.r*(1.f-c.r);
        c.g += base.g*(1.f-c.g);
        c.b += base.b*(1.f-c.b);
    }
    if (hlg && alpha < 1.f)
        return {blendScene(base.r,c.r,alpha),blendScene(base.g,c.g,alpha),blendScene(base.b,c.b,alpha)};
    return {mixChannel(base.r,c.r,alpha), mixChannel(base.g,c.g,alpha), mixChannel(base.b,c.b,alpha)};
}

extern "C" __global__ void compositeFrame(Stack stack, int count, unsigned char *dst,
                                          int pitch, int width, int height, const uchar4 *ink, int hlg) {
    int x = (blockIdx.x*blockDim.x + threadIdx.x)*2;
    int y = (blockIdx.y*blockDim.y + threadIdx.y)*2;
    if (x >= width || y >= height) return;
    float cb = 0, cr = 0;
    #pragma unroll 1
    for (int i=0; i<4; ++i) {
        int px = x+(i&1), py = y+(i>>1);
        Pixel c = {};
        #pragma unroll 1
        for (int k=0; k<count; ++k) c = drawLayer(c,px+.5f,py+.5f,stack.layers[k],hlg);
        if (ink) {
            uchar4 fg = ink[py*width+px];
            float a = fg.w/255.f;
            if (hlg && fg.w) {
                Pixel g = graphic({fg.x/255.f,fg.y/255.f,fg.z/255.f});
                c = {blendScene(c.r,g.r,a),blendScene(c.g,g.g,a),blendScene(c.b,g.b,a)};
            } else if (!hlg) c = {mixChannel(c.r,fg.x/255.f,a), mixChannel(c.g,fg.y/255.f,a), mixChannel(c.b,fg.z/255.f,a)};
        }
        float l = hlg ? .2627f*c.r+.678f*c.g+.0593f*c.b : .2126f*c.r+.7152f*c.g+.0722f*c.b;
        if (hlg) ((unsigned short *)(dst+py*pitch))[px] = (unsigned short)((int)(64.5f+876.f*l)<<6);
        else dst[py*pitch+px] = (unsigned char)(16.5f+219.f*l);
        cb += c.b-l; cr += c.r-l;
    }
    unsigned char *uv = dst+(height+y/2)*pitch;
    if (hlg) {
        unsigned short *p = (unsigned short *)uv+x;
        p[0] = (unsigned short)((int)(512.5f+cb*(112.f/.9407f))<<6);
        p[1] = (unsigned short)((int)(512.5f+cr*(112.f/.7373f))<<6);
        return;
    }
    uv += x;
    uv[0] = (unsigned char)(128.5f+cb*(28.f/.9278f));
    uv[1] = (unsigned char)(128.5f+cr*(28.f/.7874f));
}
