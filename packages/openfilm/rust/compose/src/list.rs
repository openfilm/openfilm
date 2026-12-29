//! The draw list: what every frame of a part is made of. Written by the planner (plugins/film/lib/metal.mjs metalPlan),
//! described and checked in plugins/film/lib/draw-list.mjs, and drawn alike by this program and the Mac's own.
use serde::Deserialize;
use std::path::PathBuf;

pub type Result<T> = std::result::Result<T, String>;

/// The list's version this program was written for.
pub const VERSION: u32 = 1;
/// How many numbers a look is, and a plain clip's place.
pub const LOOK: usize = 176;
pub const PLAIN: usize = 56;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Job {
    pub version: u32,
    pub width: u32,
    pub height: u32,
    /// Delivery pixels to one of the page's; 1 when left out.
    #[serde(default = "one")]
    pub raster: f32,
    /// One clip on its own, kept with what shows through it.
    #[serde(default)]
    pub draft_layer: bool,
    /// The film's pages over the picture, as PNGs in base64.
    pub overlay: Option<String>,
    pub overlays: Option<Vec<String>>,
    pub overlay_indices: Option<Vec<i32>>,
    pub movies: Vec<Movie>,
    #[serde(default)]
    pub stills: Vec<Still>,
    #[serde(default)]
    pub looks: Vec<Vec<f32>>,
    /// Each the .cube files of one grade, in order.
    #[serde(default)]
    pub grades: Vec<Vec<PathBuf>>,
    pub frames: Vec<Vec<Layer>>,
    /// This program's own: what each movie is, as ffprobe says, and where the pictures go.
    pub sources: Vec<Source>,
    pub encode: Option<Encode>,
}

fn one() -> f32 {
    1.0
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Movie {
    pub file: PathBuf,
    /// Microseconds of the source in display order. The caller has already applied the seek nudge.
    pub times: Vec<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Still {
    pub file: PathBuf,
    /// Its size as the page has it: upright.
    pub size: [u32; 2],
}

#[derive(Deserialize, Default, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    #[default]
    Cover,
    Contain,
    Fill,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Layer {
    pub movie: Option<usize>,
    pub still: Option<usize>,
    /// Plain footage says where it goes itself. Anything more is one of the job's looks.
    pub params: Option<Vec<f32>>,
    #[serde(default)]
    pub fit: Fit,
    pub look: Option<usize>,
    /// The footage's size upright, as the page that placed this look has it.
    pub size: Option<[u32; 2]>,
    /// What its colours go through, one of the job's.
    pub grade: Option<usize>,
    /// How its numbers become colours, for footage that does not say it all itself: 709, 601 or 2020.
    pub matrix: Option<u32>,
    /// What it fills the stage behind it with. Neither params nor a look with it: that alone shows. Neither footage nor
    /// a photo, and it is a page of one colour.
    pub behind: Option<Behind>,
}

/// What a clip fills the stage behind it with.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Behind {
    /// Of a small picture over the stage.
    pub size: [u32; 2],
    /// How far its blur reaches in that, or the one colour it is.
    pub blur: Option<f32>,
    pub ink: Option<[f32; 4]>,
    /// Where the clip lies on it: two corners.
    pub clear: Option<[f32; 4]>,
    /// The look that lays it down, one of the job's.
    pub look: usize,
    /// The opacity and the blend of it and the clip as one.
    pub together: Option<[f32; 2]>,
}

#[derive(Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct Source {
    /// Its pictures as they are coded, before any turn.
    pub width: u32,
    pub height: u32,
    /// The quarter turns, clockwise, it asks to be shown at.
    pub turn: u32,
    /// Ten bits, and whether its numbers use all of their range.
    pub deep: bool,
    pub full: bool,
    /// How its numbers become colours, 709, 601 or 2020, where it says so, and whether those are the stage's own.
    pub matrix: Option<u32>,
    pub display: bool,
    /// Where the file begins and its pictures do, in seconds, and how many come in one.
    pub start: f64,
    pub begins: f64,
    pub rate: f64,
    /// What FFmpeg is told before the file: which chip decodes it.
    #[serde(default)]
    pub input: Vec<String>,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Pixels {
    Bgra,
    Nv12,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Encode {
    /// All FFmpeg is told: it reads the raw pictures from its standard input.
    pub args: Vec<String>,
    pub pixels: Pixels,
}

impl Layer {
    /// Whether one pass draws it: plain footage.
    fn plain(&self) -> bool {
        self.look.is_none() && self.behind.is_none()
    }
}

/// Whether one pass draws a frame: plain footage, up to three clips of it, the lowest graded or not.
pub fn simple(layers: &[Layer]) -> bool {
    layers.len() <= 3 && layers.iter().all(Layer::plain) && layers.iter().skip(1).all(|l| l.grade.is_none())
}

impl Job {
    /// Refuse what this program does not draw before anything of it is read.
    pub fn check(&self) -> Result<()> {
        let sure = |ok: bool, what: &str| if ok { Ok(()) } else { Err(format!("plan: {what}")) };
        sure(self.version == VERSION, "version")?;
        sure((1..=4096).contains(&self.width) && (1..=4096).contains(&self.height), "size")?;
        sure(self.raster > 0.0 && self.raster.is_finite(), "raster")?;
        sure(!self.frames.is_empty() && self.movies.len() <= 128 && self.stills.len() <= 256 && self.grades.len() <= 64, "length")?;
        sure(self.sources.len() == self.movies.len(), "sources")?;
        for (movie, source) in self.movies.iter().zip(&self.sources) {
            sure(!movie.times.is_empty() && movie.times[0] >= 0 && movie.times.is_sorted(), "times")?;
            sure(movie.file.is_absolute(), "files")?;
            let sized = |n: u32| (2..=8192).contains(&n) && n.is_multiple_of(2);
            sure(sized(source.width) && sized(source.height) && source.turn < 4, "footage")?;
            sure(source.matrix.is_none_or(|m| [709, 601, 2020].contains(&m)), "footage")?;
        }
        sure(self.looks.iter().all(|l| l.len() == LOOK && l.iter().all(|v| v.is_finite())), "looks")?;
        sure(self.grades.iter().all(|g| (1..=4).contains(&g.len()) && g.iter().all(|f| f.is_absolute())), "grades")?;
        sure(self.stills.iter().all(|s| s.file.is_absolute() && s.size.iter().all(|n| (1..=16384).contains(n))), "photos")?;
        if self.overlays.is_some() || self.overlay_indices.is_some() {
            let (pages, at) = (self.overlays.as_deref().unwrap_or(&[]), self.overlay_indices.as_deref().unwrap_or(&[]));
            sure(self.overlay.is_none() && pages.len() <= 64 && at.len() == self.frames.len(), "pages")?;
            sure(at.iter().all(|&i| i == -1 || (i >= 0 && (i as usize) < pages.len())), "pages")?;
        }
        // Every movie's times are asked for once each, in order, by the frames that show it.
        let mut asked = vec![0; self.movies.len()];
        for layers in &self.frames {
            sure(layers.len() <= 17, "layers")?;
            for l in layers {
                sure(l.look.is_none_or(|i| i < self.looks.len()), "looks")?;
                sure(l.grade.is_none_or(|i| i < self.grades.len()), "grades")?;
                sure(l.params.as_ref().is_none_or(|p| p.len() == PLAIN && p.iter().all(|v| v.is_finite())), "layers")?;
                if let Some(b) = &l.behind {
                    sure(b.look < self.looks.len() && b.size.iter().all(|n| (1..=4096).contains(n)), "fills")?;
                    sure((0.0..=512.0).contains(&b.blur.unwrap_or(0.0)), "fills")?;
                }
                match (l.movie, l.still) {
                    (Some(movie), None) => {
                        sure(movie < asked.len(), "movies")?;
                        asked[movie] += 1;
                        sure(l.params.is_some() || l.look.is_some() || l.behind.is_some(), "layers")?;
                    }
                    (None, Some(still)) => sure(still < self.stills.len() && l.params.is_none(), "photos")?,
                    (None, None) => sure(l.behind.as_ref().is_some_and(|b| b.ink.is_some()) && l.look.is_none(), "layers")?,
                    _ => sure(false, "layers")?,
                }
            }
        }
        sure(asked.iter().zip(&self.movies).all(|(n, m)| *n == m.times.len()), "movies")?;
        let paged = self.overlay.is_some() || self.overlays.is_some();
        sure(!self.draft_layer || (self.frames.iter().all(|l| l.len() <= 1) && !paged), "draft")?;
        // An encoder's picture has a colour for every two pixels each way.
        let even = self.width.is_multiple_of(2) && self.height.is_multiple_of(2);
        sure(self.encode.as_ref().is_none_or(|e| e.pixels != Pixels::Nv12 || (even && !self.draft_layer)), "encoder")
    }
}
