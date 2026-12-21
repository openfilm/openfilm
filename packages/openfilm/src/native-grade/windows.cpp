// Single-job accelerator for an already validated, constant-rate AVC/HEVC
// stream. Transfer compressed bytes, LUTs, a static overlay and progress.
// NVDEC display callbacks (not decode order) own the frame clock.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wincodec.h>
#include <fcntl.h>
#include <io.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdio.h>
#include <wchar.h>
#include <math.h>

// A film directory can contain arbitrary files. Only load the system drivers.
#define FFNV_LOAD_FUNC(path) LoadLibraryExA(path, NULL, LOAD_LIBRARY_SEARCH_SYSTEM32)
#define FFNV_SYM_FUNC(lib, sym) GetProcAddress(lib, sym)
#define FFNV_FREE_FUNC(lib) FreeLibrary(lib)
#include <ffnvcodec/dynlink_loader.h>
#include "grade_ptx.h"

static_assert(sizeof(CUdeviceptr) == 8 && sizeof(void*) == 8, "64-bit CUDA required");

static int failure(const char *op, int code = -1) {
    fprintf(stderr, "openfilm-grade: %s (%d)\n", op, code);
    return 0;
}
#define CHECK(cond) do { if (!(cond)) return failure(#cond); } while (0)
#define DRIVER(expr) do { int rc = (expr); if (rc != 0) return failure(#expr, rc); } while (0)

struct Job {
    int width, height, outWidth, outHeight, turn, matrix, num, den;
    int first, count, gop, bitrate, depth, delivery;
    cudaVideoCodec codec;
};

static int parse(Job *j, int argc, wchar_t **v) {
    CHECK(argc == 17 || argc == 18 || argc == 19);
    // 0: browser grade cache. 1/2: final high/standard BT.709 H.264.
    if (argc >= 18) {
        CHECK(v[17][0] >= L'0' && v[17][0] <= L'2' && !v[17][1]);
        j->delivery = v[17][0] - L'0';
        if (argc == 19) CHECK(j->delivery && *v[18] && wcscmp(v[18], L"-"));
    }
    int *fields[] = { &j->width, &j->height, &j->outWidth, &j->outHeight, &j->turn, &j->matrix,
                      &j->num, &j->den, &j->first, &j->count, &j->gop, &j->bitrate };
    for (int i = 0; i < 12; ++i) {
        const wchar_t *p = v[4 + i];
        int value = 0;
        CHECK(*p);
        for (; *p; ++p) {
            CHECK(*p >= L'0' && *p <= L'9' && value < 100000000);
            value = value * 10 + *p - L'0';
        }
        if (i < 4) CHECK(value >= 64 && value <= (i < 2 ? 8192 : 4096) && !(value & 1));
        *fields[i] = value;
    }
    CHECK(j->width * j->height <= 8192 * 4320 && j->outWidth * j->outHeight <= 4096 * 2304);
    CHECK(j->turn % 90 == 0 && j->turn <= 270);
    CHECK(j->matrix == 709 || j->matrix == 2020);
    CHECK(j->den >= 1 && j->den <= 1000000 && j->num >= j->den && j->num <= 120 * j->den);
    CHECK(j->count && j->gop > 0 && j->gop <= 1000 && j->bitrate > 0 && j->bitrate <= 240000000);
    if (!wcscmp(v[16], L"hevc10")) { j->codec = cudaVideoCodec_HEVC; j->depth = 10; }
    else if (!wcscmp(v[16], L"h264")) { j->codec = cudaVideoCodec_H264; j->depth = 8; }
    else return failure("unsupported codec");
    return 1;
}

// Driver calls in parser callbacks run synchronously on the parsing thread.
// Recycle a surface only after locking, consuming and unmapping its bitstream.
struct Slot {
    CUdeviceptr image;
    size_t pitch;
    NV_ENC_REGISTERED_PTR resource;
    NV_ENC_INPUT_PTR mapped;
    NV_ENC_OUTPUT_PTR stream;
};
static const int QUEUE = 3;
static const int COMPOSE_QUEUE = 8;
static const int B_FRAMES = 3;

struct Pipeline {
    Job job;
    FILE *input, *output, *progress;
    CudaFunctions *cu;
    CuvidFunctions *dec;
    NvencFunctions *api;
    CUcontext context;
    CUmodule module;
    CUfunction kernel;
    CUdeviceptr tables, source, overlay;
    CUvideoparser parser;
    CUvideodecoder decoder;
    CUVIDDECODECREATEINFO format;
    NV_ENCODE_API_FUNCTION_LIST nv;
    void *encoder;
    Slot slots[COMPOSE_QUEUE];
    bool composition, flushing, layered, hlg;
    NV_ENC_BUFFER_FORMAT bufferFormat() const {
        return hlg ? NV_ENC_BUFFER_FORMAT_YUV420_10BIT : NV_ENC_BUFFER_FORMAT_NV12;
    }
    int capacity() const { return composition ? COMPOSE_QUEUE : QUEUE; }
    int displayed, submitted, available, written;
    bool failed;
};

// Little-endian edge lengths and RGBA32F nodes. Never let a corrupt count or
// an overflow inside a file determine a device memory address.
static int upload(Pipeline *p, FILE *tables) {
    CHECK(!fseek(tables, 0, SEEK_END));
    const long length = ftell(tables);
    CHECK(length > 0 && length <= 4 + 4 * (4 + 65 * 65 * 65 * 16) && !(length & 3));
    rewind(tables);
    uint32_t *data = (uint32_t *)malloc(length);
    CHECK(data);
    const unsigned words = (unsigned)length / 4;
    bool valid = fread(data, 4, words, tables) == words && data[0] > 0 && data[0] <= 4;
    unsigned pos = 1;
    for (unsigned i = 0; valid && i < data[0]; ++i) {
        const unsigned edge = pos < words ? data[pos++] : 0;
        if (edge < 2 || edge > 65) { valid = false; break; }
        const unsigned end = pos + 4 * edge * edge * edge;
        if (end > words) { valid = false; break; }
        // Reject infinite or NaN coefficients, including in unused channels.
        while (pos < end) if ((data[pos++] & 0x7f800000u) == 0x7f800000u) { valid = false; break; }
    }
    valid = valid && pos == words;
    if (valid) valid = !p->cu->cuMemAlloc(&p->tables, length) &&
                       !p->cu->cuMemcpyHtoD(p->tables, data, length);
    free(data);
    CHECK(valid);
    return 1;
}

// A static overlay spans the delivery raster in straight-alpha sRGB. It
// stays resident for the whole shot and must never enter a reusable grade.
static int uploadOverlay(Pipeline *p, const wchar_t *path) {
    const size_t length = (size_t)p->job.outWidth * p->job.outHeight * 4;
    FILE *file = _wfopen(path, L"rb");
    CHECK(file);
    unsigned char *pixels = (unsigned char *)malloc(length);
    bool valid = pixels && fread(pixels, 1, length, file) == length &&
                 fgetc(file) == EOF && !ferror(file);
    fclose(file);
    if (valid) valid = !p->cu->cuMemAlloc(&p->overlay, length) &&
                       !p->cu->cuMemcpyHtoD(p->overlay, pixels, length);
    free(pixels);
    CHECK(valid);
    return 1;
}

// Query the selected CUDA context, not the system display adapter. Reserve
// room for other jobs, the desktop and driver scratch. Treat the query as an
// admission hint: every following allocation still has its own error path.
static int roomFor(Pipeline *p, size_t width, size_t height, int depth, size_t surfaces) {
    using MemoryInfo = CUresult (CUDAAPI *)(size_t *, size_t *);
    auto info = (MemoryInfo)GetProcAddress(p->cu->lib, "cuMemGetInfo_v2");
    CHECK(info);
    size_t available = 0, total = 0;
    DRIVER(info(&available, &total));
    const size_t pitch = ((width * (depth > 8 ? 2 : 1) + 255) / 256) * 256;
    const size_t frame = pitch * ((height + 63) / 64) * 64 * 3 / 2;
    const size_t reserve = total > (size_t(4) << 30) ? (512u << 20) : (256u << 20);
    CHECK(available >= frame * surfaces + reserve);
    return 1;
}

static int openEncoder(Pipeline *p) {
    const Job &j = p->job;
    if (!roomFor(p, j.outWidth, j.outHeight, p->hlg ? 10 : 8, p->capacity() + 10)) return 0;
    NV_ENCODE_API_FUNCTION_LIST &nv = p->nv;
    nv.version = NV_ENCODE_API_FUNCTION_LIST_VER;
    DRIVER(p->api->NvEncodeAPICreateInstance(&nv));
    NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS session = {};
    session.version = NV_ENC_OPEN_ENCODE_SESSION_EX_PARAMS_VER;
    session.apiVersion = NVENCAPI_VERSION;
    session.deviceType = NV_ENC_DEVICE_TYPE_CUDA;
    session.device = p->context;
    DRIVER(nv.nvEncOpenEncodeSessionEx(&session, &p->encoder));

    NV_ENC_INITIALIZE_PARAMS init = {};
    init.version = NV_ENC_INITIALIZE_PARAMS_VER;
    init.encodeGUID = p->hlg ? NV_ENC_CODEC_HEVC_GUID : NV_ENC_CODEC_H264_GUID;
    init.presetGUID = NV_ENC_PRESET_P5_GUID;
    init.tuningInfo = NV_ENC_TUNING_INFO_HIGH_QUALITY;
    init.encodeWidth = init.darWidth = j.outWidth;
    init.encodeHeight = init.darHeight = j.outHeight;
    init.frameRateNum = j.num;
    init.frameRateDen = j.den;
    init.enablePTD = 1;
    NV_ENC_PRESET_CONFIG preset = {};
    preset.version = NV_ENC_PRESET_CONFIG_VER;
    preset.presetCfg.version = NV_ENC_CONFIG_VER;
    DRIVER(nv.nvEncGetEncodePresetConfigEx(p->encoder, init.encodeGUID, init.presetGUID, init.tuningInfo, &preset));
    NV_ENC_CONFIG &cfg = preset.presetCfg;
    cfg.version = NV_ENC_CONFIG_VER;
    cfg.profileGUID = p->hlg ? NV_ENC_HEVC_PROFILE_MAIN10_GUID : NV_ENC_H264_PROFILE_HIGH_GUID;
    cfg.gopLength = j.gop;
    cfg.frameIntervalP = p->composition && !p->hlg ? 1+B_FRAMES : 1;
    cfg.frameFieldMode = NV_ENC_PARAMS_FRAME_FIELD_MODE_FRAME;
    cfg.rcParams.enableLookahead = 0;
    cfg.rcParams.lookaheadDepth = 0;
    cfg.rcParams.rateControlMode = NV_ENC_PARAMS_RC_VBR;
    // Match hardwareOptions() VBR/capped CQ. Only final delivery has
    // a target quality. The browser copy stays at its original bitrate.
    cfg.rcParams.averageBitRate = j.delivery ? 0 : j.bitrate;
    if (j.delivery) {
        cfg.rcParams.targetQuality = j.delivery == 1 ? 18 : 23;
        cfg.rcParams.targetQualityLSB = 0;
    }
    cfg.rcParams.maxBitRate = j.bitrate * 3 / 2;
    cfg.rcParams.vbvBufferSize = j.bitrate * 2;
    if (p->hlg) {
        NV_ENC_CONFIG_HEVC &h = cfg.encodeCodecConfig.hevcConfig;
        h.idrPeriod = j.gop;
        h.repeatSPSPPS = 1;
        h.chromaFormatIDC = 1;
        h.pixelBitDepthMinus8 = 2;
        h.useBFramesAsRef = NV_ENC_BFRAME_REF_MODE_DISABLED;
        auto &v = h.hevcVUIParameters;
        v.videoSignalTypePresentFlag = 1;
        v.videoFormat = NV_ENC_VUI_VIDEO_FORMAT_UNSPECIFIED;
        v.videoFullRangeFlag = 0;
        v.colourDescriptionPresentFlag = 1;
        v.colourPrimaries = NV_ENC_VUI_COLOR_PRIMARIES_BT2020;
        v.transferCharacteristics = NV_ENC_VUI_TRANSFER_CHARACTERISTIC_ARIB_STD_B67;
        v.colourMatrix = NV_ENC_VUI_MATRIX_COEFFS_BT2020_NCL;
        v.timingInfoPresentFlag = 1;
        v.numUnitInTicks = j.den;
        v.timeScale = j.num;
    } else {
    NV_ENC_CONFIG_H264 &h = cfg.encodeCodecConfig.h264Config;
    h.idrPeriod = j.gop;
    h.repeatSPSPPS = 1;
    h.chromaFormatIDC = 1;
    h.useBFramesAsRef = p->composition ? NV_ENC_BFRAME_REF_MODE_MIDDLE : NV_ENC_BFRAME_REF_MODE_DISABLED;
    h.h264VUIParameters.videoSignalTypePresentFlag = 1;
    h.h264VUIParameters.videoFormat = NV_ENC_VUI_VIDEO_FORMAT_UNSPECIFIED;
    h.h264VUIParameters.videoFullRangeFlag = 0;
    h.h264VUIParameters.colourDescriptionPresentFlag = 1;
    h.h264VUIParameters.colourPrimaries = NV_ENC_VUI_COLOR_PRIMARIES_BT709;
    h.h264VUIParameters.transferCharacteristics = j.delivery
        ? NV_ENC_VUI_TRANSFER_CHARACTERISTIC_BT709 : NV_ENC_VUI_TRANSFER_CHARACTERISTIC_SRGB;
    h.h264VUIParameters.colourMatrix = NV_ENC_VUI_MATRIX_COEFFS_BT709;
    h.h264VUIParameters.timingInfoPresentFlag = 1;
    h.h264VUIParameters.numUnitInTicks = j.den;
    h.h264VUIParameters.timeScale = 2 * j.num;
    }
    init.encodeConfig = &cfg;
    DRIVER(nv.nvEncInitializeEncoder(p->encoder, &init));

    for (int i=0; i<p->capacity(); ++i) {
        Slot &s = p->slots[i];
        unsigned row = j.outWidth*(p->hlg ? 2 : 1);
        DRIVER(p->cu->cuMemAllocPitch(&s.image, &s.pitch, row, j.outHeight * 3 / 2, 16));
        CHECK(s.pitch >= row && s.pitch <= 65536);
        NV_ENC_REGISTER_RESOURCE r = {};
        r.version = NV_ENC_REGISTER_RESOURCE_VER;
        r.resourceType = NV_ENC_INPUT_RESOURCE_TYPE_CUDADEVICEPTR;
        r.width = j.outWidth;
        r.height = j.outHeight;
        r.pitch = (uint32_t)s.pitch;
        r.resourceToRegister = (void *)s.image;
        r.bufferFormat = p->bufferFormat();
        r.bufferUsage = NV_ENC_INPUT_IMAGE;
        DRIVER(nv.nvEncRegisterResource(p->encoder, &r));
        s.resource = r.registeredResource;
        NV_ENC_CREATE_BITSTREAM_BUFFER out = {};
        out.version = NV_ENC_CREATE_BITSTREAM_BUFFER_VER;
        DRIVER(nv.nvEncCreateBitstreamBuffer(p->encoder, &out));
        s.stream = out.bitstreamBuffer;
    }
    return 1;
}

// Carry NVENC's display clock through the compressed pipe. A bare H.264
// demuxer cannot reconstruct timestamps for reordered B pictures. MPEG-2
// PES uses a 90 kHz clock and 16-bit lengths, including the optional header.
static void pesTime(unsigned char *dst, unsigned tag, uint64_t time) {
    dst[0] = tag | ((time>>29)&14) | 1;
    dst[1] = time>>22;
    dst[2] = (time>>14) | 1;
    dst[3] = time>>7;
    dst[4] = (time<<1) | 1;
}

static bool writePicture(Pipeline *p, const NV_ENC_LOCK_BITSTREAM &lock) {
    const Job &j = p->job;
    unsigned size = lock.bitstreamSizeInBytes;
    const unsigned char *bytes = (const unsigned char *)lock.bitstreamBufferPtr;
    if (!size || lock.outputTimeStamp >= (uint64_t)j.count ||
        (!(p->written % j.gop) && lock.pictureType != NV_ENC_PIC_TYPE_IDR)) return false;
    if (!p->composition || p->hlg)
        return lock.outputTimeStamp == (uint64_t)p->written && fwrite(bytes,1,size,p->output) == size;
    auto ticks = [&j](uint64_t frame) { return (frame*90000*j.den + j.num/2)/j.num; };
    unsigned char header[19] = {0,0,1,0xe0,0,0,0x80,0xc0,10};
    pesTime(header+9, 0x30, ticks(lock.outputTimeStamp+B_FRAMES));
    pesTime(header+14, 0x10, ticks(p->written));
    while (size) {
        unsigned chunk = size > 64000 ? 64000 : size;
        unsigned length = chunk+3+header[8];
        header[4] = length>>8;
        header[5] = length;
        if (fwrite(header,9+header[8],1,p->output) != 1 || fwrite(bytes,1,chunk,p->output) != chunk) return false;
        header[7] = header[8] = 0;
        size -= chunk;
        bytes += chunk;
    }
    return true;
}

static int consume(Pipeline *p) {
    CHECK(p->written < p->available);
    Slot &s = p->slots[p->written % p->capacity()];
    NV_ENC_LOCK_BITSTREAM lock = {};
    lock.version = NV_ENC_LOCK_BITSTREAM_VER;
    lock.outputBitstream = s.stream;
    DRIVER(p->nv.nvEncLockBitstream(p->encoder, &lock));
    const bool ok = writePicture(p,lock);
    DRIVER(p->nv.nvEncUnlockBitstream(p->encoder, s.stream));
    DRIVER(p->nv.nvEncUnmapInputResource(p->encoder, s.mapped));
    s.mapped = NULL;
    CHECK(ok);
    p->written++;
    if (p->written == 1 || !(p->written % 8) || p->written == p->job.count) {
        fprintf(p->progress, "%d\n", p->written);
        fflush(p->progress);
    }
    return 1;
}

static int submit(Pipeline *p, Slot &s) {
    const Job &j = p->job;
    NV_ENC_MAP_INPUT_RESOURCE map = {};
    map.version = NV_ENC_MAP_INPUT_RESOURCE_VER;
    map.registeredResource = s.resource;
    DRIVER(p->nv.nvEncMapInputResource(p->encoder, &map));
    s.mapped = map.mappedResource;
    CHECK(map.mappedBufferFmt == p->bufferFormat());
    NV_ENC_PIC_PARAMS pic = {};
    pic.version = NV_ENC_PIC_PARAMS_VER;
    pic.inputBuffer = s.mapped;
    pic.bufferFmt = map.mappedBufferFmt;
    pic.inputWidth = j.outWidth;
    pic.inputHeight = j.outHeight;
    pic.inputPitch = (uint32_t)s.pitch;
    pic.inputTimeStamp = p->submitted;
    pic.inputDuration = 1;
    pic.pictureStruct = NV_ENC_PIC_STRUCT_FRAME;
    pic.outputBitstream = s.stream;
    if (!(p->submitted % j.gop)) pic.encodePicFlags = NV_ENC_PIC_FLAG_FORCEIDR | NV_ENC_PIC_FLAG_OUTPUT_SPSPPS;
    const NVENCSTATUS status = p->nv.nvEncEncodePicture(p->encoder, &pic);
    // A successful anchor releases the preceding group of B pictures too.
    if (status == NV_ENC_SUCCESS) p->available = p->submitted + 1;
    else if (status != NV_ENC_ERR_NEED_MORE_INPUT) return failure("nvEncEncodePicture", status);
    ++p->submitted;
    return 1;
}

static int CUDAAPI sequence(void *opaque, CUVIDEOFORMAT *f) {
    Pipeline *p = (Pipeline *)opaque;
    const Job &j = p->job;
    CHECK(f->codec == j.codec && f->chroma_format == cudaVideoChromaFormat_420);
    CHECK(f->progressive_sequence && !f->video_signal_description.video_full_range_flag);
    CHECK(f->bit_depth_luma_minus8 == j.depth - 8 && f->bit_depth_chroma_minus8 == j.depth - 8);
    CHECK(!f->display_area.left && !f->display_area.top &&
          f->display_area.right == j.width && f->display_area.bottom == j.height);
    CHECK(f->coded_width >= (unsigned)j.width && f->coded_width <= 8192 &&
          f->coded_height >= (unsigned)j.height && f->coded_height <= 8192);
    CHECK(f->min_num_decode_surfaces && f->min_num_decode_surfaces <= 28);
    const int matrix = f->video_signal_description.matrix_coefficients;
    CHECK(matrix == 2 || matrix == (j.matrix == 709 ? 1 : 9));

    // A cropped 1920 x 1088 coded picture may have only 1080 visible lines.
    // Request that visible rectangle without resizing or reducing precision.
    CUVIDDECODECREATEINFO &d = p->format;
    if (p->decoder) {
        CHECK(d.ulWidth == f->coded_width && d.ulHeight == f->coded_height &&
              d.ulNumDecodeSurfaces >= f->min_num_decode_surfaces);
        return (int)d.ulNumDecodeSurfaces;
    }
    d.ulWidth = f->coded_width;
    d.ulHeight = f->coded_height;
    d.CodecType = f->codec;
    d.ChromaFormat = f->chroma_format;
    d.bitDepthMinus8 = j.depth - 8;
    d.ulCreationFlags = cudaVideoCreate_PreferCUVID;
    d.OutputFormat = j.depth == 10 ? cudaVideoSurfaceFormat_P016 : cudaVideoSurfaceFormat_NV12;
    d.DeinterlaceMode = cudaVideoDeinterlaceMode_Weave;
    d.ulNumDecodeSurfaces = f->min_num_decode_surfaces + 2;
    d.ulNumOutputSurfaces = 1;
    d.display_area.right = (short)j.width;
    d.display_area.bottom = (short)j.height;
    d.ulTargetWidth = j.width;
    d.ulTargetHeight = j.height;
    // In particular, 8K HEVC decode limits vary even within a generation.
    CHECK(p->dec->cuvidGetDecoderCaps);
    CUVIDDECODECAPS caps = {};
    caps.eCodecType = d.CodecType;
    caps.eChromaFormat = d.ChromaFormat;
    caps.nBitDepthMinus8 = d.bitDepthMinus8;
    DRIVER(p->dec->cuvidGetDecoderCaps(&caps));
    CHECK(caps.bIsSupported && (caps.nOutputFormatMask & (1u << d.OutputFormat)));
    CHECK(d.ulWidth >= caps.nMinWidth && d.ulWidth <= caps.nMaxWidth &&
          d.ulHeight >= caps.nMinHeight && d.ulHeight <= caps.nMaxHeight &&
          ((d.ulWidth + 15) / 16) * ((d.ulHeight + 15) / 16) <= caps.nMaxMBCount);
    if (!roomFor(p, d.ulWidth, d.ulHeight, j.depth, d.ulNumDecodeSurfaces + d.ulNumOutputSurfaces + 2)) return 0;
    DRIVER(p->dec->cuvidCreateDecoder(&p->decoder, &d));
    return (int)d.ulNumDecodeSurfaces;
}

static int CUDAAPI picture(void *opaque, CUVIDPICPARAMS *pic) {
    Pipeline *p = (Pipeline *)opaque;
    CHECK(p->decoder && !pic->field_pic_flag);
    DRIVER(p->dec->cuvidDecodePicture(p->decoder, pic));
    return 1;
}

static int CUDAAPI display(void *opaque, CUVIDPARSERDISPINFO *pic) {
    Pipeline *p = (Pipeline *)opaque;
    Job &j = p->job;
    CHECK(p->decoder && pic && pic->progressive_frame && pic->repeat_first_field == 0);
    if (p->displayed++ < j.first || p->submitted >= j.count) return 1;
    if (p->submitted - p->written == QUEUE && !consume(p)) return 0;

    Slot &s = p->slots[p->submitted % QUEUE];
    CUVIDPROCPARAMS params = {};
    params.progressive_frame = 1;
    params.unpaired_field = 1;
    unsigned pitch = 0;
    DRIVER(p->dec->cuvidMapVideoFrame(p->decoder, pic->picture_index, &p->source, &pitch, &params));
    CHECK(pitch >= (unsigned)(j.width * (j.depth == 10 ? 2 : 1)) && pitch <= 65536);
    CUVIDGETDECODESTATUS status = {};
    DRIVER(p->dec->cuvidGetDecodeStatus(p->decoder, pic->picture_index, &status));
    CHECK(status.decodeStatus == cuvidDecodeStatus_Success);

    int outPitch = (int)s.pitch;
    void *args[] = { &p->source, &s.image, &p->tables, &j.width, &j.height, &pitch, &j.height,
                     &j.outWidth, &j.outHeight, &outPitch, &j.turn, &j.matrix, &j.depth, &p->overlay };
    DRIVER(p->cu->cuLaunchKernel(p->kernel, (j.outWidth + 31) / 32, (j.outHeight + 31) / 32,
                                1, 16, 16, 1, 0, NULL, args, NULL));
    // Do not return NVDEC's source to its pool until the kernel has consumed
    // the last texel. NVENC still owns its preceding slots in parallel.
    DRIVER(p->cu->cuStreamSynchronize(NULL));
    DRIVER(p->dec->cuvidUnmapVideoFrame(p->decoder, p->source));
    p->source = 0;
    return submit(p, s);
}

// Some parser/driver pairs keep invoking display callbacks after one has
// failed. Never fill a missing frame with the next picture or accept a
// partial output just because cuvidParseVideoData itself returned success.
template<class T, int (CUDAAPI *callback)(void *, T *)>
static int CUDAAPI checked(void *opaque, T *info) {
    Pipeline *p = (Pipeline *)opaque;
    if (p->failed) return 0;
    const int result = callback(opaque, info);
    p->failed = !result;
    return result;
}

static int initialize(Pipeline *p, const char *kernel) {
    DRIVER(cuda_load_functions(&p->cu, NULL));
    DRIVER(cuvid_load_functions(&p->dec, NULL));
    DRIVER(nvenc_load_functions(&p->api, NULL));
    DRIVER(p->cu->cuInit(0));
    CUdevice device;
    DRIVER(p->cu->cuDeviceGet(&device, 0));
    DRIVER(p->cu->cuCtxCreate(&p->context, 0, device));
    DRIVER(p->cu->cuModuleLoadData(&p->module, grade_ptx));
    DRIVER(p->cu->cuModuleGetFunction(&p->kernel, p->module, kernel));
    return 1;
}

static int finish(Pipeline *p) {
    CHECK(p->submitted == p->job.count);
    NV_ENC_PIC_PARAMS end = {};
    end.version = NV_ENC_PIC_PARAMS_VER;
    end.encodePicFlags = NV_ENC_PIC_FLAG_EOS;
    p->flushing = true;
    DRIVER(p->nv.nvEncEncodePicture(p->encoder, &end));
    p->available = p->submitted;
    while (p->written < p->submitted) if (!consume(p)) return 0;
    CHECK(!fflush(p->output));
    return 1;
}

static int run(Pipeline *p, const wchar_t *tablePath, const wchar_t *overlayPath) {
    if (!initialize(p, "gradeFrame")) return 0;
    FILE *tables = _wfopen(tablePath, L"rb");
    CHECK(tables);
    const int valid = upload(p, tables);
    fclose(tables);
    if (!valid || (overlayPath && !uploadOverlay(p, overlayPath)) || !openEncoder(p)) return 0;

    CUVIDPARSERPARAMS parser = {};
    parser.CodecType = p->job.codec;
    parser.ulMaxNumDecodeSurfaces = 1; // The first sequence callback supplies the actual DPB size.
    parser.ulMaxDisplayDelay = 2;
    parser.pUserData = p;
    parser.pfnSequenceCallback = checked<CUVIDEOFORMAT, sequence>;
    parser.pfnDecodePicture = checked<CUVIDPICPARAMS, picture>;
    parser.pfnDisplayPicture = checked<CUVIDPARSERDISPINFO, display>;
    DRIVER(p->dec->cuvidCreateVideoParser(&p->parser, &parser));
    static unsigned char bytes[256 * 1024];
    for (;;) {
        size_t n = fread(bytes, 1, sizeof(bytes), p->input);
        if (!n) break;
        // The demuxer may have supplied extra reference pictures for the
        // selected range. Drain its pipe even after getting the final frame.
        if (p->submitted == p->job.count) continue;
        CUVIDSOURCEDATAPACKET packet = {};
        packet.payload = bytes;
        packet.payload_size = (unsigned long)n;
        DRIVER(p->dec->cuvidParseVideoData(p->parser, &packet));
        if (p->failed) return 0;
    }
    CHECK(!ferror(p->input));
    if (p->submitted < p->job.count) {
        CUVIDSOURCEDATAPACKET end = {};
        end.flags = CUVID_PKT_ENDOFSTREAM;
        DRIVER(p->dec->cuvidParseVideoData(p->parser, &end));
        if (p->failed) return 0;
    }
    return finish(p);
}

#include "composite.h"

static void release(Pipeline *p) {
    if (p->parser) p->dec->cuvidDestroyVideoParser(p->parser);
    if (p->source) p->dec->cuvidUnmapVideoFrame(p->decoder, p->source);
    if (p->decoder) p->dec->cuvidDestroyDecoder(p->decoder);
    // Malformed input or cancellation can strand a group of B pictures in
    // the encoder. Drain references before unmapping or freeing their slots.
    if (p->composition && p->encoder && !p->flushing && p->written < p->submitted) {
        NV_ENC_PIC_PARAMS end = {};
        end.version = NV_ENC_PIC_PARAMS_VER;
        end.encodePicFlags = NV_ENC_PIC_FLAG_EOS;
        if (p->nv.nvEncEncodePicture(p->encoder,&end) == NV_ENC_SUCCESS) {
            for (int i=p->written; i<p->submitted; ++i) {
                Slot &s = p->slots[i%p->capacity()];
                if (!s.mapped) continue;
                NV_ENC_LOCK_BITSTREAM lock = {};
                lock.version = NV_ENC_LOCK_BITSTREAM_VER;
                lock.outputBitstream = s.stream;
                if (p->nv.nvEncLockBitstream(p->encoder,&lock) == NV_ENC_SUCCESS)
                    p->nv.nvEncUnlockBitstream(p->encoder,s.stream);
            }
        }
    }
    for (Slot &s : p->slots) {
        if (s.mapped) p->nv.nvEncUnmapInputResource(p->encoder, s.mapped);
        if (s.stream) p->nv.nvEncDestroyBitstreamBuffer(p->encoder, s.stream);
        if (s.resource) p->nv.nvEncUnregisterResource(p->encoder, s.resource);
        if (s.image) p->cu->cuMemFree(s.image);
    }
    if (p->encoder) p->nv.nvEncDestroyEncoder(p->encoder);
    if (p->overlay) p->cu->cuMemFree(p->overlay);
    if (p->tables) p->cu->cuMemFree(p->tables);
    if (p->module) p->cu->cuModuleUnload(p->module);
    if (p->context) p->cu->cuCtxDestroy(p->context);
    nvenc_free_functions(&p->api);
    cuvid_free_functions(&p->dec);
    cuda_free_functions(&p->cu);
}

int wmain(int argc, wchar_t **argv) {
    Pipeline p = {};
    p.hlg = argc >= 19 && !wcscmp(argv[3], L"--hlg-v2");
    p.layered = p.hlg || (argc >= 19 && !wcscmp(argv[3], L"--layers-v2"));
    const bool compose = argc >= 19 && argc <= 50 && (p.layered || !wcscmp(argv[3], L"--composite-v1"));
    if (!parse(&p.job, compose ? 18 : argc, argv)) return 1;
    const bool inPipe = !wcscmp(argv[1], L"-"), outPipe = !wcscmp(argv[2], L"-");
    if ((inPipe && _setmode(_fileno(stdin), _O_BINARY) == -1) ||
        (outPipe && _setmode(_fileno(stdout), _O_BINARY) == -1)) return 1;
    p.input = inPipe ? stdin : _wfopen(argv[1], L"rb");
    if (!p.input) return 1;
    p.output = outPipe ? stdout : _wfopen(argv[2], L"wb");
    p.progress = outPipe ? stderr : stdout;
    int ok = p.output && (compose ? composeWindows(&p, argc-18, argv+18)
                                  : run(&p, argv[3], argc == 19 ? argv[18] : NULL));
    release(&p);
    if (!inPipe) fclose(p.input);
    if (!outPipe && p.output && fclose(p.output)) ok = 0;
    return ok ? 0 : 1;
}
