// Compiled ahead of time with NVRTC. No toolkit or runtime compiler is
// needed on the export machine. Each invocation owns one NV12 chroma cell.
struct Pixel { float r, g, b; };

__device__ float code16(float x) {
    return __float2int_rn(__saturatef(x) * 65535.f) * (1.f / 65535.f);
}

// The file begins with a count, then edge and interleaved RGBA floats per
// cube. Tables need not start on a vector boundary. Red changes fastest.
__device__ Pixel node(const float* table, int i) {
    return {table[4*i], table[4*i+1], table[4*i+2]};
}
__device__ void order(float &a, int &da, float &b, int &db) {
    if (a < b) {
        float f = a; a = b; b = f;
        int i = da; da = db; db = i;
    }
}
__device__ float channel(float a, float b, float c, float d, float x, float y, float z) {
    return code16(a + x*(b-a) + y*(c-b) + z*(d-c));
}
__device__ Pixel tetrahedral(Pixel rgb, const float *lut, int n) {
    float x = rgb.r * (n-1), y = rgb.g * (n-1), z = rgb.b * (n-1);
    int i = min((int)x,n-2), j = min((int)y,n-2), k = min((int)z,n-2);
    x -= i; y -= j; z -= k;
    int base = i + n * (j + n*k);
    int dx = 1, dy = n, dz = n*n;
    order(x,dx,y,dy); order(y,dy,z,dz); order(x,dx,y,dy);
    Pixel a = node(lut,base), b = node(lut,base+dx);
    Pixel c = node(lut,base+dx+dy), d = node(lut,base+1+n+n*n);
    return {channel(a.r,b.r,c.r,d.r,x,y,z), channel(a.g,b.g,c.g,d.g,x,y,z),
            channel(a.b,b.b,c.b,d.b,x,y,z)};
}

__device__ float sampleCode(const unsigned char* row, int i, int depth) {
    // P010 stores its samples in the high 10 bits. 64 * 4 maps them into
    // the same nominal [16,235]/[16,240] ranges as eight-bit video.
    return depth == 10 ? ((const unsigned short*)row)[i] * (1.f/256.f) : (float)row[i];
}
__device__ float bilinear(const unsigned char* plane, int pitch, float x, float y,
                           int w, int h, int stride, int lane, int depth) {
    x = fminf(fmaxf(x,0.f),(float)(w-1));
    y = fminf(fmaxf(y,0.f),(float)(h-1));
    int i = (int)x, j = (int)y;
    const unsigned char *a = plane + pitch*j, *b = plane + pitch*min(j+1,h-1);
    int p = i*stride+lane, q = min(i+1,w-1)*stride+lane;
    float u = sampleCode(a,p,depth), v = sampleCode(b,p,depth);
    u += (sampleCode(a,q,depth)-u)*(x-i);
    v += (sampleCode(b,q,depth)-v)*(x-i);
    return u + (v-u)*(y-j);
}
__device__ Pixel graded(const unsigned char* src, const unsigned char* uv,
                        int pitch, int w, int h, int x, int y, int ow, int oh,
                        int turn, int matrix, int depth, const unsigned* tables) {
    float u = (x+.5f)/ow, v = (y+.5f)/oh;
    float sx = (turn==90 ? v : turn==180 ? 1.f-u : turn==270 ? 1.f-v : u)*w-.5f;
    float sy = (turn==90 ? 1.f-u : turn==180 ? 1.f-v : turn==270 ? u : v)*h-.5f;
    float l = (bilinear(src,pitch,sx,sy,w,h,1,0,depth) - 16.f) / 219.f;
    sx = sx*.5f-.25f;
    sy = sy*.5f-.25f;
    float cb = (bilinear(uv,pitch,sx,sy,w/2,h/2,2,0,depth) - 128.f) / 224.f;
    float cr = (bilinear(uv,pitch,sx,sy,w/2,h/2,2,1,depth) - 128.f) / 224.f;
    float kr = matrix==2020 ? .2627f : .2126f;
    float kb = matrix==2020 ? .0593f : .0722f;
    float r = l + 2.f*(1.f-kr)*cr;
    float b = l + 2.f*(1.f-kb)*cb;
    float g = (l-kr*r-kb*b)/(1.f-kr-kb);
    Pixel c = {code16(r),code16(g),code16(b)};
    unsigned count = *tables++;
    for (unsigned t=0; t<count; ++t) {
        int edge = *tables++;
        c = tetrahedral(c,(const float*)tables,edge);
        tables += 4*edge*edge*edge;
    }
    return c;
}

extern "C" __global__ void gradeFrame(
    const unsigned char* src, unsigned char* dst, const unsigned int* tables,
    int width, int height, int pitch, int surfaceHeight, int outWidth,
    int outHeight, int outPitch, int turn, int matrix, int depth, const unsigned char* overlay) {
    int x = 2*(blockIdx.x*blockDim.x+threadIdx.x);
    int y = 2*(blockIdx.y*blockDim.y+threadIdx.y);
    if (x >= outWidth || y >= outHeight) return;
    const unsigned char *uv = src + pitch*surfaceHeight;
    float cb = 0.f, cr = 0.f;
    #pragma unroll
    for (int i=0; i<4; i++) {
        int px = x+(i&1), py = y+(i>>1);
        Pixel c;
        const bool quarter = turn == 90 || turn == 270;
        int w = quarter ? height : width, h = quarter ? width : height;
        const bool thirds = outWidth*3 == w*2 && outHeight*3 == h*2;
        const bool triple = outWidth*3 == w && outHeight*3 == h;
        const bool fourth = outWidth*4 == w && outHeight*4 == h;
        if (thirds || triple || fourth || (outWidth*2 == w && outHeight*2 == h)) {
            // Apply nonlinear curves before area reduction. At a 3:2 fit
            // the shared middle sample covers 1/3 of each output pixel.
            c = {0.f,0.f,0.f};
            int taps = triple ? 3 : (fourth ? 4 : 2);
            int left = thirds ? (3*px)/2 : taps*px;
            int top = thirds ? (3*py)/2 : taps*py;
            #pragma unroll 1
            for (int k=0; k<taps*taps; ++k) {
                int dx = triple ? k%3 : (fourth ? k&3 : k&1);
                int dy = triple ? k/3 : (fourth ? k>>2 : k>>1);
                float a = thirds ? ((px&1)==dx ? 2 : 1)*((py&1)==dy ? 2 : 1)/9.f
                                 : (triple ? 1.f/9.f : (fourth ? .0625f : .25f));
                Pixel t = graded(src,uv,pitch,width,height,left+dx,top+dy,w,h,turn,matrix,depth,tables);
                c.r += a*t.r; c.g += a*t.g; c.b += a*t.b;
            }
        } else {
            c = graded(src,uv,pitch,width,height,px,py,outWidth,outHeight,turn,matrix,depth,tables);
        }
        // A static title is uploaded once, in display order. Blend straight
        // alpha on the exact output raster before the single chroma reduction.
        if (overlay) {
            const uchar4 fg = ((const uchar4*)overlay)[py*outWidth+px];
            float a = fg.w*(1.f/255.f);
            c.r += (fg.x*(1.f/255.f)-c.r)*a;
            c.g += (fg.y*(1.f/255.f)-c.g)*a;
            c.b += (fg.z*(1.f/255.f)-c.b)*a;
        }
        float l = .2126f*c.r + .7152f*c.g + .0722f*c.b;
        dst[py*outPitch+px] = (unsigned char)__float2int_rn(16.f + 219.f*l);
        cb += c.b-l; cr += c.r-l;
    }
    unsigned char *out = dst + (outHeight+y/2)*outPitch+x;
    out[0] = (unsigned char)__float2int_rn(128.f + cb*(28.f/(1.f-.0722f)));
    out[1] = (unsigned char)__float2int_rn(128.f + cr*(28.f/(1.f-.2126f)));
}
