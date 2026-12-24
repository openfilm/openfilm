//! GPU-only six-layer HLG compositor. No source text, paths or GPU handles
//! are accepted from a project. The shader is compiled by Cargo's build script.
use crate::decoder::Picture;
use crate::gpu::{Gpu, HEIGHT, Surface, WIDTH};
use std::sync::{Arc, Mutex};
use windows::{
    Win32::{
        Foundation::{E_FAIL, E_INVALIDARG, E_POINTER, HANDLE, WAIT_OBJECT_0},
        Graphics::{
            Direct3D::D3D_SRV_DIMENSION_TEXTURE2DARRAY,
            Direct3D11::*,
            Dxgi::{Common::*, DXGI_ERROR_WAIT_TIMEOUT},
        },
        System::Threading::{CreateEventW, WaitForSingleObject},
    },
    core::{Error, Interface, Owned, PCWSTR, Result},
};

const LANES: usize = 6;
const DATA: usize = 64;
const WORDS: usize = DATA * LANES + 4;
const PROGRAM: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/composite.cso"));

/// Sixteen float4s: bounds, object position/rotation/opacity, RGB matrix,
/// blend/mask/clip/vertex count, gradient geometry/stops/alpha, ellipse,
/// eight xy vertices, input index, two reserved zeros and a first-row-only
/// flag for the desktop CSS working space.
#[derive(Clone, Copy, Debug)]
pub struct Layer(pub [f32; DATA]);

fn require(ok: bool) -> Result<()> {
    ok.then_some(()).ok_or_else(|| E_INVALIDARG.into())
}

impl Layer {
    pub fn new(values: [f32; DATA]) -> Result<Self> {
        let layer = Self(values);
        layer.validate(LANES)?;
        Ok(layer)
    }
    pub fn validate(&self, count: usize) -> Result<()> {
        let v = &self.0;
        let unit = |x: &f32| (0.0..=1.0).contains(x);
        let integer = |x: f32, maximum: usize| x >= 0.0 && x.fract() == 0.0 && x <= maximum as f32;
        require(
            (1..=LANES).contains(&count) && v.iter().all(|x| x.is_finite() && x.abs() <= 32768.0),
        )?;
        require(
            v[2..4].iter().all(|x| (1.0..=16384.0).contains(x))
                && v[4..6].iter().all(unit)
                && matches!(v[6], 0.0 | 90.0 | 180.0 | 270.0)
                && unit(&v[7])
                && v[8..20].iter().all(|x| x.abs() <= 16.0)
                && v[20..24] == [0., 0., 0., 1.],
        )?;
        require(
            integer(v[24], 1)
                && integer(v[25], 2)
                && integer(v[26], 2)
                && integer(v[27], 8)
                && v[28..60].iter().all(|x| x.abs() <= 8.0)
                && integer(v[60], count - 1)
                && v[61..63] == [0.; 2]
                && integer(v[63], 1),
        )?;
        if v[25] != 0.0 {
            require(
                v[32..40].iter().all(unit) && v[32..36].windows(2).all(|x| x[1] - x[0] >= 1e-6),
            )?;
            if v[25] == 1.0 {
                require((v[28] - v[30]).hypot(v[29] - v[31]) >= 1e-4)?;
            } else {
                require(v[30] >= 1e-4 && v[31] >= 1e-4)?;
            }
        }
        if v[26] == 1.0 {
            require(v[42] >= 1e-4 && v[43] >= 1e-4)?;
        }
        require(if v[26] == 2.0 {
            v[27] >= 3.0
        } else {
            v[27] == 0.0
        })
    }

    fn constants(&self, desktop_css: bool) -> [f32; DATA] {
        let mut v = self.0;
        let (w, h) = if matches!(v[6], 90.0 | 270.0) {
            (HEIGHT, WIDTH)
        } else {
            (WIDTH, HEIGHT)
        };
        let scale = (v[2] / w as f32).max(v[3] / h as f32);
        let axis = |extent: f32, full: f32, position: f32| {
            if !desktop_css {
                let visible = extent / full;
                return (position * (1. - visible), visible);
            }
            // Blink's object-fit length and percentage offsets are fixed
            // point LayoutUnits. LayoutVideo pre-rounds the size, then
            // VideoPainter snaps the origin separately (ties toward +inf).
            // Work at the backing texture's native pixel density.
            let layout = |v: f32| (v * 64.).trunc() / 64.;
            let size = layout(full);
            let origin = layout((layout(extent) - size) * position);
            let snapped = size.round().max(1.);
            (-(origin + 0.5).floor(), snapped)
        };
        let (x, sx) = axis(v[2], w as f32 * scale, v[4]);
        let (y, sy) = axis(v[3], h as f32 * scale, v[5]);
        let crop = [x, y, sx, sy];
        let source = [v[6], v[7], WIDTH as f32, HEIGHT as f32];
        v[4..8].copy_from_slice(&crop);
        v[60..].copy_from_slice(&source);
        v
    }
}

fn program(gpu: &Gpu) -> Result<ID3D11ComputeShader> {
    let mut shader = None;
    unsafe {
        gpu.device
            .CreateComputeShader(PROGRAM, None, Some(&mut shader))?;
    }
    shader.ok_or(E_POINTER.into())
}

type View = ID3D11ShaderResourceView;

// One bounded set per live MFT. These are views of the decoder's own
// texture ring, not copies or retained IMFSamples. The compositor fills
// the ring. Its decoder can retire it during an output format change.
#[derive(Default, Clone)]
pub struct DecoderViews(Arc<Mutex<ViewRing>>);
#[derive(Default)]
struct ViewRing {
    entries: Vec<PlaneViews>,
    disabled: bool,
}
pub type Source = (Picture, Option<DecoderViews>);

impl DecoderViews {
    // Replies already in the channel and the current job's callback
    // share this ring. Neither may refill it after a stream change.
    pub fn invalidate(&self) {
        let retired = {
            let mut ring = self.0.lock().unwrap_or_else(|e| e.into_inner());
            ring.disabled = true;
            std::mem::take(&mut ring.entries)
        };
        drop(retired);
    }

    fn direct(
        &self,
        gpu: &Gpu,
        src: &ID3D11Texture2D,
        headroom: impl FnOnce() -> Option<u64>,
    ) -> Result<[View; 2]> {
        // A decoder can recycle a texture with entirely different pixels.
        // A hit saves the view creation only. Dispatch still binds this
        // frame's pinned sample and fences it before returning the lease.
        // Do not hold the lock across DXGI queries or view creation.
        // The worker might be renegotiating on this same device.
        let full = if let Ok(ring) = self.0.lock()
            && !ring.disabled
        {
            if let Some(entry) = ring.entries.iter().find(|entry| &entry.image == src) {
                return Ok(entry.planes.clone());
            }
            ring.entries.len() >= 10
        } else {
            return planes(gpu, src, 0);
        };
        // The Windows HEVC MFT cycles through nine single-slice images
        // here. If we see churn or pressure, drop the entire set and use
        // ephemeral views until the next decoder or format change.
        if full || headroom().is_none_or(|n| n < 1024 << 20) {
            self.invalidate();
            return planes(gpu, src, 0);
        }
        let pair = planes(gpu, src, 0)?;
        if let Ok(mut ring) = self.0.lock()
            && !ring.disabled
        {
            ring.entries.push(PlaneViews {
                image: src.clone(),
                planes: pair.clone(),
            });
        }
        Ok(pair)
    }
}

fn planes(gpu: &Gpu, texture: &ID3D11Texture2D, slice: u32) -> Result<[View; 2]> {
    let make = |format| {
        let desc = D3D11_SHADER_RESOURCE_VIEW_DESC {
            Format: format,
            ViewDimension: D3D_SRV_DIMENSION_TEXTURE2DARRAY,
            Anonymous: D3D11_SHADER_RESOURCE_VIEW_DESC_0 {
                Texture2DArray: D3D11_TEX2D_ARRAY_SRV {
                    MostDetailedMip: 0,
                    MipLevels: 1,
                    FirstArraySlice: slice,
                    ArraySize: 1,
                },
            },
        };
        let mut view = None;
        unsafe {
            gpu.device
                .CreateShaderResourceView(texture, Some(&desc), Some(&mut view))?;
        }
        view.ok_or_else(|| Error::from(E_POINTER))
    };
    Ok([
        make(DXGI_FORMAT_R16_UNORM)?,
        make(DXGI_FORMAT_R16G16_UNORM)?,
    ])
}

struct PlaneViews {
    image: ID3D11Texture2D,
    planes: [View; 2],
}

#[derive(PartialEq)]
enum Batch {
    Idle,
    Queued,
    Sealed,
    Waiting,
}

impl Batch {
    // A completed fence can skip event registration. Once armed, however,
    // the auto-reset event must be consumed even if a retry sees completion.
    fn wait_for_serial(
        &mut self,
        serial: u64,
        completed: impl Fn() -> u64,
        arm: impl FnOnce() -> Result<()>,
        wait: impl FnOnce() -> bool,
    ) -> Result<()> {
        let exact = |value| {
            if value == serial && value != u64::MAX {
                Ok(())
            } else {
                Err(E_FAIL.into())
            }
        };
        if *self != Self::Waiting {
            let value = completed();
            if value >= serial {
                return exact(value);
            }
            arm()?;
            *self = Self::Waiting;
        }
        if !wait() {
            return Err(DXGI_ERROR_WAIT_TIMEOUT.into());
        }
        *self = Self::Sealed;
        exact(completed())
    }
}

// One private constant buffer per device/compositor. Its contents survive
// unbinding. Compare all shader words, including signed zeros and control.
#[derive(Default)]
struct UploadedConstants(Option<[u32; WORDS]>);

impl UploadedConstants {
    fn update(&mut self, words: [f32; WORDS], upload: impl FnOnce(&[u32; WORDS])) {
        let bits = words.map(f32::to_bits);
        if self.0.as_ref() != Some(&bits) {
            upload(&bits);
            self.0 = Some(bits);
        }
    }
}

/// A read-only marker on the compositor's monotonic timeline. The final
/// batch fence can pass it before the publisher wakes.
pub struct Checkpoint {
    fence: ID3D11Fence,
    serial: u64,
}
impl Checkpoint {
    pub fn wait(self) -> Result<()> {
        unsafe {
            let device = self.fence.GetDevice()?;
            if self.fence.GetCompletedValue() < self.serial {
                // A per-target event cannot consume the batch event or
                // accidentally satisfy another frame after a timeout.
                let event = Owned::new(CreateEventW(None, false, false, PCWSTR::null())?);
                self.fence.SetEventOnCompletion(self.serial, *event)?;
                if WaitForSingleObject(*event, 800) != WAIT_OBJECT_0 {
                    device.GetDeviceRemovedReason()?;
                    return Err(DXGI_ERROR_WAIT_TIMEOUT.into());
                }
            }
            let done = self.fence.GetCompletedValue();
            device.GetDeviceRemovedReason()?;
            if done < self.serial || done == u64::MAX {
                return Err(E_FAIL.into());
            }
            Ok(())
        }
    }
}

pub struct Compositor {
    shader: ID3D11ComputeShader,
    constants: ID3D11Buffer,
    uploaded: UploadedConstants,
    context: ID3D11DeviceContext4,
    fence: ID3D11Fence,
    event: Owned<HANDLE>,
    serial: u64,
    batch: Batch,
    temporary: [Option<PlaneViews>; LANES],
}

impl Compositor {
    pub fn new(gpu: &Gpu) -> Result<Self> {
        let shader = program(gpu)?;
        let (mut constants, mut fence) = (None, None);
        unsafe {
            gpu.device.CreateBuffer(
                &D3D11_BUFFER_DESC {
                    ByteWidth: (WORDS * 4) as u32,
                    BindFlags: D3D11_BIND_CONSTANT_BUFFER.0 as u32,
                    Usage: D3D11_USAGE_DEFAULT,
                    ..Default::default()
                },
                None,
                Some(&mut constants),
            )?;
            gpu.device.cast::<ID3D11Device5>()?.CreateFence(
                0,
                D3D11_FENCE_FLAG_NONE,
                &mut fence,
            )?;
            Ok(Self {
                shader,
                constants: constants.ok_or(E_POINTER)?,
                uploaded: UploadedConstants::default(),
                context: gpu.context.cast()?,
                fence: fence.ok_or(E_POINTER)?,
                event: Owned::new(CreateEventW(None, false, false, PCWSTR::null())?),
                serial: 0,
                batch: Batch::Idle,
                temporary: Default::default(),
            })
        }
    }

    fn prepare(
        &mut self,
        gpu: &Gpu,
        lane: usize,
        ((src, slice), cache): &Source,
    ) -> Result<[View; 2]> {
        let slice = *slice;
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe {
            src.GetDesc(&mut desc);
        }
        require(
            desc.Format == DXGI_FORMAT_P010
                && desc.Width >= WIDTH
                && desc.Height >= HEIGHT
                && desc.MipLevels == 1
                && desc.SampleDesc.Count == 1
                && slice < desc.ArraySize
                && unsafe { src.GetDevice()? } == gpu.device,
        )?;
        // Some drivers expose decode-only surfaces. Keep a single reusable
        // SRV-capable image per input in that case, without touching the CPU.
        if desc.BindFlags & D3D11_BIND_SHADER_RESOURCE.0 as u32 != 0 {
            let direct = match cache {
                Some(views)
                    if desc.ArraySize == 1
                        && desc.Width == WIDTH
                        && desc.Height <= HEIGHT + 16
                        && desc.BindFlags & D3D11_BIND_DECODER.0 as u32 != 0 =>
                {
                    views.direct(gpu, src, || gpu.local_headroom())
                }
                _ => planes(gpu, src, slice),
            };
            if let Ok(pair) = direct {
                // Release any scratch from a previous decode-only stream.
                self.temporary[lane] = None;
                return Ok(pair);
            }
        }
        desc.Width = WIDTH;
        desc.Height = HEIGHT;
        desc.ArraySize = 1;
        desc.CPUAccessFlags = 0;
        desc.Usage = D3D11_USAGE_DEFAULT;
        desc.MiscFlags = 0;
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE.0 as u32;
        if self.temporary[lane].is_none() {
            let image = gpu.texture(&desc)?;
            self.temporary[lane] = Some(PlaneViews {
                planes: planes(gpu, &image, 0)?,
                image,
            });
        }
        let tmp = self.temporary[lane].as_ref().ok_or(E_FAIL)?;
        let rect = D3D11_BOX {
            right: WIDTH,
            bottom: HEIGHT,
            back: 1,
            ..Default::default()
        };
        unsafe {
            self.batch = Batch::Queued;
            gpu.context
                .CopySubresourceRegion(&tmp.image, 0, 0, 0, 0, src, slice, Some(&rect));
        }
        Ok(tmp.planes.clone())
    }

    fn dispatch(
        &mut self,
        gpu: &Gpu,
        inputs: &[Source],
        layers: &[Layer],
        out: &mut Option<Surface>,
    ) -> Result<()> {
        let n = layers.len();
        require(
            n == inputs.len()
                && (1..=LANES).contains(&n)
                && unsafe { self.context.GetDevice()? } == gpu.device,
        )?;
        let mut seen = 0u32;
        for (i, layer) in layers.iter().enumerate() {
            layer.validate(n)?;
            require(i == 0 || layer.0[63] == 0.)?;
            let bit = 1u32 << (layer.0[60] as u32);
            require(seen & bit == 0)?;
            seen |= bit;
        }
        // Refuse a slot still in use by Chromium before queuing any GPU copies.
        let target = Some(Surface::composite_target(gpu, out)?.clone());
        self.temporary[n..].fill_with(|| None);
        let desktop_css = layers[0].0[63] == 1.;
        let mut words = [0f32; WORDS];
        let mut views: [Option<View>; LANES * 2] = Default::default();
        for (i, layer) in layers.iter().enumerate() {
            let lane = layer.0[60] as usize;
            let [y, uv] = self.prepare(gpu, lane, &inputs[lane])?;
            views[i] = Some(y);
            views[LANES + i] = Some(uv);
            words[i * DATA..(i + 1) * DATA].copy_from_slice(&layer.constants(desktop_css));
        }
        words[LANES * DATA] = n as f32;
        words[LANES * DATA + 1] = layers[0].0[63];
        let ctx = &self.context;
        unsafe {
            self.batch = Batch::Queued;
            self.uploaded.update(words, |bits| {
                ctx.UpdateSubresource(&self.constants, 0, None, bits.as_ptr().cast(), 0, 0);
            });
            ctx.CSSetShader(&self.shader, None);
            ctx.CSSetShaderResources(0, Some(&views));
            ctx.CSSetConstantBuffers(0, Some(&[Some(self.constants.clone())]));
            ctx.CSSetUnorderedAccessViews(0, 1, Some(&target), None);
            ctx.Dispatch(WIDTH / 16, HEIGHT / 16, 1);
            // Release all input bindings before the decoder gets the pool back.
            ctx.CSSetShaderResources(0, Some(&[const { None }; LANES * 2]));
            ctx.CSSetUnorderedAccessViews(0, 1, Some(&None), None);
            ctx.CSSetShader(None, None);
            ctx.CSSetConstantBuffers(0, Some(&[None]));
        }
        Ok(())
    }

    /// Queue a single frame into a distinct available surface. The caller
    /// keeps decoder samples pinned and publishes no handles until finish.
    pub fn queue(
        &mut self,
        gpu: &Gpu,
        inputs: &[Source],
        layers: &[Layer],
        out: &mut Option<Surface>,
    ) -> Result<()> {
        if matches!(self.batch, Batch::Sealed | Batch::Waiting) {
            self.finish(gpu)?;
        }
        if let Err(error) = self.dispatch(gpu, inputs, layers, out) {
            // A failure may follow an earlier frame or even one or more
            // fallback copies for this frame. Synchronize those too.
            self.finish(gpu)?;
            return Err(error);
        }
        Ok(())
    }

    fn signal(&mut self) -> Result<()> {
        self.serial = self.serial.checked_add(1).ok_or(E_FAIL)?;
        unsafe {
            self.context.Signal(&self.fence, self.serial)?;
            self.context.Flush();
        }
        Ok(())
    }

    /// Submit the target without closing this batch. finish() is still
    /// required, even when the target's consumer cancels before delivery.
    pub fn checkpoint(&mut self) -> Result<Checkpoint> {
        require(self.batch == Batch::Queued)?;
        self.signal()?;
        Ok(Checkpoint {
            fence: self.fence.clone(),
            serial: self.serial,
        })
    }

    /// Fence all queued work once. Always call this before releasing decoder
    /// samples, even if a caller-side error aborts frame preparation.
    pub fn finish(&mut self, gpu: &Gpu) -> Result<()> {
        if self.batch == Batch::Idle {
            return Ok(());
        }
        unsafe {
            require(self.context.GetDevice()? == gpu.device)?;
            if self.batch != Batch::Waiting {
                self.batch = Batch::Sealed;
                self.signal()?;
            }
            let status = self.batch.wait_for_serial(
                self.serial,
                || self.fence.GetCompletedValue(),
                || self.fence.SetEventOnCompletion(self.serial, *self.event),
                || WaitForSingleObject(*self.event, 800) == WAIT_OBJECT_0,
            );
            gpu.device.GetDeviceRemovedReason()?;
            status?;
            self.batch = Batch::Idle;
            Ok(())
        }
    }

    #[cfg(test)]
    fn render(
        &mut self,
        gpu: &Gpu,
        inputs: &[Source],
        layers: &[Layer],
        out: &mut Option<Surface>,
    ) -> Result<()> {
        self.queue(gpu, inputs, layers, out)?;
        self.finish(gpu)
    }
}

#[cfg(test)]
#[path = "composite_tests.rs"]
mod tests;
