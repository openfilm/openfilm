//! Where finished pictures go: to an encoder of FFmpeg's, or as they are to whoever started this program. A thread of its own
//! waits for the chip and for the encoder, while the next frames are put together.
use crate::{
    list::{Encode, Pixels, Result},
    movie::{command, heard},
};
use std::{
    fs::File,
    io::Write,
    process::{Child, Stdio},
    sync::{
        Arc, Mutex,
        mpsc::{Receiver, Sender, SyncSender, channel, sync_channel},
    },
    thread::{self, JoinHandle},
};
use wgpu::{Buffer, Device, MapMode, PollType, SubmissionIndex};

/// How many frames are on their way at once.
pub const FRAMES: usize = 3;

pub struct Output {
    frames: Option<SyncSender<(Buffer, SubmissionIndex)>>,
    free: Receiver<Buffer>,
    thread: Option<JoinHandle<Result<()>>>,
}

/// How a finished frame lies in memory.
#[derive(Clone, Copy)]
pub struct Shape {
    pub width: usize,
    pub pixels: Pixels,
    /// Whether to say of each frame what of it is covered.
    pub covered: bool,
}

struct Encoder {
    child: Child,
    words: Arc<Mutex<String>>,
}

impl Output {
    pub fn open(device: Device, encode: Option<&Encode>, shape: Shape, buffers: Vec<Buffer>) -> Result<Self> {
        let mut encoder = None;
        let to: Box<dyn Write + Send> = if let Some(encode) = encode {
            let mut child = command("ffmpeg").args(&encode.args).stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| format!("no FFmpeg: {e}"))?;
            let (pipe, about) = (child.stdin.take().ok_or("no pipe")?, child.stderr.take().ok_or("no pipe")?);
            encoder = Some(Encoder { child, words: heard(about, |_| false) });
            Box::new(pipe)
        } else {
            Box::new(raw()?)
        };
        let (frames, coming) = sync_channel::<(Buffer, SubmissionIndex)>(FRAMES);
        let (back, free) = channel();
        for buffer in buffers {
            let _ = back.send(buffer);
        }
        let thread = thread::spawn(move || write(&device, shape, to, encoder, &coming, &back));
        Ok(Self { frames: Some(frames), free, thread: Some(thread) })
    }

    /// Room for the next frame, once one before it has gone out.
    pub fn room(&mut self) -> Result<Buffer> {
        match self.free.recv() {
            Ok(buffer) => Ok(buffer),
            Err(_) => Err(self.finish().err().unwrap_or_else(|| "the output ended".into())),
        }
    }

    pub fn send(&mut self, buffer: Buffer, work: SubmissionIndex) -> Result<()> {
        if self.frames.as_ref().is_some_and(|f| f.send((buffer, work)).is_ok()) {
            return Ok(());
        }
        Err(self.finish().err().unwrap_or_else(|| "the output ended".into()))
    }

    /// Wait for the last of it.
    pub fn finish(&mut self) -> Result<()> {
        self.frames.take();
        self.thread.take().map_or(Ok(()), |t| t.join().map_err(|_| "the output broke".to_string())?)
    }
}

/// Standard output without the library's own splitting into lines.
fn raw() -> Result<File> {
    let out = std::io::stdout();
    #[cfg(unix)]
    let own = std::os::fd::AsFd::as_fd(&out).try_clone_to_owned();
    #[cfg(windows)]
    let own = std::os::windows::io::AsHandle::as_handle(&out).try_clone_to_owned();
    own.map(File::from).map_err(|e| e.to_string())
}

fn write(device: &Device, shape: Shape, mut to: Box<dyn Write + Send>, encoder: Option<Encoder>, frames: &Receiver<(Buffer, SubmissionIndex)>, back: &Sender<Buffer>) -> Result<()> {
    let sent = (|| {
        for (buffer, work) in frames {
            let (tell, mapped) = channel();
            buffer.map_async(MapMode::Read, .., move |done| drop(tell.send(done)));
            device.poll(PollType::Wait { submission_index: Some(work), timeout: None }).map_err(|e| e.to_string())?;
            mapped.recv().map_err(|e| e.to_string())?.map_err(|e| e.to_string())?;
            let bytes = buffer.get_mapped_range(..).map_err(|e| e.to_string())?;
            let row = shape.width.div_ceil(4) * 4;
            if shape.pixels == Pixels::Nv12 && row != shape.width {
                // The chip wrote whole numbers of four pixels.
                for line in bytes.chunks_exact(row) {
                    to.write_all(&line[..shape.width]).map_err(|e| e.to_string())?;
                }
            } else {
                to.write_all(&bytes).map_err(|e| e.to_string())?;
            }
            if shape.covered { eprintln!("{}", coverage(&bytes, shape.width)) } else { eprintln!(".") }
            drop(bytes);
            buffer.unmap();
            let _ = back.send(buffer);
        }
        to.flush().map_err(|e| e.to_string())
    })();
    drop(to); // the encoder's end of the film
    if let Some(mut encoder) = encoder {
        if sent.is_err() && encoder.child.try_wait().ok().flatten().is_none() {
            let _ = encoder.child.kill();
        }
        let status = encoder.child.wait().map_err(|e| e.to_string())?;
        if !status.success() {
            thread::sleep(std::time::Duration::from_millis(20)); // its last words may still be on their way
            return Err(format!("the encoder ended: {}", encoder.words.lock().unwrap().trim()));
        }
    }
    sent
}

/// The least of what covers a pixel, one level of a shadow too, and the corners of all that is covered at all.
fn coverage(bytes: &[u8], width: usize) -> String {
    let (mut least, mut left, mut top, mut right, mut bottom) = (255, width, bytes.len() / width / 4, 0, 0);
    for (y, row) in bytes.chunks_exact(width * 4).enumerate() {
        let (mut first, mut last) = (None, 0);
        for (x, pixel) in row.chunks_exact(4).enumerate() {
            least = least.min(pixel[3]);
            if pixel[3] > 0 {
                first.get_or_insert(x);
                last = x + 1;
            }
        }
        if let Some(first) = first {
            (left, right, top, bottom) = (left.min(first), right.max(last), top.min(y), y + 1);
        }
    }
    format!("+{least} {left} {top} {right} {bottom}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_frame_says_what_it_covers() {
        let mut bytes = vec![0; 4 * 5 * 3];
        assert_eq!(coverage(&bytes, 5), "+0 5 3 0 0");
        bytes[4 * (5 + 2) + 3] = 1;
        bytes[4 * (10 + 3) + 3] = 255;
        assert_eq!(coverage(&bytes, 5), "+0 2 1 4 3");
        bytes.fill(255);
        assert_eq!(coverage(&bytes, 5), "+255 0 0 5 3");
    }
}
