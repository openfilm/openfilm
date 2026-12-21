//! Separate-process decoder. A command contains only bounded, host-verified
//! access units. The parent acknowledges texture releases by batch id and output ordinal.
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
        Foundation::E_FAIL,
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
fn render(
    gpu: &Gpu,
    lanes: &[Lane],
    pool: &mut [Slot],
    parent: u32,
    id: u32,
    jobs: Vec<Job>,
) -> Result<String> {
    let n = jobs.len();
    let stamps = jobs
        .iter()
        .flat_map(|job| job.wanted.iter().copied())
        .collect::<Vec<_>>();
    if pool.iter().any(|s| s.batch == id)
        || pool.iter().filter(|s| s.batch == 0).count() < stamps.len()
    {
        return Err(E_FAIL.into());
    }

    for (lane, job) in lanes.iter().zip(jobs) {
        lane.send.send(job).map_err(|_| E_FAIL)?;
    }
    // Drain every reply on error, otherwise an abandoned camera could be
    // selected for a later time. The decoder keeps its sample until reuse.
    let outputs = lanes[..n]
        .iter()
        .map(|l| l.reply.recv().unwrap_or_else(|_| Err(E_FAIL.into())))
        .collect::<Vec<_>>();
    let outputs = outputs
        .into_iter()
        .collect::<Result<Vec<_>>>()?
        .into_iter()
        .flatten();
    let mut response = format!("OK {id}");
    for (ordinal, ((slot, output), pts)) in pool
        .iter_mut()
        .filter(|s| s.batch == 0)
        .zip(outputs)
        .zip(stamps)
        .enumerate()
    {
        let (texture, subresource) = output;
        gpu.copy(&texture, subresource, &mut slot.surface)?;
        slot.batch = id;
        slot.ordinal = ordinal;
        let handle = slot.surface.as_mut().ok_or(E_FAIL)?.share(parent)?;
        response.push_str(&format!(" {handle} {pts}"));
    }
    Ok(response)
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
            surface: None,
        }
    }; SLOTS];
    let workers = (0..LANES)
        .map(|_| start(gpu.device.clone()))
        .collect::<Vec<_>>();
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    loop {
        match input::receive(&mut input) {
            Ok(Command::Release(id, ordinal)) => release(&mut pool, id, Some(ordinal))?,
            Ok(Command::Batch(id, jobs)) => {
                match render(&gpu, &workers, &mut pool, pid, id, jobs) {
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
