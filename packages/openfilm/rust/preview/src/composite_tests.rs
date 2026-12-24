//! $env:OPENFILM_SIX_HDR_PROJECT=(Resolve-Path 'path/to/project').Path
//! cargo test --locked composite::tests::original_six -- --ignored --nocapture
//! Requires the six original cam01.mov … cam06.mov files in project/assets.
//! Readback and FFmpeg are strictly test-only.
use super::*;
use crate::decoder::Decoder;
use std::{path::Path, process::Command};

#[test]
fn constant_uploads_are_bit_exact_and_local_to_the_buffer() {
    let mut first = UploadedConstants::default();
    let mut second = UploadedConstants::default();
    let mut words = [0.0; WORDS];
    let mut uploads = 0;
    first.update(words, |_| uploads += 1);
    first.update(words, |_| panic!("unchanged buffer"));
    second.update(words, |_| uploads += 1);
    assert_eq!(uploads, 2);
    // A float equality check would miss all these one-word changes.
    for i in 0..WORDS {
        words[i] = -0.0;
        first.update(words, |bits| {
            assert_eq!(*bits, words.map(f32::to_bits));
            uploads += 1;
        });
        first.update(words, |_| panic!("unchanged buffer"));
    }
    assert_eq!(uploads, 2 + WORDS);
    second.update([0.0; WORDS], |_| panic!("unrelated buffer changed"));
    first.update([0.0; WORDS], |_| uploads += 1);
    assert_eq!(uploads, 3 + WORDS);
}

#[test]
fn completed_final_fence_skips_event_only_for_its_exact_serial() {
    for (serial, done) in [(7, 7), (7, 8), (7, u64::MAX), (u64::MAX, u64::MAX)] {
        let mut batch = Batch::Sealed;
        let result = batch.wait_for_serial(
            serial,
            || done,
            || panic!("armed an already complete fence"),
            || panic!("waited without an event"),
        );
        assert_eq!(result.is_ok(), done == serial && done != u64::MAX);
        assert!(batch == Batch::Sealed);
    }
}

#[test]
fn timed_out_event_must_be_consumed_before_another_batch() -> Result<()> {
    let mut batch = Batch::Sealed;
    let failure = batch.wait_for_serial(9, || 8, || Ok(()), || false);
    assert_eq!(failure.unwrap_err().code(), DXGI_ERROR_WAIT_TIMEOUT);
    assert!(batch == Batch::Waiting);

    // The original signal arrived after the timeout. Skipping the wait
    // now would leave the auto-reset event set for the next serial.
    let consumed = std::cell::Cell::new(false);
    batch.wait_for_serial(
        9,
        || {
            assert!(consumed.get());
            9
        },
        || panic!("rearmed the original event"),
        || {
            consumed.set(true);
            true
        },
    )?;
    assert!(consumed.get() && batch == Batch::Sealed);
    let stale = batch.wait_for_serial(10, || 9, || Ok(()), || true);
    assert_eq!(stale.unwrap_err().code(), E_FAIL);
    assert!(batch == Batch::Sealed);
    let rejected = batch.wait_for_serial(11, || 9, || Err(E_POINTER.into()), || panic!("unarmed"));
    assert_eq!(rejected.unwrap_err().code(), E_POINTER);
    assert!(batch == Batch::Sealed);
    Ok(())
}

// Snapshot of the six-camera scene at frame zero, indexed by source.
// Each row contains the first three rows of the CSS affine color matrix.
#[rustfmt::skip]
const MATRICES: [[f32; 12]; 6] = [
    [1.1918175, -0.10049754, -0.010120032, -0.03, -0.029938428, 1.1212585, -0.010120032, -0.03, -0.029938428, -0.10049754, 1.211636, -0.03],
    [1.2429771, -0.016022353, -0.17695475, -0.025, -0.06718816, 1.0817842, 0.035403926, -0.025, 0.09589488, -0.26678446, 1.2208896, -0.025],
    [1.0250971, 0.053549115, 0.020746306, -0.025, 0.032030657, 1.0278933, 0.017650485, -0.025, 0.020679317, 0.018905414, 0.99877596, -0.025],
    [0.93770736, 0.0888459, 0.00894672, -0.045, 0.02646738, 1.000086, 0.00894672, -0.045, 0.02646738, 0.0888459, 0.9201867, -0.045],
    [1.103863, -0.08031102, 0.11044801, -0.042, 0.018273737, 1.1488245, -0.033098206, -0.042, -0.09196407, 0.089194424, 1.1367697, -0.042],
    [0.86397696, 0.26433793, 0.02668512, -0.0525, 0.07857696, 1.0497379, 0.02668512, -0.0525, 0.07857696, 0.26433793, 0.8120851, -0.0525],
];

fn scene() -> [Layer; 6] {
    std::array::from_fn(|i| {
        let lane = 5 - i;
        let mut a = [0.; 64];
        a[0] = (lane % 3) as f32 * 1280. - 96.;
        a[1] = (lane / 3) as f32 * 1080. - 64.;
        a[2..8].copy_from_slice(&[1472., 1208., 0.5, 0.17, 90., 1.]);
        a[8..20].copy_from_slice(&MATRICES[lane]);
        a[23] = 1.;
        a[60] = lane as f32;
        match lane {
            0 => {
                a[26] = 2.;
                a[27] = 4.;
                a[44..52].copy_from_slice(&[0., 0., 1., 0., 0.91, 1., 0., 1.]);
            }
            1 => {
                a[25] = 1.;
                a[28..40].copy_from_slice(&[0., 0.5, 1., 0.5, 0., 0.11, 0.89, 1., 0., 1., 1., 0.]);
            }
            2 => {
                a[26] = 1.;
                a[40..44].copy_from_slice(&[0.5, 0.4, 0.67, 0.75]);
            }
            3 => a[24] = 1.,
            4 => {
                a[25] = 2.;
                let r = std::f32::consts::FRAC_1_SQRT_2;
                a[28..40].copy_from_slice(&[0.5, 0.5, r, r, 0., 0.61, 0.98, 1., 1., 1., 0., 0.]);
            }
            _ => {}
        }
        Layer::new(a).unwrap()
    })
}

#[test]
fn reject_malformed_uniforms() {
    let layers = scene();
    for (layer, index, invalid) in [
        (0, 1, f32::NAN),
        (0, 2, 0.),
        (0, 6, 45.),
        (0, 7, 1.1),
        (0, 8, f32::INFINITY),
        (0, 20, 1.),
        (1, 30, 0.),
        (3, 42, -1.),
        (4, 33, 0.),
        (4, 30, 0.),
        (5, 27, 9.),
        (0, 60, 6.),
        (0, 60, 1.5),
        (0, 61, 1.),
        (0, 63, 2.),
    ] {
        let mut data = layers[layer].0;
        data[index] = invalid;
        assert!(
            Layer::new(data).is_err(),
            "index {index} accepted {invalid}"
        );
    }
    assert!(layers[0].validate(5).is_err());
    let constants = layers[0].constants(false);
    let visible = 1208. / (1472. * 3840. / 2160.);
    assert!((constants[7] - visible).abs() < 1e-6);
    assert!((constants[5] - 0.17 * (1. - visible)).abs() < 1e-6);
    // At a 17% crop the negative offset lands exactly on a half-pixel
    // LayoutUnit boundary. Rounding towards -infinity shifts the picture.
    let css = layers[0].constants(true);
    assert!((css[5] - 239.).abs() < 1e-6);
    assert!((css[7] - 2617.).abs() < 1e-6);
}

// Consumer opens the same NT handle as Electron on its own D3D11 device.
fn received(surface: &mut Surface) -> Result<Vec<u16>> {
    let consumer = Gpu::new()?;
    let handle = HANDLE(surface.share(std::process::id())? as usize as _);
    let device: ID3D11Device1 = consumer.device.cast()?;
    let shared: ID3D11Texture2D = unsafe { device.OpenSharedResource1(handle)? };
    let mut desc = D3D11_TEXTURE2D_DESC::default();
    unsafe { shared.GetDesc(&mut desc) };
    assert_eq!(
        (desc.Width, desc.Height, desc.Format),
        (WIDTH, HEIGHT, DXGI_FORMAT_R16G16B16A16_FLOAT)
    );
    assert_eq!(
        desc.MiscFlags & D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX.0 as u32,
        0
    );
    desc.Usage = D3D11_USAGE_STAGING;
    desc.BindFlags = 0;
    desc.MiscFlags = 0;
    desc.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
    let staging = consumer.texture(&desc)?;
    let ctx = &consumer.context;
    let mut map = D3D11_MAPPED_SUBRESOURCE::default();
    let stride = WIDTH as usize * 4;
    let mut output = Vec::with_capacity(stride * HEIGHT as usize);
    unsafe {
        ctx.CopyResource(&staging, &shared);
        ctx.Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut map))?;
        if !map.pData.is_null() && map.RowPitch >= WIDTH * 8 {
            for row in 0..HEIGHT as usize {
                let ptr = map.pData.cast::<u8>().add(row * map.RowPitch as usize);
                output.extend_from_slice(std::slice::from_raw_parts(ptr.cast::<u16>(), stride));
            }
        }
        ctx.Unmap(&staging, 0);
    }
    assert_eq!(output.len(), stride * HEIGHT as usize);
    Ok(output)
}

fn half(h: u16) -> f64 {
    let e = ((h >> 10) & 31) as i32;
    let m = (h & 1023) as f64;
    let sign = if h & 32768 == 0 { 1. } else { -1. };
    assert_ne!(e, 31, "unexpected NaN or infinity");
    sign * if e == 0 {
        m * 2f64.powi(-24)
    } else {
        (1. + m / 1024.) * 2f64.powi(e - 15)
    }
}

fn first_frame(path: &Path, software: bool) -> Vec<u8> {
    let mut ffmpeg = Command::new("ffmpeg");
    ffmpeg
        .args([
            "-nostdin",
            "-v",
            "error",
            "-hwaccel",
            "none",
            "-noautorotate",
            "-i",
        ])
        .arg(path)
        .args(["-map", "0:v:0", "-frames:v", "1"]);
    if software {
        ffmpeg.args(["-pix_fmt", "p010le", "-f", "rawvideo"]);
    } else {
        ffmpeg.args(["-c:v", "copy", "-bsf:v", "hevc_mp4toannexb", "-f", "hevc"]);
    }
    let output = ffmpeg.arg("pipe:1").output().expect("run FFmpeg");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    if software {
        assert_eq!(output.stdout.len(), (WIDTH * HEIGHT * 3) as usize);
    }
    output.stdout
}

fn code(image: &[u8], u: f64, v: f64, component: usize) -> f64 {
    let pitch = WIDTH as usize;
    let step = if component == 0 { 1 } else { 2 };
    let start = if component == 0 {
        0
    } else {
        pitch * HEIGHT as usize + component - 1
    };
    let pos = |p: f64, size: usize| {
        let x = (p * size as f64 - 0.5).clamp(0., (size - 1) as f64);
        let i = x as usize;
        (i, (i + 1).min(size - 1), x.fract())
    };
    // All six MOVs declare left-sited 4:2:0 chroma.
    let u = if component == 0 {
        u
    } else {
        u + 0.5 / WIDTH as f64
    };
    let (x0, x1, tx) = pos(u, pitch / step);
    let (y0, y1, ty) = pos(v, HEIGHT as usize / step);
    let read = |x, y| {
        let i: usize = 2 * (start + y * pitch + x * step);
        (u16::from_le_bytes([image[i], image[i + 1]]) >> 6) as f64
    };
    let row = |y| read(x0, y) * (1. - tx) + read(x1, y) * tx;
    row(y0) * (1. - ty) + row(y1) * ty
}

// Independent f64 reference. Evaluate both axes of the reference-white
// curve by subdivision, without the shader's quadratic inversion.
const HEADROOM: f64 = 1000. / 203.;
fn gain(peak: f64, inverse: bool) -> f64 {
    let (lo, hi) = if inverse { (0.5, 1.) } else { (1., HEADROOM) };
    if peak <= lo {
        return if inverse { 2. } else { 0.5 };
    }
    if peak >= hi {
        return if inverse { HEADROOM } else { 1. / HEADROOM };
    }
    let (mut a, mut b) = (0., 1.);
    let mut ratio = 1.;
    for _ in 0..48 {
        let t = (a + b) * 0.5;
        let u = 1. - t;
        let x = u * u + 2. * u * t * 1.65 + t * t * HEADROOM;
        let y = u * u * 0.5 + 2. * u * t * 0.825 + t * t;
        let (input, output) = if inverse { (y, x) } else { (x, y) };
        ratio = output / input;
        if input < peak { a = t } else { b = t }
    }
    ratio
}

fn luminance(rgb: [f64; 3]) -> f64 {
    let [r, g, b] = rgb.map(f64::abs);
    0.2627 * r + 0.678 * g + 0.0593 * b
}

fn to_css(code: [f64; 3]) -> [f64; 3] {
    let scene = code.map(|c| {
        let v = c.abs();
        c.signum()
            * if v <= 0.5 {
                v * v / 3.
            } else {
                (((v - 0.55991073) / 0.17883277).exp() + 0.28466892) / 12.
            }
    });
    let s = HEADROOM * luminance(scene).powf(0.2);
    let k = s * gain(scene.into_iter().fold(0., f64::max) * s, false);
    let [r, g, b] = scene.map(|c| c * k);
    [
        1.660491002108436 * r - 0.587641138788549 * g - 0.072849863319885 * b,
        -0.124550474521591 * r + 1.13289989712596 * g - 0.00834942260437 * b,
        -0.018150763354905 * r - 0.100578898008007 * g + 1.11872966136291 * b,
    ]
    .map(|v| {
        v.signum()
            * if v.abs() <= 0.0031308 {
                12.92 * v.abs()
            } else {
                1.055 * v.abs().powf(1. / 2.4) - 0.055
            }
    })
}

fn from_css(rgb: [f64; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|v| {
        v.signum()
            * if v.abs() <= 0.04045 {
                v.abs() / 12.92
            } else {
                ((v.abs() + 0.055) / 1.055).powf(2.4)
            }
    });
    let [r, g, b] =
        if 0.21263897797222311 * r + 0.7151702312001507 * g + 0.0721907908276263 * b <= 0. {
            [r.max(0.), g.max(0.), b.max(0.)]
        } else {
            [r, g, b]
        };
    let mut hdr = [
        0.627403895934699 * r + 0.329283038377883 * g + 0.043313065687418 * b,
        0.069097289358232 * r + 0.919540395075459 * g + 0.011362315566309 * b,
        0.01639143887515 * r + 0.088013307877226 * g + 0.895595253247624 * b,
    ];
    let scale = gain(hdr.into_iter().fold(0., f64::max), true) / HEADROOM;
    hdr = hdr.map(|v| scale * v);
    let scene_y = luminance(hdr).powf(1. / 1.2);
    hdr.map(|v| {
        let x = v.abs() / scene_y.max(1e-24).powf(0.2);
        v.signum()
            * if x <= 1. / 12. {
                (3. * x).sqrt()
            } else {
                0.17883277 * (12. * x - 0.28466892).ln() + 0.55991073
            }
    })
}

#[test]
fn extended_css_roundtrip() {
    assert_eq!(from_css([-0.02, -0.03, -0.01]), [0.; 3]);
    assert_eq!(from_css([0.08, -0.09, -0.09]), from_css([0.08, 0., 0.]));
    for x in [
        [0.; 3],
        [0.75; 3],
        [1.2, 1.1, 1.05],
        [0.95, -0.1, 0.2],
        [0.01, 0.01, -0.02],
    ] {
        let roundtrip = from_css(to_css(x));
        for (a, b) in x.into_iter().zip(roundtrip) {
            assert!((a - b).abs() < 1e-6, "{a} vs {b}");
        }
    }
}

// Independent double-precision evaluation of this fixture, including its
// sloping polygon edge, ellipse coverage and both CSS gradients.
fn reference(images: &[Vec<u8>], x: usize, y: usize, css: bool) -> [f64; 3] {
    let mut rgb = [0.; 3];
    let sat = |v: f64| v.clamp(0., 1.);
    for lane in (0..6).rev() {
        let px = (x as f64 + 0.5 + 96. - (lane % 3) as f64 * 1280.) / 1472.;
        let py = (y as f64 + 0.5 + 64. - (lane / 3) as f64 * 1080.) / 1208.;
        if !(0.0..1.0).contains(&px) || !(0.0..1.0).contains(&py) {
            continue;
        }
        let alpha = match lane {
            0 => sat(0.5 + (1. - 0.09 * py - px) * 1472. / 1f64.hypot(0.09 * 1472. / 1208.)),
            1 => sat(px.min(1. - px) / 0.11),
            2 => {
                let ax = (px - 0.5) / 0.67;
                let ay = (py - 0.4) / 0.75;
                let d = ax.hypot(ay);
                if d == 0. {
                    1.
                } else {
                    sat(0.5 + (1. - d) * d / (ax / (1472. * 0.67)).hypot(ay / (1208. * 0.75)))
                }
            }
            4 => 1. - sat(((px - 0.5).hypot(py - 0.5) * std::f64::consts::SQRT_2 - 0.61) / 0.37),
            _ => 1.,
        };
        let u = if css {
            // Blink snaps the 17% crop at 1:1 to 239 px in a 2617 px
            // video box. The source HLG path retains the continuous crop.
            (py * 1208. + 239.) / 2617.
        } else {
            let full = 1472. * 3840. / 2160.;
            (py * 1208. + (full - 1208.) * 0.17) / full
        };
        let read = |component| code(&images[lane], u, 1. - px, component);
        let luma = (read(0) - 64.) / 876.;
        let cb = (read(1) - 512.) / 896.;
        let cr = (read(2) - 512.) / 896.;
        let r = luma + 1.4746 * cr;
        let b = luma + 1.8814 * cb;
        let g = (luma - 0.2627 * r - 0.0593 * b) / 0.6780;
        let [r, g, b] = if css { to_css([r, g, b]) } else { [r, g, b] };
        for (out, row) in rgb.iter_mut().zip(MATRICES[lane].as_chunks::<4>().0) {
            let [mr, mg, mb, k] = row.map(f64::from);
            let c = mr * r + mg * g + mb * b + k;
            let blend = if lane == 3 {
                1. - (1. - c) * (1. - *out)
            } else {
                c
            };
            *out += alpha * (blend - *out);
        }
    }
    if css { from_css(rgb) } else { rgb }
}

#[test]
#[ignore = "requires Windows HEVC hardware, six original MOVs and FFmpeg"]
fn original_six() -> Result<()> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT")
        .expect("Set OPENFILM_SIX_HDR_PROJECT to the six-camera project directory");
    let gpu = Gpu::new()?;
    let mut comp = Compositor::new(&gpu)?;
    let layers = scene();
    let mut inputs = Vec::new();
    let mut decoders = Vec::new();
    let mut images = Vec::new();
    for i in 1..=6 {
        let path = Path::new(&root).join(format!("assets/cam{i:02}.mov"));
        let mut decoder = Decoder::new(&gpu.device, WIDTH, HEIGHT)?;
        let packet = first_frame(&path, false);
        inputs.push((decoder.decode(&[(0, &packet)], 0)?, decoder.views(true)));
        decoders.push(decoder);
        images.push(first_frame(&path, true));
    }
    let mut slot = None;
    assert!(
        comp.render(&gpu, &inputs, &[layers[0]; 6], &mut slot)
            .is_err()
    );
    let mut misplaced = layers;
    misplaced[1].0[63] = 1.;
    assert!(comp.render(&gpu, &inputs, &misplaced, &mut slot).is_err());
    for css in [false, true] {
        let mut layers = layers;
        layers[0].0[63] = if css { 1. } else { 0. };
        comp.render(&gpu, &inputs, &layers, &mut slot)?;
        eprintln!(
            "GPU scratch lanes={}",
            comp.temporary.iter().flatten().count()
        );
        let output = received(slot.as_mut().unwrap())?;
        assert!(comp.render(&gpu, &inputs, &layers, &mut slot).is_err());
        slot.as_mut().unwrap().release()?;
        let mut errors = Vec::new();
        let mut above = 0;
        for y in (0..HEIGHT as usize).step_by(7) {
            for x in (0..WIDTH as usize).step_by(7) {
                let pixel = 4 * (x + y * WIDTH as usize);
                assert_eq!(output[pixel + 3], 0x3c00);
                let cpu = reference(&images, x, y, css);
                for c in 0..3 {
                    let gpu = half(output[pixel + c]);
                    let error = (gpu - cpu[c]).abs();
                    if gpu > 1. {
                        above += 1;
                    }
                    assert!(error.is_finite(), "invalid channel at ({x}, {y})");
                    errors.push(error);
                }
            }
        }
        errors.sort_unstable_by(f64::total_cmp);
        let n = errors.len();
        let over = errors.iter().filter(|&&e| e > 1. / 1023.).count();
        eprintln!(
            "HLG css={css} RGB samples={n} p50={} p95={} p99={} max={} superwhite={above} over_1_1023={over}",
            errors[n / 2],
            errors[95 * n / 100],
            errors[99 * n / 100],
            errors[n - 1]
        );
        assert_eq!(over, 0);
        assert!(above > 0, "highlight clipping");
    }
    // Only each corresponding live decoder may keep its own ring.
    for (decoder, (_, views)) in decoders.iter_mut().zip(inputs) {
        let ring = Arc::downgrade(&views.unwrap().0);
        assert!(ring.upgrade().is_some());
        assert!(decoder.views(false).is_none());
        assert!(ring.upgrade().is_none());
    }
    Ok(())
}

#[test]
#[ignore = "requires Windows hardware with shader-readable P010"]
fn plane_views_follow_texture_identity_and_abandon_churning_pools() -> Result<()> {
    let gpu = Gpu::new()?;
    let create = || {
        gpu.texture(&D3D11_TEXTURE2D_DESC {
            Width: 128,
            Height: 128,
            MipLevels: 1,
            ArraySize: 1,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Format: DXGI_FORMAT_P010,
            BindFlags: D3D11_BIND_SHADER_RESOURCE.0 as u32,
            ..Default::default()
        })
    };
    let ample = || Some(4 << 30);
    let cache = DecoderViews::default();
    let first = create()?;
    let pair = cache.direct(&gpu, &first, ample)?;
    assert_eq!(
        pair,
        cache.direct(&gpu, &first, || panic!("expected a hit"))?
    );
    for _ in 0..9 {
        assert_ne!(pair, cache.direct(&gpu, &create()?, ample)?);
    }
    assert_eq!(cache.0.lock().unwrap().entries.len(), 10);
    cache.direct(&gpu, &create()?, ample)?;
    cache.direct(&gpu, &first, || panic!("disabled"))?;
    assert!(cache.0.lock().unwrap().entries.is_empty());
    for pressure in [None, Some(0)] {
        let cache = DecoderViews::default();
        cache.direct(&gpu, &first, ample)?;
        cache.direct(&gpu, &create()?, || pressure)?;
        assert!(cache.0.lock().unwrap().entries.is_empty());
    }
    // Simulate a stream change while the previous callback is creating
    // a view. The view remains usable but the old ring stays empty.
    let cache = DecoderViews::default();
    cache.direct(&gpu, &first, ample)?;
    let pending = cache.clone();
    pending.direct(&gpu, &create()?, || {
        assert!(cache.0.try_lock().is_ok());
        cache.invalidate();
        ample()
    })?;
    pending.direct(&gpu, &first, || panic!("retired ring reactivated"))?;
    assert!(pending.0.lock().unwrap().entries.is_empty());
    Ok(())
}

#[test]
#[ignore = "requires Windows hardware with P010 arrays and shared NT handles"]
fn padded_array_direct_and_copy() -> Result<()> {
    let gpu = Gpu::new()?;
    let mut comp = Compositor::new(&gpu)?;
    let mut layer = [0.; 64];
    layer[2] = WIDTH as f32;
    layer[3] = HEIGHT as f32;
    layer[7] = 0.75;
    // Limited-range Y=940 becomes white. Double brightness with 75%
    // opacity over black should yield 1.5 even for the final visible row.
    layer[8] = 2.;
    layer[13] = 2.;
    layer[18] = 2.;
    layer[23] = 1.;
    let layers = [Layer::new(layer)?];
    let pitch = WIDTH as usize;
    let uv = pitch * (HEIGHT as usize + 16);
    let visible = pitch * HEIGHT as usize;
    let mut superwhite = vec![0u16; uv * 3 / 2];
    superwhite[..visible].fill(1000 << 6);
    superwhite[uv..uv + visible / 2].fill(512 << 6);
    let mut white = superwhite.clone();
    white[..visible].fill(940 << 6);
    white[uv..uv + visible / 2].fill(512 << 6);
    let slices = [&superwhite, &white].map(|words| D3D11_SUBRESOURCE_DATA {
        pSysMem: words.as_ptr().cast(),
        SysMemPitch: WIDTH * 2,
        SysMemSlicePitch: words.len() as u32 * 2,
    });
    let mut slot = None;
    for bind in [0, D3D11_BIND_SHADER_RESOURCE.0 as u32] {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: WIDTH,
            Height: HEIGHT + 16,
            MipLevels: 1,
            ArraySize: 2,
            SampleDesc: DXGI_SAMPLE_DESC {
                Count: 1,
                Quality: 0,
            },
            Format: DXGI_FORMAT_P010,
            BindFlags: bind,
            ..Default::default()
        };
        let mut source = None;
        unsafe {
            gpu.device
                .CreateTexture2D(&desc, Some(slices.as_ptr()), Some(&mut source))?
        };
        let source = source.unwrap();
        let inputs = [((source.clone(), 1), Some(DecoderViews::default()))];
        let invalid = [((source.clone(), 2), Some(DecoderViews::default()))];
        let before = comp.serial;
        let mut other = None;
        comp.queue(&gpu, &inputs, &layers, &mut slot)?;
        assert!(comp.queue(&gpu, &invalid, &layers, &mut other).is_err());
        assert!(comp.batch == Batch::Idle);
        assert_eq!(comp.serial, before + 1);
        assert_eq!(unsafe { comp.fence.GetCompletedValue() }, comp.serial);

        // Multiple dispatches can reuse the constant buffer and the
        // per-lane fallback. Each output must see its own constants.
        let mut dim = layers;
        dim[0].0[7] = 0.25;
        comp.queue(&gpu, &inputs, &layers, &mut slot)?;
        comp.queue(&gpu, &inputs, &dim, &mut other)?;
        assert_eq!(comp.serial, before + 1);
        comp.finish(&gpu)?;
        comp.finish(&gpu)?;
        assert!(
            inputs[0]
                .1
                .as_ref()
                .unwrap()
                .0
                .lock()
                .unwrap()
                .entries
                .is_empty()
        );
        assert_eq!(comp.serial, before + 2);
        let second = received(other.as_mut().unwrap())?;
        assert_eq!(&second[..4], &[0x3800, 0x3800, 0x3800, 0x3c00]);
        other.as_mut().unwrap().release()?;
        drop(second);
        drop(other);
        assert_eq!(comp.temporary[0].is_some(), bind == 0);
        let output = received(slot.as_mut().unwrap())?;
        assert!(gpu.copy(&source, 1, &mut slot).is_err());
        slot.as_mut().unwrap().release()?;
        for i in [0, visible / 2, visible - 1] {
            assert_eq!(&output[i * 4..i * 4 + 4], &[0x3e00, 0x3e00, 0x3e00, 0x3c00]);
        }
        // An identity desktop CSS pass must return the above-range
        // HLG signal, even though the final SDR monitor cannot show it.
        let mut identity = layers;
        for index in [7, 8, 13, 18, 63] {
            identity[0].0[index] = 1.;
        }
        comp.queue(
            &gpu,
            &[((source.clone(), 0), inputs[0].1.clone())],
            &identity,
            &mut slot,
        )?;
        let target = comp.checkpoint()?;
        comp.finish(&gpu)?;
        // A delayed publisher sees the final fence's higher serial.
        target.wait()?;
        let hdr = received(slot.as_mut().unwrap())?;
        slot.as_mut().unwrap().release()?;
        for value in &hdr[..3] {
            assert!((half(*value) - (1000. - 64.) / 876.).abs() < 1. / 2048.);
        }
        // A colour filter below black must not turn dark red into cyan
        // on a desktop whose HLG OOTF multiplies by the luminance sign.
        let mut red = identity;
        red[0].0[8..20].fill(0.);
        red[0].0[11] = 0.08;
        red[0].0[15] = -0.09;
        red[0].0[19] = -0.09;
        comp.render(&gpu, &inputs, &red, &mut slot)?;
        let dark = received(slot.as_mut().unwrap())?;
        slot.as_mut().unwrap().release()?;
        let shown = to_css([half(dark[0]), half(dark[1]), half(dark[2])]);
        assert!((shown[0] - 0.08).abs() < 1. / 1023.);
        assert!(shown[1].abs() < 1. / 1023. && shown[2].abs() < 1. / 1023.);
        gpu.copy(&source, 1, &mut slot)?;
    }
    Ok(())
}
