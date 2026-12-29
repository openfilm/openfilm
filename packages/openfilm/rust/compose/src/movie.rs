//! Footage. Each movie is read by the FFmpeg that is there for all else: one process, which hands over its pictures raw and
//! says the time of each. Which of them a frame shows is decided here, by those times alone.
use crate::list::{Result, Source};
use std::{
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{
        Arc, Mutex,
        mpsc::{Receiver, Sender, SyncSender, channel, sync_channel},
    },
    thread,
};

/// A command of this program's: on Windows without a window of its own.
pub fn command(name: &str) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(name);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    command
}

/// What a program has said last, for whoever asks why it ended.
pub fn heard(from: impl Read + Send + 'static, mut line: impl FnMut(&str) -> bool + Send + 'static) -> Arc<Mutex<String>> {
    let words = Arc::new(Mutex::new(String::new()));
    let said = words.clone();
    thread::spawn(move || {
        let mut from = BufReader::new(from);
        let mut one = Vec::new();
        while from.read_until(b'\n', &mut one).is_ok_and(|n| n > 0) {
            let text = String::from_utf8_lossy(&one);
            if !line(text.trim_end()) {
                let mut said = said.lock().unwrap();
                // Its first complaint is the one that says why; what follows is mostly about how it closes down.
                if said.len() < 2048 {
                    said.push_str(&text);
                }
            }
            one.clear();
        }
    });
    words
}

/// The next picture of a movie, or the one before once more.
pub enum Picture {
    New(Vec<u8>),
    Same,
}

/// A movie being read ahead of the drawing.
pub struct Movie {
    pictures: Receiver<Result<Picture>>,
    spent: Sender<Vec<u8>>,
    child: Arc<Mutex<Option<Child>>>,
}

impl Movie {
    pub fn open(file: PathBuf, times: Vec<i64>, source: Source) -> Self {
        let (out, pictures) = sync_channel(2);
        let (spent, back) = channel();
        let child = Arc::new(Mutex::new(None));
        let kept = child.clone();
        thread::spawn(move || {
            if let Err(why) = read(&file, &times, &source, &out, &back, &kept) {
                let _ = out.send(Err(format!("{}: {why}", file.display())));
            }
            finish(&kept);
        });
        Self { pictures, spent, child }
    }

    pub fn next(&self) -> Result<Picture> {
        self.pictures.recv().map_err(|_| "footage ended early".to_string())?
    }

    /// Room for a picture still to come.
    pub fn give(&self, bytes: Vec<u8>) {
        let _ = self.spent.send(bytes);
    }
}

impl Drop for Movie {
    fn drop(&mut self) {
        finish(&self.child);
    }
}

fn finish(child: &Mutex<Option<Child>>) {
    if let Some(mut child) = child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// What the filter says of a picture, in two lines: ` n: 12 pts: 400000 … s:1920x1080 …`, then ` color_range:tv color_space:bt709 …`.
#[derive(Debug, PartialEq)]
enum Said {
    Shown { at: i64, size: Option<[u32; 2]> },
    Colors { full: bool, matrix: Option<u32> },
}

fn said(line: &str) -> Option<Said> {
    let (_, about) = line.split_once("showinfo")?;
    let word = |name: &str| about.split_ascii_whitespace().find_map(|w| w.strip_prefix(name));
    if let Some((_, after)) = about.split_once(" n:").and_then(|(_, n)| n.split_once(" pts:")) {
        let size = word("s:").and_then(|s| s.split_once('x')).and_then(|(w, h)| Some([w.parse().ok()?, h.parse().ok()?]));
        return Some(Said::Shown { at: after.split_ascii_whitespace().next()?.parse().ok()?, size });
    }
    let matrix = match word("color_space:")? {
        "bt709" => Some(709),
        "smpte170m" | "bt470bg" => Some(601),
        "bt2020nc" => Some(2020),
        _ => None,
    };
    Some(Said::Colors { full: word("color_range:") == Some("pc"), matrix })
}

struct Decoder<'a> {
    pictures: ChildStdout,
    told: Receiver<Said>,
    words: Arc<Mutex<String>>,
    source: &'a Source,
}

impl<'a> Decoder<'a> {
    /// From `margin` seconds before `first`, or from the beginning.
    fn start(file: &Path, source: &'a Source, first: i64, margin: f64, child: &Mutex<Option<Child>>) -> Result<Self> {
        finish(child);
        let mut ffmpeg = command("ffmpeg");
        ffmpeg.args(["-hide_banner", "-nostats", "-nostdin", "-v", "info", "-xerror", "-noautorotate"]).args(&source.input).arg("-copyts");
        if margin.is_finite() {
            // It counts from where the file begins.
            ffmpeg.args(["-ss", &format!("{:.6}", first as f64 / 1e6 - margin - source.start)]);
        }
        let range = if source.full { "scale=in_range=full:out_range=full," } else { "" };
        let format = if source.deep { "p010le" } else { "nv12" };
        let filter = format!("{range}format={format},settb=1/1000000,showinfo=checksum=0");
        ffmpeg.arg("-i").arg(file).args(["-map", "0:v:0", "-vf", &filter, "-fps_mode", "passthrough", "-f", "rawvideo", "-flush_packets", "1", "pipe:1"]);
        let mut started = ffmpeg.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("no FFmpeg: {e}"))?;
        let (pictures, about) = (started.stdout.take().ok_or("no pipe")?, started.stderr.take().ok_or("no pipe")?);
        let (tell, told) = channel();
        let words = heard(about, move |line| said(line).is_some_and(|what| tell.send(what).is_ok()));
        *child.lock().unwrap() = Some(started);
        Ok(Self { pictures, told, words, source })
    }

    /// When the picture after those read is shown; none after the last. A file may be joined of others, whose pictures are
    /// not what its beginning says: those a browser shows each its own way.
    fn next(&self, child: &Mutex<Option<Child>>) -> Result<Option<i64>> {
        while let Ok(what) = self.told.recv() {
            match what {
                Said::Shown { at, size } if size.is_none_or(|s| s == [self.source.width, self.source.height]) => return Ok(Some(at)),
                Said::Colors { full, matrix } if (full, matrix) == (self.source.full, self.source.matrix) => (),
                _ => return Err("its pictures change on the way".into()),
            }
        }
        let ended = child.lock().unwrap().as_mut().map(Child::wait);
        match ended {
            Some(Ok(status)) if status.success() => Ok(None),
            _ => Err(self.words.lock().unwrap().lines().last().unwrap_or("it could not be read").to_string()),
        }
    }
}

fn read(file: &Path, times: &[i64], source: &Source, out: &SyncSender<Result<Picture>>, spent: &Receiver<Vec<u8>>, child: &Mutex<Option<Child>>) -> Result<()> {
    let size = source.width as usize * source.height as usize * 3 / 2 * if source.deep { 2 } else { 1 };
    let first = times[0];
    // The picture on show at a time came before it: two of them earlier, a longer way back for footage that keeps no
    // steady rate, and then from the beginning.
    let near = first as f64 / 1e6 - source.begins.max(source.start);
    let mut ways = [2.5 / source.rate.clamp(1.0, 1000.0), 4.0].into_iter().filter(|margin| *margin < near);
    let (mut decoder, mut next) = loop {
        let margin = ways.next().unwrap_or(f64::INFINITY);
        let decoder = Decoder::start(file, source, first, margin, child)?;
        let next = decoder.next(child);
        if !margin.is_finite() {
            break (decoder, next?);
        }
        if let Ok(Some(at)) = next
            && at <= first
        {
            break (decoder, Some(at));
        }
    };
    let mut current: Option<Vec<u8>> = None;
    let mut shown = false; // whether `current` went out already
    for &time in times {
        // The last picture stays when more is asked for, and the first when its own time is still to come.
        while let Some(at) = next
            && (at <= time || (current.is_none() && !shown))
        {
            let mut bytes = current.take().or_else(|| spent.try_recv().ok()).unwrap_or_else(|| vec![0; size]);
            decoder.pictures.read_exact(&mut bytes).map_err(|e| format!("a picture cut short: {e}"))?;
            (current, shown) = (Some(bytes), false);
            next = decoder.next(child)?;
        }
        let picture = match current.take() {
            Some(bytes) => Picture::New(bytes),
            None if shown => Picture::Same,
            None => return Err("no picture".into()),
        };
        shown = true;
        if out.send(Ok(picture)).is_err() {
            return Ok(());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_says_its_time() {
        let line = "[Parsed_showinfo_2 @ 0x600003c48000] n:  12 pts: 400000 pts_time:0.4     duration:  33333 fmt:nv12 cl:left sar:1/1 s:320x180 i:P";
        assert_eq!(said(line), Some(Said::Shown { at: 400000, size: Some([320, 180]) }));
        assert_eq!(said("[Parsed_showinfo_2 @ 0x1] config in time_base: 1/1000000, frame_rate: 30/1"), None);
        assert_eq!(said("[Parsed_showinfo_2 @ 0x1] n:   0 pts:NOPTS pts_time:NOPTS"), None);
        assert_eq!(said("Stream #0:0: Video: h264, n: 3 pts: 4"), None);
        let colors = |range, space| said(&format!("[Parsed_showinfo_2 @ 0x1] color_range:{range} color_space:{space} color_primaries:bt709 color_trc:bt709"));
        assert_eq!(colors("tv", "bt709"), Some(Said::Colors { full: false, matrix: Some(709) }));
        assert_eq!(colors("pc", "bt470bg"), Some(Said::Colors { full: true, matrix: Some(601) }));
        assert_eq!(colors("unknown", "unknown"), Some(Said::Colors { full: false, matrix: None }));
    }
}
