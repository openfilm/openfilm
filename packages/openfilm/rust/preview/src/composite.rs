//! GPU-only six-layer HLG compositor. No source text, paths or GPU handles
//! are accepted from a project. D3DCompile reads only the embedded shader.
use crate::gpu::{Gpu, HEIGHT, Surface, WIDTH};
use windows::{
    Win32::{
        Foundation::{E_FAIL, E_INVALIDARG, E_POINTER, HANDLE, WAIT_OBJECT_0},
        Graphics::{
            Direct3D::{D3D_SRV_DIMENSION_TEXTURE2DARRAY, Fxc::*},
            Direct3D11::*,
            Dxgi::{Common::*, DXGI_ERROR_WAIT_TIMEOUT},
        },
        System::Threading::{CreateEventW, WaitForSingleObject},
    },
    core::{Error, Interface, Owned, PCSTR, PCWSTR, Result, s},
};

const LANES: usize = 6;
const DATA: usize = 64;
const WORDS: usize = DATA * LANES + 4;
const PROGRAM: &[u8] = include_bytes!("composite.hlsl");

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
    let (mut code, mut diagnostics, mut shader) = (None, None, None);
    unsafe {
        let status = D3DCompile(
            PROGRAM.as_ptr().cast(),
            PROGRAM.len(),
            PCSTR::null(),
            None,
            None,
            s!("main"),
            s!("cs_5_0"),
            D3DCOMPILE_ENABLE_STRICTNESS | D3DCOMPILE_OPTIMIZATION_LEVEL3,
            0,
            &mut code,
            Some(&mut diagnostics),
        );
        if let Err(e) = status {
            if let Some(log) = diagnostics {
                let text = std::slice::from_raw_parts(
                    log.GetBufferPointer().cast::<u8>(),
                    log.GetBufferSize(),
                );
                return Err(Error::new(
                    e.code(),
                    String::from_utf8_lossy(text).trim_end_matches('\0'),
                ));
            }
            return Err(e);
        }
        let code = code.ok_or(E_POINTER)?;
        let bytes =
            std::slice::from_raw_parts(code.GetBufferPointer().cast::<u8>(), code.GetBufferSize());
        gpu.device
            .CreateComputeShader(bytes, None, Some(&mut shader))?;
    }
    shader.ok_or(E_POINTER.into())
}

type View = ID3D11ShaderResourceView;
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

struct Temporary {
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
    context: ID3D11DeviceContext4,
    fence: ID3D11Fence,
    event: Owned<HANDLE>,
    serial: u64,
    batch: Batch,
    temporary: [Option<Temporary>; LANES],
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
        src: &ID3D11Texture2D,
        slice: u32,
    ) -> Result<[View; 2]> {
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
        if desc.BindFlags & D3D11_BIND_SHADER_RESOURCE.0 as u32 != 0
            && let Ok(pair) = planes(gpu, src, slice)
        {
            // Release any scratch from a previous decode-only stream.
            self.temporary[lane] = None;
            return Ok(pair);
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
            self.temporary[lane] = Some(Temporary {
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
        inputs: &[(ID3D11Texture2D, u32)],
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
            let (src, slice) = &inputs[lane];
            let [y, uv] = self.prepare(gpu, lane, src, *slice)?;
            views[i] = Some(y);
            views[LANES + i] = Some(uv);
            words[i * DATA..(i + 1) * DATA].copy_from_slice(&layer.constants(desktop_css));
        }
        words[LANES * DATA] = n as f32;
        words[LANES * DATA + 1] = layers[0].0[63];
        let ctx = &self.context;
        unsafe {
            self.batch = Batch::Queued;
            ctx.UpdateSubresource(&self.constants, 0, None, words.as_ptr().cast(), 0, 0);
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
        inputs: &[(ID3D11Texture2D, u32)],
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
                self.fence.SetEventOnCompletion(self.serial, *self.event)?;
                self.batch = Batch::Waiting;
            }
            // A timeout leaves the original event armed. Wait for that same
            // serial on retry, never let its signal satisfy a later batch.
            if WaitForSingleObject(*self.event, 800) != WAIT_OBJECT_0 {
                gpu.device.GetDeviceRemovedReason()?;
                return Err(DXGI_ERROR_WAIT_TIMEOUT.into());
            }
            self.batch = Batch::Sealed;
            gpu.device.GetDeviceRemovedReason()?;
            if self.fence.GetCompletedValue() != self.serial {
                return Err(E_FAIL.into());
            }
            self.batch = Batch::Idle;
            Ok(())
        }
    }

    #[cfg(test)]
    fn render(
        &mut self,
        gpu: &Gpu,
        inputs: &[(ID3D11Texture2D, u32)],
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
