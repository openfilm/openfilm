//! The graphics chip, whoever made it: its shaders, and one frame's work for it.
use crate::list::{LOOK, Result};
use std::{
    borrow::Cow,
    future::Future,
    pin::pin,
    sync::{Arc, Mutex, OnceLock},
    task::{Context, Poll, Wake, Waker},
    thread::{self, Thread},
};
use wgpu::*;

/// A step of the drawing: a function of the shaders.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Compose,
    Over,
    Ink,
    To709,
    Look,
    Aside,
    Tone,
    Resize,
    Blur,
    Shadow,
    Laid,
    Around,
    Opened,
    Together,
    Halve,
    Clear,
    Straighten,
}
use Step::*;
const STEPS: usize = Straighten as usize + 1;

/// What a step reads and writes: the stage from two textures or from seven, a picture of its own, or a photo's half.
#[derive(Clone, Copy, PartialEq)]
enum Shape {
    Stage,
    Plain,
    Picture,
    Half,
}

impl Step {
    fn name(self) -> String {
        format!("{self:?}").to_lowercase()
    }
    fn shape(self) -> Shape {
        match self {
            Compose => Shape::Plain,
            Halve => Shape::Half,
            Aside | Tone | Resize | Blur | Shadow | Around | Opened => Shape::Picture,
            _ => Shape::Stage,
        }
    }
    fn plain(self) -> bool {
        matches!(self, Compose | Over | Ink | To709)
    }
}

/// The bytes of one step's numbers, and how many steps one frame may take.
const BLOCK: usize = 768;
const BLOCKS: usize = 1360;

pub struct Gpu {
    pub device: Device,
    pub queue: Queue,
    pub about: AdapterInfo,
    /// Whether it samples sixteen bits, as footage of ten is kept.
    pub deep: bool,
    layouts: [(BindGroupLayout, PipelineLayout); 4],
    shaders: [ShaderModule; 2],
    pipelines: [OnceLock<ComputePipeline>; STEPS],
    numbers: Buffer,
    /// Held from writing those numbers until the work they are for is on its way.
    sending: Mutex<()>,
    /// What stands for a table or a texture that is not there.
    none: Buffer,
    pub blank: TextureView,
    smooth: Sampler,
}

/// What one step works on. Whatever it does not say it has no use for.
#[derive(Default)]
pub struct Call<'a> {
    /// How many pixels it covers.
    pub area: [u32; 2],
    pub how: [f32; 4],
    pub ink: [f32; 4],
    /// A look, or plain clips.
    pub values: &'a [f32],
    pub grade: Option<&'a Table>,
    pub from: &'a [&'a TextureView],
    pub to: Option<&'a TextureView>,
    /// The stage, and another buffer it reads.
    pub stage: Option<&'a Buffer>,
    pub other: Option<&'a Buffer>,
}

/// The tables of one grade, on the chip.
pub struct Table {
    pub buffer: Buffer,
    pub edges: [u32; 4],
}

/// One frame's work, as it is put together.
pub struct Work<'a> {
    gpu: &'a Gpu,
    size: [u32; 2],
    commands: Option<CommandEncoder>,
    pass: Option<ComputePass<'static>>,
    numbers: Vec<u8>,
}

struct Unpark(Thread);
impl Wake for Unpark {
    fn wake(self: Arc<Self>) {
        self.0.unpark();
    }
}
fn wait<F: Future>(future: F) -> F::Output {
    let mut future = pin!(future);
    let waker = Waker::from(Arc::new(Unpark(thread::current())));
    let mut context = Context::from_waker(&waker);
    loop {
        match future.as_mut().poll(&mut context) {
            Poll::Ready(value) => return value,
            Poll::Pending => thread::park(),
        }
    }
}

impl Gpu {
    /// The fastest chip there is. One the processor only plays is as slow as the browser: it is taken for a test alone.
    pub fn new() -> Result<Self> {
        let said = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let played = said("OPENFILM_COMPOSE_SOFTWARE").is_some_and(|v| v == "1");
        let mut instance = InstanceDescriptor::new_without_display_handle();
        instance.flags = InstanceFlags::empty();
        instance.backends = said("OPENFILM_COMPOSE_BACKEND").map_or(Backends::VULKAN | Backends::DX12 | Backends::METAL, |v| Backends::from_comma_list(&v));
        let instance = Instance::new(instance);
        let adapter = wait(instance.request_adapter(&RequestAdapterOptions {
            power_preference: PowerPreference::HighPerformance,
            force_fallback_adapter: played,
            ..Default::default()
        }))
        .map_err(|e| format!("no graphics chip: {e}"))?;
        let about = adapter.get_info();
        if about.device_type == DeviceType::Cpu && !played {
            return Err(format!("no graphics chip but {}", about.name));
        }
        let (has, most) = (adapter.features(), adapter.limits());
        let deep = has.contains(Features::TEXTURE_FORMAT_16BIT_NORM);
        let (device, queue) = wait(adapter.request_device(&DeviceDescriptor {
            label: None,
            required_features: if deep { Features::TEXTURE_FORMAT_16BIT_NORM } else { Features::empty() },
            required_limits: Limits { max_texture_dimension_2d: most.max_texture_dimension_2d.min(16384), ..Limits::default() }
                .or_worse_values_from(&most),
            memory_hints: MemoryHints::Performance,
            ..Default::default()
        }))
        .map_err(|e| format!("{}: {e}", about.name))?;

        let shader = |label, own: &str| {
            let source = ShaderSource::Wgsl(Cow::Owned([include_str!("colors.wgsl"), own].concat()));
            // SAFETY: every index the shaders use is within what list.rs and draw.rs have checked and laid out.
            unsafe { device.create_shader_module_trusted(ShaderModuleDescriptor { label: Some(label), source }, ShaderRuntimeChecks::unchecked()) }
        };
        let shaders = [shader("plain", include_str!("plain.wgsl")), shader("looks", include_str!("looks.wgsl"))];
        let layouts = [Shape::Stage, Shape::Plain, Shape::Picture, Shape::Half].map(|shape| {
            let entry = |binding, ty| BindGroupLayoutEntry { binding, visibility: ShaderStages::COMPUTE, ty, count: None };
            let storage = |read_only| BindingType::Buffer { ty: BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None };
            let picture = BindingType::Texture { sample_type: TextureSampleType::Float { filterable: true }, view_dimension: TextureViewDimension::D2, multisampled: false };
            let numbers = BindingType::Buffer { ty: BufferBindingType::Uniform, has_dynamic_offset: true, min_binding_size: BufferSize::new(BLOCK as u64) };
            let mut entries = vec![entry(0, numbers), entry(2, storage(true)), entry(3, BindingType::Sampler(SamplerBindingType::Filtering))];
            entries.extend((0..if shape == Shape::Plain { 7 } else { 2 }).map(|i| entry(4 + i, picture)));
            entries.push(match shape {
                Shape::Stage | Shape::Plain => entry(1, storage(false)),
                _ => entry(11, BindingType::StorageTexture {
                    access: StorageTextureAccess::WriteOnly,
                    format: if shape == Shape::Half { TextureFormat::Rgba8Unorm } else { TextureFormat::Rgba16Float },
                    view_dimension: TextureViewDimension::D2,
                }),
            });
            let group = device.create_bind_group_layout(&BindGroupLayoutDescriptor { label: None, entries: &entries });
            let layout = device.create_pipeline_layout(&PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&group)], immediate_size: 0 });
            (group, layout)
        });
        let buffer = |size: usize, usage| device.create_buffer(&BufferDescriptor { label: None, size: size as u64, usage, mapped_at_creation: false });
        let numbers = buffer(BLOCK * BLOCKS, BufferUsages::UNIFORM | BufferUsages::COPY_DST);
        let none = buffer(16, BufferUsages::STORAGE);
        let smooth = device.create_sampler(&SamplerDescriptor {
            mag_filter: FilterMode::Linear,
            min_filter: FilterMode::Linear,
            mipmap_filter: MipmapFilterMode::Linear,
            ..Default::default()
        });
        let blank = texture(&device, [1, 1], 1, TextureFormat::Rgba8Unorm, TextureUsages::TEXTURE_BINDING).create_view(&Default::default());
        Ok(Self { about, deep, layouts, shaders, pipelines: [const { OnceLock::new() }; STEPS], numbers, sending: Mutex::new(()), none, blank, smooth, device, queue })
    }

    fn pipeline(&self, step: Step) -> &ComputePipeline {
        self.pipelines[step as usize].get_or_init(|| {
            self.device.create_compute_pipeline(&ComputePipelineDescriptor {
                label: Some(&step.name()),
                layout: Some(&self.layouts[step.shape() as usize].1),
                module: &self.shaders[usize::from(!step.plain())],
                entry_point: Some(&step.name()),
                compilation_options: PipelineCompilationOptions { zero_initialize_workgroup_memory: false, ..Default::default() },
                cache: None,
            })
        })
    }

    /// Have the chip's own compiler done with these, all at once, before the first frame waits for one after another.
    pub fn ready(&self, steps: &[Step]) {
        thread::scope(|all| {
            for &step in steps {
                all.spawn(move || self.pipeline(step));
            }
        });
    }

    pub fn buffer(&self, size: u64, usage: BufferUsages) -> Buffer {
        self.device.create_buffer(&BufferDescriptor { label: None, size, usage, mapped_at_creation: false })
    }

    pub fn table(&self, values: &[f32], edges: [u32; 4]) -> Table {
        let bytes: &[u8] = bytemuck::cast_slice(values);
        let buffer = self.buffer(bytes.len() as u64, BufferUsages::STORAGE | BufferUsages::COPY_DST);
        self.queue.write_buffer(&buffer, 0, bytes);
        Table { buffer, edges }
    }

    pub fn texture(&self, size: [u32; 2], levels: u32, format: TextureFormat, usage: TextureUsages) -> Texture {
        texture(&self.device, size, levels, format, usage)
    }

    /// Rows of pixels, one after another with nothing between them.
    pub fn fill(&self, to: &Texture, bytes: &[u8]) {
        let (size, pixel) = (Extent3d { width: to.width(), height: to.height(), depth_or_array_layers: 1 }, to.format().block_copy_size(None).unwrap_or(4));
        let layout = TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(to.width() * pixel), rows_per_image: None };
        self.queue.write_texture(to.as_image_copy(), bytes, layout, size);
    }

    /// Work on a stage of that size.
    pub fn work(&self, size: [u32; 2]) -> Work<'_> {
        let mut commands = self.device.create_command_encoder(&Default::default());
        let pass = commands.begin_compute_pass(&Default::default()).forget_lifetime();
        Work { gpu: self, size, commands: Some(commands), pass: Some(pass), numbers: Vec::new() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_shaders_say_nothing_wrong() {
        let instance = Instance::new(InstanceDescriptor::new_without_display_handle());
        let Ok(adapter) = wait(instance.request_adapter(&Default::default())) else { return };
        let (device, _queue) = wait(adapter.request_device(&Default::default())).unwrap();
        for own in [include_str!("plain.wgsl"), include_str!("looks.wgsl")] {
            let scope = device.push_error_scope(ErrorFilter::Validation);
            let source = [include_str!("colors.wgsl"), own].concat();
            let made = device.create_shader_module(ShaderModuleDescriptor { label: None, source: ShaderSource::Wgsl(source.clone().into()) });
            let said: Vec<String> = wait(made.get_compilation_info()).messages.iter().map(|m| {
                let line = m.location.map_or(0, |l| l.line_number as usize);
                format!("{}\n    {}", m.message, source.lines().nth(line.max(1) - 1).unwrap_or(""))
            }).collect();
            assert!(said.is_empty(), "{}", said.join("\n"));
            assert!(wait(scope.pop()).is_none());
        }
    }
}

fn texture(device: &Device, size: [u32; 2], levels: u32, format: TextureFormat, usage: TextureUsages) -> Texture {
    device.create_texture(&TextureDescriptor {
        label: None,
        size: Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 },
        mip_level_count: levels,
        sample_count: 1,
        dimension: TextureDimension::D2,
        format,
        usage,
        view_formats: &[],
        texture_binding_view_dimension: None,
    })
}

impl Work<'_> {
    pub fn run(&mut self, step: Step, call: Call) -> Result<()> {
        let gpu = self.gpu;
        let at = self.numbers.len();
        if at >= BLOCK * BLOCKS || call.values.len() > LOOK {
            return Err("a frame of too many steps".into());
        }
        let edges = call.grade.map_or([0; 4], |g| g.edges);
        for four in [[self.size[0], self.size[1], call.area[0], call.area[1]], edges] {
            self.numbers.extend_from_slice(bytemuck::cast_slice(&four));
        }
        for all in [&call.how[..], &call.ink, call.values] {
            self.numbers.extend_from_slice(bytemuck::cast_slice(all));
        }
        self.numbers.resize(at + BLOCK, 0);

        fn whole(binding: u32, buffer: &Buffer, size: Option<BufferSize>) -> BindGroupEntry<'_> {
            BindGroupEntry { binding, resource: BindingResource::Buffer(BufferBinding { buffer, offset: 0, size }) }
        }
        let view = |binding, view| BindGroupEntry { binding, resource: BindingResource::TextureView(view) };
        let numbers = BufferSize::new(BLOCK as u64);
        let mut entries = vec![
            whole(0, &gpu.numbers, numbers),
            whole(2, call.other.or(call.grade.map(|g| &g.buffer)).unwrap_or(&gpu.none), None),
            BindGroupEntry { binding: 3, resource: BindingResource::Sampler(&gpu.smooth) },
        ];
        let shape = step.shape();
        for i in 0..if shape == Shape::Plain { 7 } else { 2 } {
            entries.push(view(4 + i as u32, call.from.get(i).copied().unwrap_or(&gpu.blank)));
        }
        match (shape, call.stage, call.to) {
            (Shape::Stage | Shape::Plain, Some(stage), _) => entries.push(whole(1, stage, None)),
            (Shape::Picture | Shape::Half, _, Some(to)) => entries.push(view(11, to)),
            _ => return Err("a step with nowhere to draw".into()),
        }
        let group = gpu.device.create_bind_group(&BindGroupDescriptor { label: None, layout: &gpu.layouts[shape as usize].0, entries: &entries });
        let pass = self.pass.as_mut().ok_or("no pass")?;
        pass.set_pipeline(gpu.pipeline(step));
        pass.set_bind_group(0, &group, &[at as u32]);
        pass.dispatch_workgroups(call.area[0].div_ceil(16), call.area[1].div_ceil(16), 1);
        Ok(())
    }

    /// Hand it to the chip, and as the last of it copy a buffer to where the processor reads it.
    pub fn send(mut self, copy: Option<(&Buffer, &Buffer)>) -> Result<SubmissionIndex> {
        drop(self.pass.take());
        let mut commands = self.commands.take().ok_or("no commands")?;
        if let Some((from, to)) = copy {
            commands.copy_buffer_to_buffer(from, 0, to, 0, to.size());
        }
        let _sending = self.gpu.sending.lock().unwrap();
        self.gpu.queue.write_buffer(&self.gpu.numbers, 0, &self.numbers);
        self.gpu.queue.submit([commands.finish()]).ok_or_else(|| "the chip took no work".into())
    }
}
