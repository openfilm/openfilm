//! Separate-process decoder. A command contains only bounded, host-verified
//! access units. The parent acknowledges texture releases by batch id and output ordinal.
mod composite;
mod gather;
mod schedule;
use composite::{Compositor, Layer};
use schedule::Clock;
mod decoder;
mod gpu;
mod input;
use decoder::{Decoder, Picture};
use gather::{Arrival, gather};
use gpu::{Gpu, Surface};
use input::{Command, Job, LANES, SLOTS};
use std::{
    io::{self, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    sync::mpsc::{self, Sender},
    thread,
};
use windows::{
    Win32::{
        Foundation::{E_FAIL, ERROR_BUSY},
        Graphics::Direct3D11::ID3D11Device,
    },
    core::Result,
};

struct Work {
    job: Job,
    reply: Sender<Result<Arrival<Picture>>>,
}
struct Lane {
    send: Sender<Work>,
    worker: thread::JoinHandle<()>,
}
fn start(device: ID3D11Device, lane: usize) -> Lane {
    let (send, jobs) = mpsc::channel::<Work>();
    let worker = thread::spawn(move || {
        let mut decoder = Decoder::new(&device, 3840, 2160).ok();
        let mut reset = false;
        while let Ok(Work { job, reply }) = jobs.recv() {
            // A new job is sent only after finish() succeeded. A failed
            // decode can still own earlier slices used by a queued dispatch.
            if reset {
                decoder = None;
            }
            // Keep the owner of any already submitted samples outside
            // the unwind boundary. Discard a failed decoder before reuse.
            let status = catch_unwind(AssertUnwindSafe(|| -> Result<()> {
                if decoder.is_none() {
                    decoder = Some(Decoder::new(&device, 3840, 2160)?);
                }
                decoder.as_mut().ok_or(E_FAIL)?.run(job, |slot, picture| {
                    reply
                        .send(Ok(Arrival {
                            lane,
                            slot,
                            picture,
                        }))
                        .map_err(|_| E_FAIL.into())
                })
            }))
            .unwrap_or_else(|_| Err(E_FAIL.into()));
            reset = status.is_err();
            if let Err(e) = status {
                let _ = reply.send(Err(e));
            }
        }
    });
    Lane { send, worker }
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
        // A previous fence may have timed out. Do not retire even idle
        // surfaces or send another job until those reads have completed.
        if let Some(c) = self.compositor.as_mut() {
            c.finish(gpu)?;
        }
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
        let mut slots = pool
            .iter_mut()
            .filter(|s| s.batch == 0)
            .take(stamps.len())
            .collect::<Vec<_>>();
        let mut counts = [0usize; LANES];
        let (reply, replies) = mpsc::channel();
        let submitted = lanes
            .iter()
            .zip(jobs)
            .enumerate()
            .try_for_each(|(i, (lane, job))| {
                counts[i] = job.wanted.len();
                lane.send
                    .send(Work {
                        job,
                        reply: reply.clone(),
                    })
                    .map_err(|_| windows::core::Error::from(E_FAIL))
            });
        // Only the current jobs have senders now. Channel closure marks
        // the end of this batch, never the beginning of the next one.
        drop(reply);
        let setup = submitted.and_then(|()| {
            if layers.is_some() && self.compositor.is_none() {
                self.compositor = Some(Compositor::new(gpu)?);
            }
            Ok(())
        });
        let scene_plan = if layers.is_some() {
            plan.as_slice()
        } else {
            &[]
        };
        let mut first = true;
        let gathered = gather(
            &counts[..n],
            scene_plan,
            replies,
            setup,
            |ordinal, sources| {
                self.compositor.as_mut().ok_or(E_FAIL)?.queue(
                    gpu,
                    sources,
                    layers.as_deref().ok_or(E_FAIL)?,
                    &mut slots[ordinal].surface,
                )?;
                // Submit the first ready row without waiting for completion.
                // Later dispatches and all decoder reads share a single fence.
                if first && scene_plan.len() > 1 {
                    unsafe { gpu.context.Flush() };
                    first = false;
                }
                Ok(())
            },
        );
        // This includes failed partial batches. The worker pins each MFT
        // sample until its next job, even if a later picture was corrupt.
        if let Some(c) = self.compositor.as_mut() {
            c.finish(gpu)?;
        }
        let planar = gathered?;
        if layers.is_none() {
            // Preserve the keyed P010 path's single submit, in wire order.
            if planar.len() == 1 {
                gpu.copy(&planar[0].0, planar[0].1, &mut slots[0].surface)?;
            } else {
                gpu.copy_batch(
                    planar
                        .iter()
                        .zip(&mut slots)
                        .map(|((tex, index), slot)| (tex, *index, &mut slot.surface)),
                )?;
            }
        }
        let mut response = format!("OK {id}");
        for (ordinal, (slot, pts)) in slots.into_iter().zip(stamps).enumerate() {
            slot.batch = id;
            slot.ordinal = ordinal;
            let handle = slot.surface.as_mut().ok_or(E_FAIL)?.share(parent)?;
            response.push_str(&format!(" {handle} {pts}"));
        }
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
        .map(|lane| start(gpu.device.clone(), lane))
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
