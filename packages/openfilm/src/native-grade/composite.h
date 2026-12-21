// One parser and DPB per active source, one CUDA context per composition.
// The parent sends the already checked MP4 sample index and layer parameters.
// Only compressed access units are read from the original files.
struct Surface {
    CUdeviceptr data;
    CUdeviceptr cube;
    int pitch, width, height, kind, turn;
    float p[56];
};
struct Stack { Surface layers[3]; };
static_assert(sizeof(Surface) == 264, "CUDA parameter layout");
struct Sample { uint32_t low, high, bytes, rank; };

struct DisplayCubes {
    CudaFunctions *cu;
    unsigned count;
    CUdeviceptr device[16];
    ~DisplayCubes() {
        for (auto d : device) if (d) cu->cuMemFree(d);
    }
    int read(Pipeline *p) {
        cu = p->cu;
        CHECK(fread(&count,4,1,p->input) && count <= 16 && (!p->hlg || !count));
        size_t total = 0;
        for (unsigned i=0; i<count; ++i) {
            unsigned edge;
            CHECK(fread(&edge,4,1,p->input) && edge >= 2 && edge <= 65);
            const unsigned words = 1+4*edge*edge*edge;
            CHECK((total+=4*words) <= 32u<<20);
            unsigned *data = (unsigned *)malloc(4*words);
            CHECK(data);
            data[0] = edge;
            bool ok = fread(data+1,4,words-1,p->input) == words-1;
            for (unsigned k=1; ok && k<words; ++k) ok = (data[k]&0x7f800000u) != 0x7f800000u;
            if (ok) ok = !cu->cuMemAlloc(&device[i],4*words) && !cu->cuMemcpyHtoD(device[i],data,4*words);
            free(data);
            CHECK(ok);
        }
        return 1;
    }
};

struct Reader {
    Pipeline video;
    const wchar_t *path;
    Sample *samples;
    unsigned char *prefix;
    unsigned count, prefixSize, next, lastFrame, stamp, pitch;
    unsigned kind, turn;
    CUdeviceptr cube, still;
    CUVIDPARSERDISPINFO ready[32];
    unsigned head, pending;
    bool drained;

    void close() {
        Pipeline &v = video;
        if (still) { v.cu->cuMemFree(still); still = 0; }
        if (v.source) v.dec->cuvidUnmapVideoFrame(v.decoder, v.source);
        if (v.parser) v.dec->cuvidDestroyVideoParser(v.parser);
        if (v.decoder) v.dec->cuvidDestroyDecoder(v.decoder);
        if (v.input) fclose(v.input);
        v.source = 0;
        v.parser = NULL;
        v.decoder = NULL;
        v.input = NULL;
        free(samples); samples = NULL;
        free(prefix); prefix = NULL;
    }
    ~Reader() { close(); }
};

static int CUDAAPI validateStream(void *opaque, CUVIDEOFORMAT *f) {
    // Do not infer a matrix, transfer curve or range from the frame size.
    const auto &v = f->video_signal_description;
    if (((Pipeline *)opaque)->job.depth == 10) {
        CHECK(v.matrix_coefficients == 9 && v.color_primaries == 9 && v.transfer_characteristics == 18);
    } else CHECK(v.matrix_coefficients == 1 && v.color_primaries == 1 && v.transfer_characteristics == 1);
    return sequence(opaque, f);
}

static int CUDAAPI decodeSample(void *opaque, CUVIDPICPARAMS *pic) {
    Reader &r = *(Reader *)opaque;  // Pipeline is Reader's first member.
    // A parser may release several pictures on the same call (especially EOS).
    // Never allow a queued, unmapped picture to be silently overwritten.
    for (unsigned i=0; i<r.pending; ++i)
        CHECK(r.ready[(r.head+i)%32].picture_index != pic->CurrPicIdx);
    return picture(opaque, pic);
}

static int CUDAAPI keepDisplay(void *opaque, CUVIDPARSERDISPINFO *pic) {
    Reader &r = *(Reader *)opaque;
    CHECK(pic && pic->progressive_frame && !pic->repeat_first_field && r.pending < 32);
    CHECK(pic->timestamp > 0 && pic->timestamp <= r.count);
    r.ready[(r.head+r.pending++)%32] = *pic;
    return 1;
}

static int readIndex(Pipeline *p, Reader &r, const wchar_t *path, const DisplayCubes &cubes) {
    unsigned h[5];
    CHECK(fread(h, sizeof(h), 1, p->input) == 1);
    CHECK(h[0] && h[0] <= 4096 && h[1] && h[1] <= 4096 && h[4] < (unsigned)p->job.count);
    if (p->layered) {
        unsigned meta[3];
        CHECK(fread(meta,sizeof(meta),1,p->input) && meta[0] >= 1 && meta[0] <= 3);
        r.kind = meta[0];
        r.turn = meta[1];
        CHECK(r.turn <= 270 && r.turn%90 == 0);
        CHECK(p->hlg ? meta[2] == 0 : meta[2] < cubes.count);
        if (!p->hlg) r.cube = cubes.device[meta[2]];
    }
    Pipeline &v = r.video;
    v.cu = p->cu;
    v.dec = p->dec;
    v.job.width = h[0];
    v.job.height = h[1];
    v.job.depth = r.kind ? 10 : 8;
    v.job.matrix = r.kind ? 2020 : 709;
    v.job.codec = r.kind ? cudaVideoCodec_HEVC : cudaVideoCodec_H264;
    r.count = h[2];
    r.prefixSize = h[3];
    r.lastFrame = h[4];
    r.path = path;
    if (r.kind >= 2) { CHECK(!r.count && !r.prefixSize && !r.turn); return 1; }
    CHECK(h[0] >= 64 && !(h[0]&1) && h[1] >= 64 && !(h[1]&1));
    CHECK(h[2] && h[2] <= 65536 && h[3] >= 10 && h[3] <= 131080);
    r.samples = (Sample *)malloc(r.count*sizeof(Sample));
    r.prefix = (unsigned char *)malloc(r.prefixSize);
    CHECK(r.samples && r.prefix && fread(r.prefix, r.prefixSize, 1, p->input) == 1);
    CHECK(fread(r.samples, sizeof(Sample), r.count, p->input) == r.count);
    return 1;
}

static int openReader(Reader &r) {
    Pipeline &v = r.video;
    CHECK(r.samples && !r.next);
    v.input = _wfopen(r.path, L"rb");
    CHECK(v.input);
    CUVIDPARSERPARAMS parser = {};
    parser.CodecType = v.job.codec;
    parser.ulMaxNumDecodeSurfaces = 1;
    parser.ulMaxDisplayDelay = 1;
    parser.pUserData = &v;
    parser.pfnSequenceCallback = checked<CUVIDEOFORMAT, validateStream>;
    parser.pfnDecodePicture = checked<CUVIDPICPARAMS, decodeSample>;
    parser.pfnDisplayPicture = checked<CUVIDPARSERDISPINFO, keepDisplay>;
    DRIVER(v.dec->cuvidCreateVideoParser(&v.parser, &parser));
    return 1;
}

// A single bounded compressed packet scratch area serves all decoders. An
// MP4 sample identifies one access unit, including any dependent slices.
static int feed(Reader &r) {
    Pipeline &v = r.video;
    CUVIDSOURCEDATAPACKET packet = {};
    if (r.next == r.count) {
        CHECK(!r.drained);
        r.drained = true;
        packet.flags = CUVID_PKT_ENDOFSTREAM;
    } else {
        static unsigned char data[(12u<<20)+131080];
        const Sample &s = r.samples[r.next];
        CHECK(s.high < (1u<<21) && s.bytes > 4 && s.bytes <= (12u<<20));
        const int64_t offset = ((int64_t)s.high<<32) | s.low;
        CHECK(!_fseeki64(v.input, offset, SEEK_SET));
        unsigned start = r.next ? 0 : r.prefixSize;
        if (start) memcpy(data,r.prefix,start);
        unsigned char *b = data+start;
        CHECK(fread(b,s.bytes,1,v.input) == 1);
        bool idr = false;
        for (unsigned i=0; i<s.bytes;) {
            CHECK(s.bytes-i >= 5);
            unsigned n = ((unsigned)b[i]<<24) | (b[i+1]<<16) | (b[i+2]<<8) | b[i+3];
            CHECK(n && n <= s.bytes-i-4);
            if (r.kind == 1) {
                unsigned type = (b[i+4]>>1)&63;
                CHECK(n >= 2 && !(b[i+4]&0x81) && !(b[i+5]&0xf8));
                CHECK(type < 32 || type > 34);
                idr |= type == 19 || type == 20;
            } else {
                unsigned type = b[i+4]&31;
                CHECK(type != 7 && type != 8);
                idr |= type == 5;
            }
            b[i] = b[i+1] = b[i+2] = 0;
            b[i+3] = 1;
            i += n+4;
        }
        CHECK(r.next || idr);
        packet.flags = CUVID_PKT_TIMESTAMP | CUVID_PKT_ENDOFPICTURE;
        // The parser expects presentation times, including for reordered B frames.
        CHECK(s.rank && s.rank <= r.count);
        packet.timestamp = s.rank;
        ++r.next;
        packet.payload = data;
        packet.payload_size = start+s.bytes;
    }
    DRIVER(v.dec->cuvidParseVideoData(v.parser, &packet));
    return !v.failed;
}

static int selectFrame(Reader &r, unsigned stamp, Surface &s) {
    Pipeline &v = r.video;
    CHECK(stamp && stamp <= r.count);
    if (!v.parser && !openReader(r)) return 0;
    if (stamp != r.stamp) {
        if (v.source) {
            DRIVER(v.dec->cuvidUnmapVideoFrame(v.decoder, v.source));
            v.source = 0;
        }
        for (;;) {
            while (!r.pending) if (!feed(r)) return 0;
            const auto pic = r.ready[r.head];
            r.head = (r.head+1)%32;
            --r.pending;
            CHECK(pic.timestamp == ++v.displayed && pic.timestamp <= stamp);
            if (pic.timestamp != stamp) continue;
            CUVIDPROCPARAMS proc = {};
            proc.progressive_frame = proc.unpaired_field = 1;
            DRIVER(v.dec->cuvidMapVideoFrame(v.decoder, pic.picture_index, &v.source, &r.pitch, &proc));
            CHECK(r.pitch >= (unsigned)v.job.width*(r.kind ? 2 : 1) && r.pitch <= 65536);
            CUVIDGETDECODESTATUS status = {};
            DRIVER(v.dec->cuvidGetDecodeStatus(v.decoder, pic.picture_index, &status));
            CHECK(status.decodeStatus == cuvidDecodeStatus_Success);
            r.stamp = stamp;
            break;
        }
    }
    s.data = v.source;
    s.pitch = r.pitch;
    s.width = v.job.width;
    s.height = v.job.height;
    return 1;
}

template<class T> struct ComPtr {
    T *value = NULL;
    ~ComPtr() { if (value) value->Release(); }
};

// Browser ink arrives compressed and only on change. Keep one reusable host
// buffer for WIC and one CUDA texture, even for animated, full-size captions.
struct Cards {
    unsigned char *rgba = NULL, *png = NULL;
    unsigned capacity = 0;
    IWICImagingFactory *factory = NULL;
    bool initialized = false;
    ~Cards() {
        if (factory) factory->Release();
        if (initialized) CoUninitialize();
        free(rgba);
        free(png);
    }
    int openFactory() {
        if (!factory) {
            CHECK(SUCCEEDED(CoInitializeEx(NULL,COINIT_MULTITHREADED)));
            initialized = true;
            CHECK(SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory,NULL,CLSCTX_INPROC_SERVER,
                IID_IWICImagingFactory,(void **)&factory)));
        }
        return 1;
    }
    // Static camera holds occupy one texture only for their visible interval.
    // Preserve all 16 bits of wide-gamut PNGs up to the CUDA sampling step.
    int image(Reader &r, Surface &s) {
        const unsigned w = r.video.job.width, h = r.video.job.height;
        const size_t stride = size_t(w) * (r.kind == 3 ? 8u : 4u);
        const size_t bytes = stride * h;
        // WIC takes two UINTs, while the host and device allocators take size_t.
        CHECK(stride <= UINT32_MAX && bytes <= UINT32_MAX);
        if (!r.still) {
            if (!openFactory() || !roomFor(&r.video,w,h,10,4)) return 0;
            ComPtr<IWICBitmapDecoder> decoder;
            ComPtr<IWICBitmapFrameDecode> frame;
            ComPtr<IWICFormatConverter> converter;
            CHECK(SUCCEEDED(factory->CreateDecoderFromFilename(r.path,NULL,GENERIC_READ,
                WICDecodeMetadataCacheOnDemand,&decoder.value)));
            UINT count, width, height;
            CHECK(SUCCEEDED(decoder.value->GetFrameCount(&count)) && count == 1);
            CHECK(SUCCEEDED(decoder.value->GetFrame(0,&frame.value)));
            CHECK(SUCCEEDED(frame.value->GetSize(&width,&height)) && width == w && height == h);
            CHECK(SUCCEEDED(factory->CreateFormatConverter(&converter.value)));
            const GUID &format = r.kind == 3 ? GUID_WICPixelFormat64bppRGBA : GUID_WICPixelFormat32bppRGBA;
            CHECK(SUCCEEDED(converter.value->Initialize(frame.value,format,WICBitmapDitherTypeNone,NULL,0,WICBitmapPaletteTypeCustom)));
            unsigned char *pixels = (unsigned char *)malloc(bytes);
            CHECK(pixels);
            bool ok = SUCCEEDED(converter.value->CopyPixels(NULL,UINT(stride),UINT(bytes),pixels));
            if (ok) ok = !r.video.cu->cuMemAlloc(&r.still,bytes) && !r.video.cu->cuMemcpyHtoD(r.still,pixels,bytes);
            free(pixels);
            CHECK(ok);
        }
        s.data = r.still;
        s.pitch = int(stride);
        s.width = w;
        s.height = h;
        return 1;
    }
    int load(Pipeline *p) {
        const unsigned w = p->job.outWidth, h = p->job.outHeight, bytes = w*h*4;
        if (!openFactory()) return 0;
        if (!rgba) {
            rgba = (unsigned char *)malloc(bytes);
            CHECK(rgba);
            DRIVER(p->cu->cuMemAlloc(&p->overlay,bytes));
        }
        unsigned n;
        CHECK(fread(&n,4,1,p->input) && n >= 45 && n <= (48u<<20));
        if (n > capacity) {
            free(png);
            png = (unsigned char *)malloc(n);
            CHECK(png);
            capacity = n;
        }
        CHECK(fread(png,n,1,p->input) && !memcmp(png,"\x89PNG\r\n\x1a\n",8));
        ComPtr<IWICStream> stream;
        ComPtr<IWICBitmapDecoder> decoder;
        ComPtr<IWICBitmapFrameDecode> frame;
        ComPtr<IWICFormatConverter> converter;
        CHECK(SUCCEEDED(factory->CreateStream(&stream.value)));
        CHECK(SUCCEEDED(stream.value->InitializeFromMemory(png,n)));
        CHECK(SUCCEEDED(factory->CreateDecoder(GUID_ContainerFormatPng,NULL,&decoder.value)));
        CHECK(SUCCEEDED(decoder.value->Initialize(stream.value,WICDecodeMetadataCacheOnDemand)));
        UINT count, width, height;
        CHECK(SUCCEEDED(decoder.value->GetFrameCount(&count)) && count == 1);
        CHECK(SUCCEEDED(decoder.value->GetFrame(0,&frame.value)));
        CHECK(SUCCEEDED(frame.value->GetSize(&width,&height)) && width == w && height == h);
        CHECK(SUCCEEDED(factory->CreateFormatConverter(&converter.value)));
        CHECK(SUCCEEDED(converter.value->Initialize(frame.value,GUID_WICPixelFormat32bppRGBA,
            WICBitmapDitherTypeNone,NULL,0,WICBitmapPaletteTypeCustom)));
        CHECK(SUCCEEDED(converter.value->CopyPixels(NULL,w*4,bytes,rgba)));
        DRIVER(p->cu->cuMemcpyHtoD(p->overlay,rgba,bytes));
        return 1;
    }
};

static int composeWindows(Pipeline *p, int sources, wchar_t **paths) {
    Job &j = p->job;
    CHECK(j.delivery && j.count <= 4096 && j.codec == cudaVideoCodec_H264);
    // Destructors retire mapped pictures on all early exits before the
    // shared CUDA context can be destroyed by release().
    DisplayCubes cubes = {};
    Reader readers[32] = {};
    p->composition = true;
    if (!initialize(p,"compositeFrame")) return 0;
    if (p->layered && !cubes.read(p)) return 0;
    for (int i=0; i<sources; ++i) if (!readIndex(p,readers[i],paths[i],cubes)) return 0;
    if (!openEncoder(p)) return 0;
    Cards cards;
    int resident = -1;
    for (int i=0; i<j.count; ++i) {
        int n, card;
        CHECK(fread(&n,4,1,p->input) && n >= 0 && n <= 3 && fread(&card,4,1,p->input));
        CHECK(card >= -1 && card < 4096);
        if (card >= 0 && resident != card) {
            if (!cards.load(p)) return 0;
            resident = card;
        }
        Stack stack = {};
        unsigned seen = 0;
        for (int k=0; k<n; ++k) {
            unsigned m, stamp;
            Surface &s = stack.layers[k];
            CHECK(fread(&m,4,1,p->input) && m < (unsigned)sources && !(seen & (1u<<m)));
            CHECK(fread(&stamp,4,1,p->input) && fread(s.p,sizeof(s.p),1,p->input));
            for (float x : s.p) CHECK(isfinite(x));
            CHECK(s.p[2]>0 && s.p[3]>0 && s.p[8]>0 && s.p[9]>=0 && s.p[9]<=1);
            CHECK(i <= (int)readers[m].lastFrame);
            seen |= 1u<<m;
            Reader &r = readers[m];
            s.turn = r.turn;
            s.kind = r.kind;
            s.cube = r.cube;
            if (r.kind >= 2) {
                CHECK(stamp == 0);
                if (!cards.image(r,s)) return 0;
            } else if (!selectFrame(r,stamp,s)) return 0;
        }
        if (p->submitted-p->written == p->capacity() && !consume(p)) return 0;
        Slot &out = p->slots[p->submitted%p->capacity()];
        int pitch = (int)out.pitch;
        CUdeviceptr ink = card < 0 ? 0 : p->overlay;
        int hlg = p->hlg;
        void *args[] = { &stack, &n, &out.image, &pitch, &j.outWidth, &j.outHeight, &ink, &hlg };
        DRIVER(p->cu->cuLaunchKernel(p->kernel,(j.outWidth+31)/32,(j.outHeight+31)/32,
                                     1,16,16,1,0,NULL,args,NULL));
        DRIVER(p->cu->cuStreamSynchronize(NULL));
        if (!submit(p,out)) return 0;
        for (int m=0; m<sources; ++m) if (readers[m].lastFrame == (unsigned)i) readers[m].close();
    }
    CHECK(fgetc(p->input) == EOF && !ferror(p->input));
    return finish(p);
}
