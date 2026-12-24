//! Separate-process decoder. A command contains only bounded, host-verified
//! access units. The parent acknowledges texture releases by batch id and output ordinal.
mod composite;
mod control;
use control::{Action, Cancel, Reader};
mod publish;
use publish::Publisher;
mod gather;
mod schedule;
#[path = "decoder/split.rs"]
mod split;
use composite::{Checkpoint, Compositor, Layer};
use schedule::{Clock, Frame};
mod decoder;
mod gpu;
mod input;
use decoder::Decoder;
use gather::{Arrival, gather};
use gpu::{Gpu, Surface};
use input::{Job, LANES, SLOTS};
use std::{
    io::{self, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
        mpsc::{self, Sender},
    },
    thread,
};
use windows::{
    Win32::{
        Foundation::{E_FAIL, E_INVALIDARG, ERROR_BUSY, ERROR_CANCELLED},
        Graphics::Direct3D11::ID3D11Device,
    },
    core::Result,
};

struct Work {
    job: Job,
    composed: bool,
    lane: usize,
    offset: usize,
    helper: Option<Sender<Work>>,
    cancel: Cancel,
    reply: Sender<Result<Arrival<composite::Source>>>,
}
struct Lane {
    send: Sender<Work>,
    worker: thread::JoinHandle<()>,
    state: Arc<AtomicU8>,
}
fn start(device: ID3D11Device, lane: usize) -> Lane {
    spawn_worker(device, Some(lane)).expect("preview camera worker")
}
fn spawn_worker(device: ID3D11Device, primary: Option<usize>) -> io::Result<Lane> {
    let (send, jobs) = mpsc::channel::<Work>();
    let state = Arc::new(AtomicU8::new(0));
    let progress = state.clone();
    let name = primary.map_or_else(
        || "preview-gop".to_owned(),
        |i| format!("preview-camera-{i}"),
    );
    let worker = thread::Builder::new().name(name).spawn(move || {
        let open = || -> Result<Decoder> {
            let mut decoder = Decoder::new(&device, 3840, 2160)?;
            if primary.is_some() {
                decoder.enable_residency();
            }
            Ok(decoder)
        };
        let mut decoder = open().ok();
        if primary.is_none() && decoder.is_none() {
            return;
        }
        progress.store(split::READY, Ordering::Release);
        let mut reset = false;
        while let Ok(Work {
            mut job,
            composed,
            lane,
            mut offset,
            helper,
            reply,
            cancel,
        }) = jobs.recv()
        {
            // A new job is sent only after finish() succeeded. A failed
            // decode can still own earlier slices used by a queued dispatch.
            if reset {
                decoder = None;
            }
            // Keep the owner of any already submitted samples outside
            // the unwind boundary. Discard a failed decoder before reuse.
            let status = catch_unwind(AssertUnwindSafe(|| -> Result<()> {
                cancel.check()?;
                if decoder.is_none() {
                    decoder = Some(open()?);
                }
                let decoder = decoder.as_mut().ok_or(E_FAIL)?;
                if let Some(helper) = helper
                    && let Some(plan) = split::Plan::new(&job)
                    && !decoder.prefers_reuse(&job)
                {
                    let (older, newer) = plan.divide(job);
                    cancel.check()?;
                    helper
                        .send(Work {
                            lane,
                            composed,
                            job: older.0,
                            offset: older.1,
                            helper: None,
                            cancel: cancel.clone(),
                            reply: reply.clone(),
                        })
                        .map_err(|_| E_FAIL)?;
                    (job, offset) = newer;
                }
                let views = decoder.views(composed);
                decoder.run(job, cancel, |slot, picture| {
                    reply
                        .send(Ok(Arrival {
                            lane,
                            slot: offset + slot,
                            picture: (picture, views.clone()),
                        }))
                        .map_err(|_| E_FAIL.into())
                })
            }))
            .unwrap_or_else(|_| Err(E_FAIL.into()));
            reset = status
                .as_ref()
                .is_err_and(|e| e.code() != ERROR_CANCELLED.to_hresult());
            if primary.is_none() && (status.is_ok() || reset) {
                // Cancellation alone keeps the same MFT and its DPB.
                progress.store(
                    if reset { split::READY } else { split::DECODED },
                    Ordering::Release,
                );
            }
            if let Err(e) = status {
                let _ = reply.send(Err(e));
            }
        }
    })?;
    Ok(Lane {
        send,
        worker,
        state,
    })
}
/// A PART is a real presentation lease. Its terminal OK repeats the same
/// handle; an ERR rolls back only the handles the parent has never seen.
#[derive(Default)]
struct Lease {
    batch: u32,
    ordinal: usize,
    handle: u64,
    early: bool,
}
impl Lease {
    fn claim(
        &mut self,
        id: u32,
        ordinal: usize,
        duplicate: impl FnOnce() -> Result<u64>,
    ) -> Result<u64> {
        // Slot zero can be reserved even if the checkpoint failed before
        // PART. Keep it rollback-eligible and reuse its handle for OK.
        if self.batch == 0 {
            let handle = duplicate()?;
            *self = Self {
                batch: id,
                ordinal,
                handle,
                early: false,
            };
        } else if ordinal != 0 || self.batch != id || self.ordinal != ordinal {
            return Err(E_FAIL.into());
        }
        Ok(self.handle)
    }

    fn releasable(&self, id: u32, ordinal: Option<usize>) -> bool {
        self.batch == id && ordinal.map_or(!self.early, |i| i == self.ordinal)
    }
}

#[derive(Default)]
struct Slot {
    lease: Lease,
    composed: bool,
    surface: Option<Surface>,
}
impl Slot {
    // Allow one six-camera P010 set (~142 MiB) or two RGBA16F targets
    // (~127 MiB) to survive a handoff. DXGI already counts these. Leave
    // at least 1 GiB free after all possible new surfaces, including any
    // not yet requested in a staged planar tail.
    fn spare_limit(composed: bool, fresh: usize, headroom: Option<u64>) -> usize {
        let mib = if composed { 64 } else { 24 };
        let reserve = (1024 + fresh as u64 * mib) << 20;
        if headroom.is_none_or(|free| free < reserve) {
            0
        } else if composed {
            LANES
        } else {
            2
        }
    }

    // The six planar sinks can still lease the first slots while we start
    // composing into higher slots. Once those low indices come back, fill
    // holes only after using existing surfaces of the requested format.
    // A lease is indexed by (batch, ordinal), never by its pool position.
    fn reserve_free(
        pool: &mut [Self],
        composed: bool,
        maximum: usize,
        headroom: impl FnOnce() -> Option<u64>,
    ) -> Vec<&mut Self> {
        let mut free = Vec::with_capacity(pool.len());
        free.extend(pool.iter_mut().filter(|s| s.lease.batch == 0));
        // Reuse matching surfaces, then holes, then reclaim the other
        // format. Never change an outstanding Chromium lease.
        free.sort_by_key(|s| match &s.surface {
            Some(_) if s.composed == composed => 0,
            None => 1,
            Some(_) => 2,
        });
        let count = maximum.min(free.len());
        let first_spare =
            count.max(free.partition_point(|s| s.surface.is_none() || s.composed == composed));
        for slot in &mut free[..count] {
            if slot.composed != composed {
                slot.surface = None;
                slot.composed = composed;
            }
        }
        // No pressure query on the normal single-format path.
        if first_spare < free.len() {
            let fresh = free[..count].iter().filter(|s| s.surface.is_none()).count();
            let keep = Self::spare_limit(composed, fresh, headroom());
            for slot in free.iter_mut().skip(first_spare + keep) {
                slot.surface = None;
            }
        }
        free.truncate(count);
        free
    }

    fn share(&mut self, id: u32, ordinal: usize, parent: u32) -> Result<u64> {
        self.lease.claim(id, ordinal, || {
            self.surface.as_mut().ok_or(E_FAIL)?.share(parent)
        })
    }
}
fn release(pool: &mut [Slot], id: u32, ordinal: Option<usize>) -> Result<()> {
    for slot in pool.iter_mut().filter(|s| s.lease.releasable(id, ordinal)) {
        if let Some(s) = slot.surface.as_mut() {
            s.release()?;
        }
        slot.lease = Lease::default();
    }
    Ok(())
}

fn early_target(enabled: bool, ordinal: usize, outstanding: usize) -> bool {
    enabled && ordinal == 0 && outstanding >= 2
}
#[derive(Default)]
struct Stage {
    compositor: Option<Compositor>,
    helpers: split::Pool,
    clock: Clock,
    phase: &'static str,
}
struct Request {
    id: u32,
    lanes: usize,
    jobs: Vec<Job>,
    tail: Option<mpsc::Receiver<Job>>,
    layers: Option<Vec<Layer>>,
    progressive: bool,
    cancel: Cancel,
}

// No GPU submission until all lanes have passed their PTS checks. A
// disconnected tail is an incomplete batch, never a shorter valid one.
fn dispatch(
    jobs: Vec<Job>,
    tail: Option<mpsc::Receiver<Job>>,
    n: usize,
    plan: &mut [Frame],
    cancel: &Cancel,
    mut send: impl FnMut(usize, Job) -> Result<()>,
) -> Result<()> {
    let staged = tail.is_some();
    let mut incoming = jobs.into_iter().chain(tail.into_iter().flatten());
    for i in 0..n {
        cancel.check()?;
        let job = incoming.next().ok_or(E_INVALIDARG)?;
        if staged && i != 0 {
            cancel.check()?;
            if !plan.is_empty() {
                Frame::bind(plan, i, &job)?;
            }
        }
        send(i, job)?;
    }
    Ok(())
}

impl Stage {
    fn render(
        &mut self,
        gpu: &Gpu,
        lanes: &[Lane],
        pool: &mut [Slot],
        parent: u32,
        request: Request,
        publisher: &Publisher<Checkpoint>,
    ) -> Result<String> {
        let Request {
            id,
            lanes: n,
            jobs,
            tail,
            layers,
            progressive,
            cancel,
        } = request;
        cancel.check()?;
        // A previous fence may have timed out. Do not retire even idle
        // surfaces or send another job until those reads have completed.
        self.phase = "fence";
        if let Some(c) = self.compositor.as_mut() {
            c.finish(gpu)?;
        }
        self.phase = "setup";
        let staged_planar = layers.is_none() && tail.is_some();
        let (mut plan, next) = if tail.is_some() && !staged_planar {
            (Frame::rows(&jobs[0])?, Clock::default())
        } else if layers.is_some() || jobs[0].stream.is_some() {
            self.clock.plan(&jobs)?
        } else {
            (Vec::new(), Clock::default())
        };
        let mut stamps = if layers.is_some() {
            plan.iter().map(|row| row.pts).collect::<Vec<_>>()
        } else if staged_planar {
            Vec::with_capacity(n * 3)
        } else {
            jobs.iter()
                .flat_map(|job| job.wanted.iter().copied())
                .collect::<Vec<_>>()
        };
        // Each RGB16F surface is ~63 MiB. Allow the sink and a bounded
        // motion window, never the much larger planar lease budget.
        if layers.is_some()
            && stamps.len()
                + pool
                    .iter()
                    .filter(|s| s.composed && s.lease.batch != 0)
                    .count()
                > 18
        {
            return Err(ERROR_BUSY.to_hresult().into());
        }
        // Reserve at least one output per camera. A planar request can
        // also ask for two references per lane. Their counts arrive with
        // the tail, so check each addition before dispatching that lane.
        let minimum = if staged_planar { n } else { stamps.len() };
        let maximum = if staged_planar { n * 3 } else { stamps.len() };
        let mut slots =
            Slot::reserve_free(pool, layers.is_some(), maximum, || gpu.local_headroom());
        if slots.len() < minimum {
            return Err(ERROR_BUSY.to_hresult().into());
        }
        // A busy retry cannot advance the decode cursor. Once work starts
        // only a successful complete batch may establish continuity.
        self.clock = Clock::default();
        let mut counts = [0usize; LANES];
        // Only after the previous batch fence can helper decoders release
        // their pinned pictures, or receive another job.
        let fresh = slots.iter().filter(|s| s.surface.is_none()).count();
        self.helpers.prepare(gpu, &jobs[0], fresh, n);
        let (reply, replies) = mpsc::channel();
        let submitted = dispatch(jobs, tail, n, &mut plan, &cancel, |i, job| {
            if staged_planar {
                if stamps.len() + job.wanted.len() + (n - i - 1) > slots.len() {
                    return Err(ERROR_BUSY.to_hresult().into());
                }
                stamps.extend_from_slice(&job.wanted);
            }
            counts[i] = job.wanted.len();
            lanes[i]
                .send
                .send(Work {
                    lane: i,
                    composed: layers.is_some(),
                    offset: 0,
                    helper: self.helpers.for_lane(i),
                    job,
                    reply: reply.clone(),
                    cancel: cancel.clone(),
                })
                .map_err(|_| windows::core::Error::from(E_FAIL))
        });
        // Only the current jobs have senders now. Channel closure marks
        // the end of this batch, never the beginning of the next one.
        drop(reply);
        slots.truncate(stamps.len());
        let setup = submitted.and_then(|()| {
            cancel.check()?;
            if layers.is_some() {
                if self.compositor.is_none() {
                    self.compositor = Some(Compositor::new(gpu)?);
                }
                // Prepare the requested picture. Speculative references
                // stay lazy so their allocations cannot hold up the target.
                Surface::reserve(gpu, &mut slots[0].surface, true)?;
            } else if staged_planar {
                // The entire planar batch is delivered atomically.
                for slot in &mut slots {
                    cancel.check()?;
                    Surface::reserve(gpu, &mut slot.surface, false)?;
                }
            }
            Ok(())
        });
        let scene_plan = if layers.is_some() {
            plan.as_slice()
        } else {
            &[]
        };
        let mut pending = None;
        let mut outstanding = scene_plan.len();
        if setup.is_ok() {
            self.phase = "decode";
        }
        let gathered = gather(
            &counts[..n],
            scene_plan,
            replies,
            setup,
            |ordinal, sources| {
                cancel.check()?;
                self.phase = "queue";
                let compositor = self.compositor.as_mut().ok_or(E_FAIL)?;
                compositor.queue(
                    gpu,
                    sources,
                    layers.as_deref().ok_or(E_FAIL)?,
                    &mut slots[ordinal].surface,
                )?;
                outstanding -= 1;
                if early_target(progressive, ordinal, outstanding) {
                    cancel.check()?;
                    self.phase = "publish";
                    let marker = compositor.checkpoint()?;
                    let target = &mut slots[ordinal];
                    target.share(id, ordinal, parent)?;
                    cancel.check()?;
                    pending =
                        Some(publisher.submit(marker, &cancel, &target.lease, stamps[ordinal])?);
                } else if outstanding > 0 && outstanding + 1 == scene_plan.len() {
                    // Start the first row without an additional wait.
                    unsafe { gpu.context.Flush() };
                }
                self.phase = "decode";
                Ok(())
            },
        );
        // This includes failed partial batches. The worker pins each MFT
        // sample until its next job, even if a later picture was corrupt.
        let finished = self.compositor.as_mut().map_or(Ok(()), |c| c.finish(gpu));
        // Do not return (or reuse a lease) until *both* completion paths
        // have settled. The marker may have passed even on a later error.
        let phase = if finished.is_err() {
            "fence"
        } else {
            "publish"
        };
        let synced = match pending {
            Some(p) => p.complete(&mut slots[0].lease, finished),
            None => finished,
        };
        if synced.is_err() {
            self.phase = phase;
        }
        synced?;
        cancel.check()?;
        let planar = gathered?;
        if layers.is_none() {
            self.phase = "copy";
            // Preserve the keyed P010 path's single submit, in wire order.
            if planar.len() == 1 {
                let ((tex, index), _) = &planar[0];
                gpu.copy(tex, *index, &mut slots[0].surface)?;
            } else {
                gpu.copy_batch(
                    planar
                        .iter()
                        .zip(&mut slots)
                        .map(|(((tex, index), _), slot)| (tex, *index, &mut slot.surface)),
                )?;
            }
        }
        self.phase = "share";
        let mut response = format!("OK {id}");
        for (ordinal, (slot, pts)) in slots.into_iter().zip(stamps).enumerate() {
            cancel.check()?;
            let handle = slot.share(id, ordinal, parent)?;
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
    let mut pool: [Slot; SLOTS] = std::array::from_fn(|_| Slot::default());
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
    let input = Reader::start(io::stdin());
    let publisher = Publisher::start(io::stdout(), Checkpoint::wait)?;
    // The publishing thread flushes before we acquire stdout for OK or ERR.
    let mut output = io::stdout();
    let run = (|| -> std::result::Result<(), Box<dyn std::error::Error>> {
        while let Some(command) = input.next() {
            match command {
                Action::Release(id, ordinal) => release(&mut pool, id, Some(ordinal))?,
                Action::Render(request) => {
                    let id = request.id;
                    let cancel = request.cancel.clone();
                    let duplicate = pool.iter().any(|s| s.lease.batch == id);
                    let result = if duplicate {
                        stage.phase = "duplicate";
                        Err(E_FAIL.into())
                    } else {
                        stage.render(&gpu, &workers, &mut pool, pid, request, &publisher)
                    };
                    match cancel.close().and(result) {
                        Ok(line) => writeln!(output, "{line}")?,
                        Err(e) => {
                            if !duplicate {
                                cancel.reject();
                                if cancel.stopped() {
                                    stage.clock = Clock::default();
                                }
                                release(&mut pool, id, None)?;
                            }
                            if e.code() == E_FAIL {
                                writeln!(output, "ERR {id} 80004005:{}", stage.phase)?;
                            } else {
                                writeln!(output, "ERR {id} {:08x}", e.code().0)?;
                            }
                        }
                    }
                    output.flush()?;
                }
            }
        }
        input.finish()?;
        Ok(())
    })();
    // Balance COM/MF on each decode thread before the process exits.
    // Signal every camera before waiting for any one transform to retire.
    let joins: Vec<_> = workers.into_iter().map(|lane| lane.worker).collect();
    for worker in joins {
        let _ = worker.join();
    }
    run
}
