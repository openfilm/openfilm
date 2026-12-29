//! Draws the frames of a film on whatever graphics chip there is, from the list its planner makes of them: footage, photos,
//! grades, masks, blends, and the pages a browser drew. A job is one line of JSON on standard input (list.rs). Its pictures go
//! to an encoder this program starts, or raw to standard output, and a line on standard error says each is done.
mod cube;
mod draw;
mod gpu;
mod list;
mod movie;
mod output;
mod soon;
mod still;

use list::{Job, Pixels, Result};
use std::{io::BufRead, process::ExitCode, sync::Arc};
use wgpu::BufferUsages;

fn main() -> ExitCode {
    let said = match std::env::args().nth(1).as_deref() {
        Some("--about") => about(),
        None => run(),
        Some(word) => Err(format!("{word}?")),
    };
    match said {
        Ok(()) => ExitCode::SUCCESS,
        Err(why) => {
            eprintln!("openfilm-compose: {why}");
            ExitCode::FAILURE
        }
    }
}

/// Which chip draws, for whoever chooses between this program and another way.
fn about() -> Result<()> {
    let gpu = gpu::Gpu::new()?;
    let about = &gpu.about;
    println!(
        "{}",
        serde_json::json!({
            "version": list::VERSION, "name": about.name, "kind": format!("{:?}", about.device_type),
            "backend": about.backend.to_string(), "driver": about.driver_info, "deep": gpu.deep,
        })
    );
    Ok(())
}

fn run() -> Result<()> {
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).map_err(|e| e.to_string())?;
    let job: Job = serde_json::from_str(&line).map_err(|e| format!("no list: {e}"))?;
    drop(line);
    job.check()?;
    let job = Arc::new(job);
    let gpu = Arc::new(gpu::Gpu::new()?);
    let mut draw = draw::Draw::new(gpu.clone(), job.clone())?;
    let shape = output::Shape {
        width: job.width as usize,
        pixels: job.encode.as_ref().map_or(Pixels::Bgra, |e| e.pixels),
        covered: job.draft_layer,
    };
    let buffers = (0..output::FRAMES).map(|_| gpu.buffer(draw.bytes(), BufferUsages::MAP_READ | BufferUsages::COPY_DST)).collect();
    let mut output = output::Output::open(gpu.device.clone(), job.encode.as_ref(), shape, buffers)?;
    for index in 0..job.frames.len() {
        let buffer = output.room()?;
        let work = draw.frame(index, &buffer).map_err(|why| format!("frame {index}: {why}"))?;
        output.send(buffer, work)?;
    }
    output.finish()
}
