// A 16xfloat4 record per layer in bottom-to-top order, followed by the
// active count. Only uniforms cross the host boundary, never shader code.
cbuffer Scene : register(b0) {
    float4 layers[96];
    float4 control;
}
Texture2DArray<float> luma[6] : register(t0);
Texture2DArray<float2> chroma[6] : register(t6);
RWTexture2D<float4> outputImage : register(u0);

// Fixed-function bilinear filtering quantizes subpixel weights. Texel loads
// keep floating-point weights and never sample padded decoder rows.
struct Tap {
    int2 a;
    int2 b;
    float2 t;
};
Tap taps(float2 scaled, float2 extent, float2 size) {
    // Preserve fractional weights through rotation and large 4K crops.
    // Subtract the whole-texel part before dividing to obtain the fraction.
    float2 inv = rcp(extent);
    Tap c;
    c.a = int2(clamp(scaled * inv, 0, size - 1));
    c.b = min(c.a + 1, int2(size) - 1);
    precise float2 rem = scaled - float2(c.a)*extent;
    c.t = saturate(rem * inv);
    return c;
}
float3 samplePlanes(Texture2DArray<float> y, Texture2DArray<float2> uv, Tap l, Tap c) {
    float y0 = lerp(y.Load(int4(l.a,0,0)), y.Load(int4(l.b.x,l.a.y,0,0)), l.t.x);
    float y1 = lerp(y.Load(int4(l.a.x,l.b.y,0,0)), y.Load(int4(l.b,0,0)), l.t.x);
    float2 uv0 = lerp(uv.Load(int4(c.a,0,0)), uv.Load(int4(c.b.x,c.a.y,0,0)), c.t.x);
    float2 uv1 = lerp(uv.Load(int4(c.a.x,c.b.y,0,0)), uv.Load(int4(c.b,0,0)), c.t.x);
    return float3(lerp(y0, y1, l.t.y), lerp(uv0, uv1, c.t.y));
}

// Shader model 5.0 needs statically indexed texture bindings.
float3 planes(uint lane, float2 uv, float2 extent, float2 size) {
    Tap l = taps(uv * size - 0.5 * extent, extent, size);
    // HEVC 4:2:0 left siting (type 0): each chroma sample lies on the
    // left luma column, halfway between its two rows. Apply the phase in
    // source coordinates, after undoing rotation.
    Tap c = taps(uv * size * 0.5 - float2(0.25,0.5)*extent, extent, size * 0.5);
    switch (lane) {
        case 0: return samplePlanes(luma[0], chroma[0], l, c);
        case 1: return samplePlanes(luma[1], chroma[1], l, c);
        case 2: return samplePlanes(luma[2], chroma[2], l, c);
        case 3: return samplePlanes(luma[3], chroma[3], l, c);
        case 4: return samplePlanes(luma[4], chroma[4], l, c);
        default: return samplePlanes(luma[5], chroma[5], l, c);
    }
}

// P010 stores each 10-bit code in bits 15..6. Undo video range, then
// BT.2020 non-constant luminance, without a transfer change or tone map.
float3 hlg(float3 s) {
    float3 v = (s * (65535.0 / 64.0) - float3(64,512,512)) / float3(876,896,896);
    return float3(v.x + 1.4746 * v.z,
                  v.x - 0.16455312684 * v.y - 0.57135312684 * v.z,
                  v.x + 1.8814 * v.y);
}

// CSS filters and masks on a standard-range desktop are applied by
// Chromium in display coordinates. Use an invertible, extended float
// working space for that operation only. The shared texture is still HLG.
// Reference: Skia src/codec/SkHdrAgtm.cpp, PopulateUsingRwtmo (default
// HLG metadata: 1000 cd/m^2 peak, 203 cd/m^2 reference white, gamma 1.2).
static const float peak = 1000.0 / 203.0;
static const float3 y2020 = float3(0.2627, 0.6780, 0.0593);

float maxRGB(float3 c) {
    return max(c.r, max(c.g, c.b));
}

// RWTMO's quadratic arc has P0=(1,0.5), P1=(1.65,0.825), P2=(peak,1).
// Solve either axis analytically. Extend past peak at constant gain,
// keeping even superwhite values recoverable on the inverse path.
float cssGain(float x) {
    if (x <= 1) return 0.5;
    if (x >= peak) return 1 / peak;
    float t = 2*(x-1) / (1.3 + sqrt(1.69 + 4*(peak-2.3)*(x-1)));
    return (0.5 + t*(0.65 - 0.15*t)) / x;
}
float undoCssGain(float y) {
    if (y <= 0.5) return 2;
    if (y >= 1) return peak;
    float t = 2*(y-0.5) / (0.65 + sqrt(0.4225 - 0.6*(y-0.5)));
    return (1 + t*(1.3 + (peak-2.3)*t)) / y;
}

float3 cssSpace(float3 code) {
    // Extend the HLG curve and OOTF through black. Positive colours use
    // BT.2100 exactly. Signed excursions must survive the round trip too.
    float3 x = abs(code);
    float3 scene = sign(code) * (x <= 0.5 ? x*x/3 :
        (exp((x - 0.55991073)/0.17883277) + 0.28466892)/12);
    float3 hdr = scene * (peak * pow(dot(abs(scene), y2020), 0.2));
    hdr *= cssGain(maxRGB(hdr));
    float3 rgb = mul(float3x3(
         1.66049100, -0.58764114, -0.07284986,
        -0.12455047,  1.13289990, -0.00834942,
        -0.01815076, -0.10057890,  1.11872966), hdr);
    float3 v = abs(rgb);
    return sign(rgb) * (v <= 0.0031308 ? 12.92*v :
        1.055*pow(v,1/2.4) - 0.055);
}

float3 backToHlg(float3 css) {
    // Protect pow from overflow with hostile stacked screen matrices.
    // Positive excursions may exceed reference white.
    float3 x = min(abs(css),65504.0);
    float3 rgb = sign(css) * (x <= 0.04045 ? x/12.92 :
        pow((x+0.055)/1.055, 2.4));
    // Skia's HLG OOTF multiplies by sign(Y) * abs(Y)^0.2. A filter
    // that pushes total luminance below black would invert the picture.
    // Only in that case floor negative desktop components at black.
    // Leave positive-luminance wide-gamut and superwhite colours intact.
    if (dot(rgb, float3(0.21263898, 0.71517023, 0.07219079)) <= 0)
        rgb = max(rgb,0);
    float3 hdr = mul(float3x3(
        0.62740390, 0.32928304, 0.04331307,
        0.06909729, 0.91954040, 0.01136232,
        0.01639144, 0.08801331, 0.89559525), rgb);
    hdr *= undoCssGain(maxRGB(hdr)) / peak;
    float3 scene = hdr * pow(max(dot(abs(hdr), y2020),1e-20), -1.0/6.0);
    float3 v = abs(scene);
    return sign(scene) * (v <= 1.0/12.0 ? sqrt(3*v) :
        0.17883277*log(max(12*v-0.28466892,1e-8)) + 0.55991073);
}

float2 vertex(uint base, uint index) {
    float4 pair = layers[base + 11 + (index >> 1)];
    return (index & 1) ? pair.zw : pair.xy;
}

float coverage(uint base, float4 policy, float2 pos, float2 extent) {
    float result = 1;
    if (policy.z == 1) {
        float4 ellipse = layers[base+10];
        float2 radius = ellipse.zw * extent;
        float2 uv = (pos - ellipse.xy) * extent / radius;
        float d = length(uv);
        float slope = max(length(uv / radius), 1e-20);
        result = d < 0.00001 ? 1 : saturate(0.5 + (1 - d) * d / slope);
    } else if (policy.z == 2) {
        // CSS nonzero winding and one-pixel boundary coverage.
        uint n = (uint)policy.w;
        int winding = 0;
        float distance2 = 1;
        float2 a = (vertex(base,n-1)-pos)*extent;
        [loop] for (uint k=0; k<n; ++k) {
            float2 b=(vertex(base,k)-pos)*extent;
            float2 edge=b-a;
            float2 delta=a-edge*clamp(dot(a,edge)/max(dot(edge,edge),0.000001),-1,0);
            distance2=min(distance2,dot(delta,delta));
            float crossZ=a.x*b.y-a.y*b.x;
            if(a.y<=0 && b.y>0 && crossZ>0) ++winding;
            if(b.y<=0 && a.y>0 && crossZ<0) --winding;
            a=b;
        }
        result = saturate(0.5 + (winding==0 ? -1 : 1) * sqrt(distance2));
    }
    return result;
}

float maskAlpha(uint base, float kind, float2 pos, float2 extent) {
    if (kind==0) return 1;
    float4 geometry=layers[base+7];
    float t;
    if (kind==1) {
        float2 axis=(geometry.zw-geometry.xy)*extent;
        t=dot((pos-geometry.xy)*extent,axis)/dot(axis,axis);
    } else {
        t=length((pos-geometry.xy)/geometry.zw);
    }
    float4 stop=layers[base+8], alpha=layers[base+9];
    float3 f=saturate((t-stop.xyz)/(stop.yzw-stop.xyz));
    return saturate(alpha.x+dot(f,alpha.yzw-alpha.xyz));
}

[numthreads(16,16,1)]
void main(uint3 tid:SV_DispatchThreadID) {
    float2 pixel=float2(tid.xy)+0.5;
    float3 dst=0;
    [loop] for(uint i=0; i<(uint)control.x; ++i){
        uint base=i*16;
        float4 rect=layers[base];
        float2 pos=(pixel-rect.xy)/rect.zw;
        if (any(pos<0)||any(pos>=1)) continue;
        float4 policy=layers[base+6], source=layers[base+15];
        float alpha=source.y * coverage(base,policy,pos,rect.zw)
            * maskAlpha(base,policy.y,pos,rect.zw);
        if (alpha<=0) continue;
        float4 crop=layers[base+1];
        float2 uv=crop.xy+pos*crop.zw;
        float2 extent=1;
        if (control.y==1) {
            uv=pixel-rect.xy+crop.xy;
            extent=crop.zw;
        }
        if (source.x==90) {uv=float2(uv.y,extent.x-uv.x); extent=extent.yx;}
        else if (source.x==180) uv=extent-uv;
        else if (source.x==270) {uv=float2(extent.y-uv.y,uv.x); extent=extent.yx;}
        float3 code=hlg(planes(i,uv,extent,source.zw));
        [branch] if (control.y==1) code=cssSpace(code);
        float4 sampleColor=float4(code,1);
        float3 color=float3(dot(layers[base+2],sampleColor),
                            dot(layers[base+3],sampleColor),
                            dot(layers[base+4],sampleColor));
        if (policy.x==1) color=dst+color-dst*color;
        dst=lerp(dst,color,alpha);
    }
    [branch] if (control.y==1) dst=backToHlg(dst);
    // Preserve superwhite signal, bounding only the finite binary16 range.
    // Some UAV stores truncate to half. Round the 23-bit mantissa to
    // ten bits, ties to even, before the store for normal half values.
    uint3 bits = asuint(clamp(dst,-65504.0,65504.0));
    uint3 rounded = (bits + 0xfffu + ((bits >> 13) & 1u)) & ~0x1fffu;
    outputImage[tid.xy]=float4(asfloat(rounded),1);
}
