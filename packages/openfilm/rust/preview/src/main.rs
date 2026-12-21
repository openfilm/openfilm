//! Separate-process decoder. A command contains only bounded, host-verified
//! access units. The parent acknowledges texture releases by batch id and output ordinal.
mod composite;
mod schedule;
use composite::{Compositor, Layer};
use schedule::Clock;
mod decoder;
mod gpu;
mod input;
use decoder::Decoder;
use gpu::{Gpu, Surface};
use input::{Command, Job, LANES, SLOTS};
use std::{
    io::{self, Write},
    sync::mpsc::{self, Receiver, Sender},
    thread,
};
use windows::{
    Win32::{
        Foundation::{E_FAIL, ERROR_BUSY},
        Graphics::Direct3D11::{ID3D11Device, ID3D11Texture2D},
    },
    core::Result,
};

type Picture = Result<Vec<(ID3D11Texture2D, u32)>>;
struct Lane {
    send: Sender<Job>,
    reply: Receiver<Picture>,
    worker: thread::JoinHandle<()>,
}
fn start(device: ID3D11Device) -> Lane {
    let (send, jobs) = mpsc::channel::<Job>();
    let (ready, reply) = mpsc::channel();
    let worker = thread::spawn(move || {
        let mut decoder = decoder::init()
            .and_then(|_| Decoder::new(&device, 3840, 2160))
            .ok();
        while let Ok(job) = jobs.recv() {
            let output = (|| -> Picture {
                if decoder.is_none() {
                    decoder::init()?;
                    decoder = Some(Decoder::new(&device, 3840, 2160)?);
                }
                if job.stream.is_some() {
                    return decoder.as_mut().unwrap().advance(job);
                }
                let list = job
                    .packets
                    .iter()
                    .map(|(t, b)| (*t, b.as_slice()))
                    .collect::<Vec<_>>();
                decoder.as_mut().unwrap().decode_group(&list, &job.wanted)
            })();
            if output.is_err() {
                decoder = None;
            }
            if ready.send(output).is_err() {
                break;
            }
        }
    });
    Lane {
        send,
        reply,
        worker,
    }
}
#[derive(Default)]
struct Slot {
    batch: u32,
    ordinal: usize,
    composed: bool,
    surface: Option<Surface>,
}
fn release(pool: &mut [Slot], id: u32, ordinal: Option<usize>) -> Result<()> {
    for slot in pool
        .iter_mut()
        .filter(|s| s.batch == id && ordinal.is_none_or(|i| i == s.ordinal))
    {
        if let Some(s) = slot.surface.as_mut() {
            s.release()?;
        }
        slot.batch = 0;
    }
    Ok(())
}
#[derive(Default)]
struct Stage {
    compositor: Option<Compositor>,
    clock: Clock,
}
struct Request {
    id: u32,
    jobs: Vec<Job>,
    layers: Option<Vec<Layer>>,
}
impl Stage {
    fn render(
        &mut self,
        gpu: &Gpu,
        lanes: &[Lane],
        pool: &mut [Slot],
        parent: u32,
        request: Request,
    ) -> Result<String> {
        let Request { id, jobs, layers } = request;
        let n = jobs.len();
        let (plan, next) = if layers.is_some() || jobs[0].stream.is_some() {
            self.clock.plan(&jobs)?
        } else {
            (Vec::new(), Clock::default())
        };
        let stamps = if layers.is_some() {
            plan.iter().map(|row| row.pts).collect::<Vec<_>>()
        } else {
            jobs.iter()
                .flat_map(|job| job.wanted.iter().copied())
                .collect::<Vec<_>>()
        };
        // Each RGB16F surface is ~63 MiB. Allow the sink and a bounded
        // motion window, never the much larger planar lease budget.
        if layers.is_some()
            && stamps.len() + pool.iter().filter(|s| s.composed && s.batch != 0).count() > 18
        {
            return Err(ERROR_BUSY.to_hresult().into());
        }
        for slot in pool
            .iter_mut()
            .filter(|s| s.batch == 0 && s.composed != layers.is_some())
        {
            slot.surface = None;
            slot.composed = layers.is_some();
        }
        if pool.iter().filter(|s| s.batch == 0).count() < stamps.len() {
            return Err(ERROR_BUSY.to_hresult().into());
        }
        // A busy retry cannot advance the decode cursor. Once work starts
        // only a successful complete batch may establish continuity.
        self.clock = Clock::default();
        if let Some(c) = self.compositor.as_mut() {
            c.finish(gpu)?;
        }
        for (lane, job) in lanes.iter().zip(jobs) {
            lane.send.send(job).map_err(|_| E_FAIL)?;
        }
        let setup = if layers.is_some() && self.compositor.is_none() {
            Compositor::new(gpu).map(|c| self.compositor = Some(c))
        } else {
            Ok(())
        };
        // Drain every reply on error, otherwise an abandoned camera could be
        // selected for a later time. The decoder keeps its sample until reuse.
        let outputs = lanes[..n]
            .iter()
            .map(|l| l.reply.recv().unwrap_or_else(|_| Err(E_FAIL.into())))
            .collect::<Vec<_>>();
        setup?;
        let outputs = outputs.into_iter().collect::<Result<Vec<_>>>()?;
        if layers.is_none() {
            // Use the same free-slot order for copying and publishing. No
            // remote handle is issued until all P010 keys have been returned.
            if outputs.iter().map(Vec::len).sum::<usize>() != stamps.len() {
                return Err(E_FAIL.into());
            }
            let slots = pool.iter_mut().filter(|s| s.batch == 0);
            let mut copies = outputs
                .iter()
                .flatten()
                .zip(slots)
                .map(|((texture, slice), slot)| (texture, *slice, &mut slot.surface));
            if stamps.len() == 1 {
                let (source, slice, slot) = copies.next().ok_or(E_FAIL)?;
                gpu.copy(source, slice, slot)?;
            } else {
                gpu.copy_batch(copies)?;
            }
        }
        let mut response = format!("OK {id}");
        let mut sources = Vec::with_capacity(n);
        let queued = (|| -> Result<()> {
            for (ordinal, (slot, pts)) in pool
                .iter_mut()
                .filter(|s| s.batch == 0)
                .zip(stamps)
                .enumerate()
            {
                if let Some(scene) = layers.as_deref() {
                    sources.clear();
                    for (i, lane) in outputs.iter().enumerate() {
                        sources.push(lane.get(plan[ordinal].inputs[i]).ok_or(E_FAIL)?.clone());
                    }
                    self.compositor.as_mut().ok_or(E_FAIL)?.queue(
                        gpu,
                        &sources,
                        scene,
                        &mut slot.surface,
                    )?;
                }
                slot.batch = id;
                slot.ordinal = ordinal;
                let handle = slot.surface.as_mut().ok_or(E_FAIL)?.share(parent)?;
                response.push_str(&format!(" {handle} {pts}"));
            }
            Ok(())
        })();
        // Finish the RGB window, including an aborted partial batch. A
        // decoder cannot recycle its inputs while the GPU can read them.
        if let Some(c) = self.compositor.as_mut() {
            c.finish(gpu)?;
        }
        queued?;
        self.clock = next;
        Ok(response)
    }
}
fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let pid = std::env::args()
        .nth(1)
        .ok_or("missing recipient")?
        .parse::<u32>()?;
    let gpu = Gpu::new()?;
    let mut pool = [const {
        Slot {
            batch: 0,
            ordinal: 0,
            composed: false,
            surface: None,
        }
    }; SLOTS];
    let workers = (0..LANES)
        .map(|_| start(gpu.device.clone()))
        .collect::<Vec<_>>();
    let mut stage = Stage::default();
    if matches!(
        std::env::var("OPENFILM_GPU_EFFECTS").as_deref(),
        Ok("1") | Err(std::env::VarError::NotPresent)
    ) {
        stage.compositor = Compositor::new(&gpu).ok();
    }
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    loop {
        match input::receive(&mut input) {
            Ok(Command::Release(id, ordinal)) => release(&mut pool, id, Some(ordinal))?,
            Ok(cmd) => {
                let request = match cmd {
                    Command::Batch(id, jobs) => Request {
                        id,
                        jobs,
                        layers: None,
                    },
                    Command::Composite(id, jobs, layers) => Request {
                        id,
                        jobs,
                        layers: Some(layers),
                    },
                    Command::Release(..) => unreachable!(),
                };
                let id = request.id;
                if pool.iter().any(|s| s.batch == id) {
                    writeln!(output, "ERR {id} {:08x}", E_FAIL.0)?;
                    output.flush()?;
                    continue;
                }
                match stage.render(&gpu, &workers, &mut pool, pid, request) {
                    Ok(line) => writeln!(output, "{line}")?,
                    Err(e) => {
                        release(&mut pool, id, None)?;
                        writeln!(output, "ERR {id} {:08x}", e.code().0)?;
                    }
                }
                output.flush()?;
            }
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e.into()),
        }
    }
    // Balance COM/MF on each decode thread before the process exits.
    for lane in workers {
        drop(lane.send);
        let _ = lane.worker.join();
    }
    Ok(())
}
