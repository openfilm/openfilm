//! One frame after another, as the draw list says: plain footage in one pass, anything more a clip at a time over the
//! picture so far. The Mac's own is metal-render.swift with metal-looks.swift, and does the same in the same order.
use crate::{
    cube,
    gpu::{Call, Gpu, Step, Table, Work},
    list::{Behind, Fit, Job, Layer, Pixels, Result, Source, simple},
    movie::{Movie, Picture as Next},
    soon::Soon,
    still::{self, Bitmap},
};
use std::sync::Arc;
use wgpu::{Buffer, BufferUsages, SubmissionIndex, Texture, TextureFormat, TextureUsages, TextureView};

/// Where the kind of footage goes in a look, which only its reader knows, and which of a photo's halvings it is drawn from.
const KIND: usize = 19;
const HALVING: usize = 17;
/// Its effects start here, a row each but for a shadow's two.
const EFFECTS: usize = 144;
/// How many clips and photos are made ready before they show, and how many pages of the film are kept.
const AHEAD: usize = 3;
const PAGES: usize = 8;

/// A texture, and all of it as a shader sees it. Both are only names: the chip keeps the thing itself.
#[derive(Clone)]
struct Picture {
    texture: Texture,
    view: TextureView,
}

impl Picture {
    fn of(texture: Texture) -> Self {
        Self { view: texture.create_view(&Default::default()), texture }
    }
    fn size(&self) -> [u32; 2] {
        [self.texture.width(), self.texture.height()]
    }
}

/// A clip of footage being shown: its reader, the picture on show, and how many more times it is asked for.
struct Reel {
    movie: Movie,
    planes: Option<[Picture; 2]>,
    left: usize,
}

/// Where a frame's clip gets its colours: its picture's two textures, its size as shown, and for footage which kind it is.
struct Ink {
    first: Picture,
    second: TextureView,
    size: [f32; 2],
    kind: Option<f32>,
}

pub struct Draw {
    gpu: Arc<Gpu>,
    job: Arc<Job>,
    reels: Vec<Option<Reel>>,
    stills: Vec<Option<Soon<Picture>>>,
    /// The last frame each photo is in, and from how small a halving it is drawn at most.
    lasts: Vec<usize>,
    halvings: Vec<f32>,
    pages: Vec<(usize, Soon<Picture>)>,
    grades: Vec<Soon<Table>>,
    /// How many clips and photos were made ready so far.
    opened: [usize; 2],
    /// The picture being drawn, one put together aside of it, and what an encoder takes.
    stage: Buffer,
    both: Option<Buffer>,
    nv12: Option<Buffer>,
    /// Pictures painted aside. A frame's are free for the next one: the chip takes their work in order.
    spare: Vec<Picture>,
    /// Footage's textures no clip shows any more, and those that go there once this frame is on its way.
    planes: Vec<[Picture; 2]>,
    retired: Vec<[Picture; 2]>,
    blank: Picture,
}

/// Halves up, as Chromium snaps to a pixel.
fn whole(v: f32) -> f32 {
    (v + 0.5).floor()
}

/// What kind of footage it is to a shader (colors.wgsl). Its colours are the stage's as it says itself, or as the planner
/// knows, or go through a table to them.
fn kind(layer: &Layer, source: &Source) -> Result<f32> {
    let matrix = layer.matrix.or(source.matrix).unwrap_or(709);
    let known = source.display || layer.grade.is_some() || (layer.matrix.is_some() && matrix != 2020);
    if source.matrix.is_some_and(|m| m != matrix) || !known {
        return Err("plan: footage of unknown colours".into());
    }
    let bit = |on: bool, value: u32| if on { value } else { 0 };
    let all = bit(matrix == 601, 1) + 2 * source.turn + bit(matrix == 2020, 8) + bit(source.deep, 16) + bit(source.full, 32);
    Ok(all as f32)
}

/// Position a plain clip's fitted picture before applying its scale or mask. Chromium snaps the painted video's origin and
/// size independently to the page's pixels, then its corner to the stage's. Rounding only the far edge can add a line of
/// footage to a centered letterbox.
fn placed(layer: &Layer, params: &[f32], size: [f32; 2], kind: f32, raster: f32) -> Result<Vec<f32>> {
    let mut params = params.to_vec();
    let fits = [params[2] / size[0], params[3] / size[1]];
    for axis in 0..2 {
        let (at, size_of_box, scale) = (params[axis], params[2 + axis], params[8]);
        let fit = match layer.fit {
            Fit::Fill => fits[axis],
            Fit::Contain => fits[0].min(fits[1]),
            Fit::Cover => fits[0].max(fits[1]),
        };
        let extent = size[axis] * fit;
        let length = whole(extent / raster) * raster;
        if length <= 0.0 {
            return Err("footage of no size".into());
        }
        let offset = whole((size_of_box - extent) * params[4 + axis] / raster) * raster;
        params[4 + axis] = whole(at + size_of_box * 0.5 + (offset - size_of_box * 0.5) * scale);
        params[6 + axis] = length * scale;
    }
    params[11] = kind;
    Ok(params)
}

impl Draw {
    pub fn new(gpu: Arc<Gpu>, job: Arc<Job>) -> Result<Self> {
        if !gpu.deep && job.sources.iter().any(|s| s.deep) {
            return Err(format!("{} reads no footage of ten bits", gpu.about.name));
        }
        // What the first frames wait for: every step the film takes, and its grades.
        let mut steps = Vec::new();
        if job.frames.iter().any(|f| simple(f)) {
            steps.push(Step::Compose);
        }
        let stacked: Vec<&Layer> = job.frames.iter().filter(|f| !simple(f)).flatten().collect();
        if job.frames.iter().any(|f| !simple(f)) {
            steps.push(Step::Clear);
            if stacked.iter().any(|l| l.look.is_some() || l.behind.is_some()) {
                steps.push(Step::Look);
            }
            if stacked.iter().any(|l| l.params.is_some()) {
                steps.push(Step::Over);
            }
            if job.overlay.is_some() || job.overlays.is_some() {
                steps.push(Step::Ink);
            }
            if stacked.iter().any(|l| l.look.is_some_and(|i| (0..8).any(|k| job.looks[i][EFFECTS + 4 * k] >= 8.0))) {
                steps.extend([Step::Aside, Step::Resize, Step::Blur, Step::Tone, Step::Shadow, Step::Laid]);
            }
            if stacked.iter().any(|l| l.behind.is_some()) {
                steps.extend([Step::Around, Step::Opened, Step::Resize, Step::Blur, Step::Together]);
            }
            if job.draft_layer {
                steps.push(Step::Straighten);
            }
        }
        let encoded = job.encode.as_ref().is_some_and(|e| e.pixels == Pixels::Nv12);
        if encoded {
            steps.push(Step::To709);
        }
        gpu.ready(&steps);

        let mut lasts = vec![0; job.stills.len()];
        let mut halvings = vec![0f32; job.stills.len()];
        for (index, layers) in job.frames.iter().enumerate() {
            for layer in layers {
                if let Some(still) = layer.still {
                    lasts[still] = index;
                    halvings[still] = halvings[still].max(layer.look.map_or(0.0, |i| job.looks[i][HALVING]));
                }
            }
        }
        let grades = job.grades.iter().map(|files| {
            let (gpu, files) = (gpu.clone(), files.clone());
            Soon::new(move || cube::read(&files).map(|cubes| gpu.table(&cubes.values, cubes.edges)))
        });
        let (width, height) = (u64::from(job.width), u64::from(job.height));
        let own = |size| gpu.buffer(size, BufferUsages::STORAGE | BufferUsages::COPY_SRC);
        let blank = gpu.texture([1, 1], 1, TextureFormat::Rgba8Unorm, TextureUsages::TEXTURE_BINDING);
        Ok(Self {
            reels: job.movies.iter().map(|_| None).collect(),
            stills: job.stills.iter().map(|_| None).collect(),
            lasts,
            halvings,
            pages: Vec::new(),
            grades: grades.collect(),
            opened: [0; 2],
            stage: own(width * height * 4),
            both: None,
            nv12: encoded.then(|| own(width.div_ceil(4) * 4 * height * 3 / 2)),
            spare: Vec::new(),
            planes: Vec::new(),
            retired: Vec::new(),
            blank: Picture::of(blank),
            gpu,
            job,
        })
    }

    /// The bytes of one finished frame.
    pub fn bytes(&self) -> u64 {
        self.nv12.as_ref().unwrap_or(&self.stage).size()
    }

    /// Draw a frame, and have it copied to `out`.
    pub fn frame(&mut self, index: usize, out: &Buffer) -> Result<SubmissionIndex> {
        let (gpu, job) = (self.gpu.clone(), self.job.clone());
        let layers = &job.frames[index];
        self.prepare(index);
        let page = self.page(index)?;
        let mut work = gpu.work([job.width, job.height]);
        if simple(layers) {
            self.plain(&mut work, layers, page.as_ref())?;
        } else {
            self.stacked(&mut work, layers, page.as_ref())?;
        }
        if let Some(nv12) = &self.nv12 {
            let area = [job.width.div_ceil(4), job.height / 2];
            work.run(Step::To709, Call { area, stage: Some(nv12), other: Some(&self.stage), ..Default::default() })?;
        }
        let sent = work.send(Some((self.nv12.as_ref().unwrap_or(&self.stage), out)))?;
        // What this frame showed may be written over from now on: the chip does so after it.
        self.planes.append(&mut self.retired);
        for layer in layers {
            if let Some(movie) = layer.movie
                && self.reels[movie].as_ref().is_some_and(|r| r.left == 0)
            {
                self.planes.extend(self.reels[movie].take().and_then(|r| r.planes));
            }
            if let Some(still) = layer.still.filter(|&s| self.lasts[s] == index) {
                self.stills[still] = None;
            }
        }
        self.planes.truncate(8);
        Ok(sent)
    }

    /// Open the clips and photos whose cut comes near, so that nobody waits at it.
    fn prepare(&mut self, index: usize) {
        let (gpu, job) = (&self.gpu, &self.job);
        let layers = &job.frames[index];
        let near = |last: Option<usize>, all: usize| last.map_or(0, |i| i + 1).saturating_add(AHEAD - 1).min(all);
        while self.opened[0] < near(layers.iter().filter_map(|l| l.movie).max(), job.movies.len()) {
            let i = self.opened[0];
            let movie = &job.movies[i];
            self.reels[i] = Some(Reel { movie: Movie::open(movie.file.clone(), movie.times.clone(), job.sources[i].clone()), planes: None, left: movie.times.len() });
            self.opened[0] += 1;
        }
        while self.opened[1] < near(layers.iter().filter_map(|l| l.still).max(), job.stills.len()) {
            let i = self.opened[1];
            let (gpu, file, size, halving) = (gpu.clone(), job.stills[i].file.clone(), job.stills[i].size, self.halvings[i]);
            self.stills[i] = Some(Soon::new(move || uploaded(&gpu, &still::read(&file, size)?, halving.ceil() as u32)));
            self.opened[1] += 1;
        }
    }

    /// The film's page over a frame. The next ones are read meanwhile, and of many those kept that come back soonest.
    fn page(&mut self, index: usize) -> Result<Option<TextureView>> {
        let (gpu, job) = (self.gpu.clone(), self.job.clone());
        let at = |frame: usize| match (&job.overlay, &job.overlay_indices) {
            (Some(_), _) => Some(0),
            (_, Some(all)) => usize::try_from(all[frame]).ok(),
            _ => None,
        };
        let mut wanted = Vec::new();
        for frame in index..job.frames.len().min(index + 240) {
            if let Some(page) = at(frame).filter(|p| !wanted.contains(p)) {
                wanted.push(page);
                if wanted.len() == PAGES {
                    break;
                }
            }
            if job.overlay.is_some() {
                break;
            }
        }
        self.pages.retain(|(page, _)| wanted.contains(page));
        for &page in wanted.iter().take(AHEAD) {
            if self.pages.iter().all(|(p, _)| *p != page) {
                let (gpu, job) = (gpu.clone(), job.clone());
                let made = Soon::new(move || {
                    let png = job.overlays.as_ref().map(|all| &all[page]).or(job.overlay.as_ref()).ok_or("no page")?;
                    uploaded(&gpu, &still::page(png, [job.width, job.height])?, 0)
                });
                self.pages.push((page, made));
            }
        }
        let Some(page) = at(index) else { return Ok(None) };
        let one = self.pages.iter_mut().find(|(p, _)| *p == page).ok_or("no page")?;
        Ok(Some(one.1.get()?.view.clone()))
    }

    /// The next picture of a clip, on the chip.
    fn footage(&mut self, index: usize) -> Result<[Picture; 2]> {
        let source = &self.job.sources[index];
        let reel = self.reels[index].as_mut().filter(|r| r.left > 0).ok_or("footage asked for too often")?;
        reel.left -= 1;
        match reel.movie.next()? {
            Next::Same => reel.planes.clone().ok_or_else(|| "no picture".into()),
            Next::New(bytes) => {
                self.retired.extend(reel.planes.take());
                let formats = if source.deep { [TextureFormat::R16Unorm, TextureFormat::Rg16Unorm] } else { [TextureFormat::R8Unorm, TextureFormat::Rg8Unorm] };
                let size = [source.width, source.height];
                let free = self.planes.iter().position(|p| p[0].size() == size && p[0].texture.format() == formats[0]);
                let planes = free.map(|i| self.planes.swap_remove(i)).unwrap_or_else(|| {
                    [(size, formats[0]), ([size[0] / 2, size[1] / 2], formats[1])]
                        .map(|(size, format)| Picture::of(self.gpu.texture(size, 1, format, TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST)))
                });
                let (luma, chroma) = bytes.split_at(bytes.len() / 3 * 2);
                self.gpu.fill(&planes[0].texture, luma);
                self.gpu.fill(&planes[1].texture, chroma);
                reel.movie.give(bytes);
                reel.planes = Some(planes.clone());
                Ok(planes)
            }
        }
    }

    /// Footage and what a shader is to know of it.
    fn ink(&mut self, layer: &Layer, movie: usize) -> Result<Ink> {
        let [first, second] = self.footage(movie)?;
        let source = &self.job.sources[movie];
        let coded = [source.width as f32, source.height as f32];
        let turned = source.turn as usize % 2;
        Ok(Ink { first, second: second.view, size: [coded[turned], coded[1 - turned]], kind: Some(kind(layer, source)?) })
    }

    /// Plain footage, up to three clips of it, with the pages over them.
    fn plain(&mut self, work: &mut Work, layers: &[Layer], page: Option<&TextureView>) -> Result<()> {
        let (gpu, job) = (self.gpu.clone(), self.job.clone());
        let (mut values, mut held) = (Vec::new(), Vec::new());
        for layer in layers {
            let (Some(movie), Some(params)) = (layer.movie, &layer.params) else { return Err("a clip with no place".into()) };
            let ink = self.ink(layer, movie)?;
            values.extend(placed(layer, params, ink.size, ink.kind.unwrap_or(0.0), job.raster)?);
            held.extend([ink.first.view, ink.second]);
        }
        let mut from: Vec<&TextureView> = held.iter().collect();
        from.resize(6, &gpu.blank);
        from.push(page.unwrap_or(&gpu.blank));
        let on = |yes: bool| if yes { 1.0 } else { 0.0 };
        work.run(Step::Compose, Call {
            area: [job.width, job.height],
            how: [layers.len() as f32, on(page.is_some()), on(job.draft_layer), 0.0],
            values: &values,
            grade: layers.first().and_then(|l| l.grade).map(|g| self.grades[g].get()).transpose()?,
            from: &from,
            stage: Some(&self.stage),
            ..Default::default()
        })
    }

    /// Any other frame, one clip after another over the stage's black (or over nothing, for a clip drawn on its own).
    fn stacked(&mut self, work: &mut Work, layers: &[Layer], page: Option<&TextureView>) -> Result<()> {
        let job = self.job.clone();
        let area = [job.width, job.height];
        let stage = self.stage.clone();
        let opaque = if job.draft_layer { 0.0 } else { 1.0 };
        work.run(Step::Clear, Call { area, how: [opaque, 0.0, 0.0, 0.0], stage: Some(&stage), ..Default::default() })?;
        for layer in layers {
            // Its picture first: a photo's, or the next one of its footage.
            let ink = if let Some(movie) = layer.movie {
                self.ink(layer, movie)?
            } else {
                let first = match layer.still {
                    Some(still) => self.stills[still].as_mut().ok_or("a photo come too early")?.get()?.clone(),
                    // A page of one colour: nothing of its own to read.
                    None => self.blank.clone(),
                };
                let size = first.size().map(|n| n as f32);
                Ink { first, second: self.blank.view.clone(), size, kind: None }
            };
            let mut on = stage.clone();
            if let Some(behind) = &layer.behind {
                if behind.together.is_some() {
                    let both = self.both.get_or_insert_with(|| self.gpu.buffer(self.stage.size(), BufferUsages::STORAGE));
                    on = both.clone();
                    work.run(Step::Clear, Call { area, stage: Some(&on), ..Default::default() })?;
                }
                let back = self.backdrop(work, behind, &ink, layer.grade)?;
                self.look(work, &job.looks[behind.look], &back, &self.blank.view.clone(), None, &on)?;
                self.give(back);
            }
            if let Some(look) = layer.look {
                let mut values = job.looks[look].clone();
                if let Some(kind) = ink.kind {
                    if layer.size.map(|s| s.map(|n| n as f32)) != Some(ink.size) {
                        return Err("footage of another size than the page has".into());
                    }
                    values[KIND] = kind;
                }
                self.look(work, &values, &ink.first, &ink.second, layer.grade, &on)?;
            } else if let Some(params) = &layer.params {
                if job.draft_layer {
                    return Err("a plain clip on its own among others".into());
                }
                let values = placed(layer, params, ink.size, ink.kind.unwrap_or(0.0), job.raster)?;
                let grade = layer.grade.map(|g| self.grades[g].get()).transpose()?;
                work.run(Step::Over, Call { area, values: &values, grade, from: &[&ink.first.view, &ink.second], stage: Some(&on), ..Default::default() })?;
            }
            if let Some([shows, blend]) = layer.behind.as_ref().and_then(|b| b.together) {
                work.run(Step::Together, Call { area, how: [shows, blend, 0.0, 0.0], stage: Some(&stage), other: Some(&on), ..Default::default() })?;
            }
        }
        if let Some(page) = page {
            work.run(Step::Ink, Call { area, from: &[page], stage: Some(&stage), ..Default::default() })?;
        }
        if job.draft_layer {
            work.run(Step::Straighten, Call { area, stage: Some(&stage), ..Default::default() })?;
        }
        Ok(())
    }

    fn borrow(&mut self, size: [u32; 2]) -> Picture {
        if let Some(i) = self.spare.iter().position(|p| p.size() == size) {
            return self.spare.remove(i);
        }
        Picture::of(self.gpu.texture(size, 1, TextureFormat::Rgba16Float, TextureUsages::TEXTURE_BINDING | TextureUsages::STORAGE_BINDING))
    }

    fn give(&mut self, picture: Picture) {
        self.spare.push(picture);
        if self.spare.len() > 12 {
            self.spare.remove(0);
        }
    }

    /// Over all of a new picture of that size.
    fn pass(&mut self, work: &mut Work, step: Step, size: [u32; 2], call: Call) -> Result<Picture> {
        if size.iter().any(|n| !(1..=16384).contains(n)) {
            return Err("a picture too large to blur".into());
        }
        let to = self.borrow(size);
        work.run(step, Call { area: size, to: Some(&to.view), ..call })?;
        Ok(to)
    }

    /// Blurred by `s` pixels. A wide blur is worked out on a picture as small as makes it four of its pixels, brought there
    /// as the browser does: by halves, and the rest at the end or with the last of them when that is little, the middle of
    /// what is painted always between two pixels.
    fn softened(&mut self, work: &mut Work, picture: &Picture, middle: [f32; 2], s: f32) -> Result<Picture> {
        let net = (4.0 / s).min(1.0);
        let mut steps = 0;
        while ((1u32 << steps) as f32) < (1.0 / net).ceil() {
            steps += 1;
        }
        if steps > 0 && net * (1u32 << (steps - 1)) as f32 >= if steps == 1 { 0.999 } else { 0.9 } {
            steps -= 1;
        }
        let (mut from, mut at, mut share): (Option<Picture>, _, _) = (None, middle, 1.0);
        for step in 0..steps {
            let scale = if step < steps - 1 { 0.5 } else { net / share };
            let size = from.as_ref().unwrap_or(picture).size().map(|n| n as f32);
            let (mut low, mut first, mut small) = ([0.0; 2], [0.0; 2], [0; 2]);
            for axis in 0..2 {
                low[axis] = (at[axis] * scale).ceil();
                small[axis] = (low[axis] + ((size[axis] - at[axis]) * scale).ceil()) as u32;
                first[axis] = at[axis] - low[axis] / scale;
            }
            let how = [1.0 / scale, 1.0 / scale, first[0], first[1]];
            let view = from.as_ref().unwrap_or(picture).view.clone();
            let next = self.pass(work, Step::Resize, small, Call { how, from: &[&view], ..Default::default() })?;
            from.replace(next).into_iter().for_each(|p| self.give(p));
            (at, share) = (low, share * scale);
        }
        for way in [[1.0, 0.0], [0.0, 1.0]] {
            let how = [way[0], way[1], if steps > 0 { 4.0 } else { s }, 0.0];
            let last = from.as_ref().unwrap_or(picture).clone();
            let next = self.pass(work, Step::Blur, last.size(), Call { how, from: &[&last.view], ..Default::default() })?;
            from.replace(next).into_iter().for_each(|p| self.give(p));
        }
        let soft = from.ok_or("no blur")?;
        if steps == 0 {
            return Ok(soft);
        }
        let how = [share, share, at[0] - middle[0] * share, at[1] - middle[1] * share];
        let out = self.pass(work, Step::Resize, picture.size(), Call { how, from: &[&soft.view], ..Default::default() })?;
        self.give(soft);
        Ok(out)
    }

    /// The small picture of what a clip has behind it, from the clip's own.
    fn backdrop(&mut self, work: &mut Work, behind: &Behind, ink: &Ink, grade: Option<usize>) -> Result<Picture> {
        let reach = behind.blur.unwrap_or(0.0);
        let margin = (3.0 * reach).ceil() as u32;
        let mut picture = None;
        if behind.ink.is_none() {
            let size = behind.size.map(|n| n + 2 * margin);
            let all = size.map(|n| n as f32);
            let cover = (all[0] / ink.size[0]).max(all[1] / ink.size[1]);
            // A large photo from as small a halving of it as there is, not past what it is shrunk to.
            let halved = ((ink.first.texture.mip_level_count() - 1) as f32).min((-cover.log2()).max(0.0).floor());
            let how = [1.0 / (ink.size[0] * cover), 1.0 / (ink.size[1] * cover), ink.kind.unwrap_or(-1.0), halved];
            let to = self.borrow(size);
            let grade = grade.map(|g| self.grades[g].get()).transpose()?;
            work.run(Step::Around, Call { area: size, how, grade, from: &[&ink.first.view, &ink.second], to: Some(&to.view), ..Default::default() })?;
            let drawn = if reach > 0.0 {
                let soft = self.softened(work, &to, all.map(|n| n / 2.0), reach)?;
                self.give(to);
                soft
            } else {
                to
            };
            picture = Some(drawn);
        }
        let view = picture.as_ref().unwrap_or(&self.blank).view.clone();
        let mut values = behind.clear.unwrap_or_default().to_vec();
        values.push(margin as f32);
        let call = Call { ink: behind.ink.unwrap_or([0.0, 0.0, 0.0, -1.0]), values: &values, from: &[&view], ..Default::default() };
        let out = self.pass(work, Step::Opened, behind.size, call)?;
        picture.into_iter().for_each(|p| self.give(p));
        Ok(out)
    }

    /// One clip over the picture so far.
    fn look(&mut self, work: &mut Work, values: &[f32], first: &Picture, second: &TextureView, grade: Option<usize>, stage: &Buffer) -> Result<()> {
        let edges: Vec<i64> = values[24..32].iter().map(|&v| v as i64).collect();
        let (bounds, inside) = (&edges[..4], &edges[4..]);
        if bounds[0] < 0 || bounds[1] < 0 || bounds[2] > self.job.width.into() || bounds[3] > self.job.height.into() || bounds[2] <= bounds[0] || bounds[3] <= bounds[1] {
            return Err("a clip beside the stage".into());
        }
        let area = [(bounds[2] - bounds[0]) as u32, (bounds[3] - bounds[1]) as u32];
        let steps: Vec<[f32; 4]> = values[EFFECTS..].chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect();
        if steps.iter().all(|s| s[0] < 8.0) {
            let grade = grade.map(|g| self.grades[g].get()).transpose()?;
            return work.run(Step::Look, Call { area, values, grade, from: &[&first.view, second], stage: Some(stage), ..Default::default() });
        }
        let size = [inside[2] - inside[0], inside[3] - inside[1]].map(|n| u32::try_from(n).ok().filter(|n| (1..=16384).contains(n)));
        let [Some(w), Some(h)] = size else { return Err("a picture too large to blur".into()) };
        let size = [w, h];
        let middle = [(values[32] + values[34]) / 2.0 - values[28], (values[33] + values[35]) / 2.0 - values[29]];
        let mut picture = self.borrow(size);
        let table = grade.map(|g| self.grades[g].get()).transpose()?;
        work.run(Step::Aside, Call { area: size, values, grade: table, from: &[&first.view, second], to: Some(&picture.view), ..Default::default() })?;
        let mut i = 0;
        while i < steps.len() && steps[i][0] != 0.0 {
            let step = steps[i];
            let next = if step[0] == 8.0 {
                i += 1;
                if step[1] <= 0.0 {
                    continue;
                }
                self.softened(work, &picture, middle, step[1])?
            } else if step[0] == 9.0 {
                let ink = *steps.get(i + 1).ok_or("a shadow of no colour")?;
                i += 2;
                let soft = if step[3] > 0.0 { Some(self.softened(work, &picture, middle, step[3])?) } else { None };
                let view = soft.as_ref().unwrap_or(&picture).view.clone();
                let next = self.pass(work, Step::Shadow, size, Call { how: step, ink, from: &[&picture.view, &view], ..Default::default() })?;
                soft.into_iter().for_each(|p| self.give(p));
                next
            } else {
                let begins = i;
                while i < steps.len() && (1.0..=7.0).contains(&steps[i][0]) {
                    i += 1;
                }
                if i == begins {
                    return Err("an effect unknown here".into());
                }
                let how = [begins as f32, i as f32, 0.0, 0.0];
                self.pass(work, Step::Tone, size, Call { how, values, from: &[&picture.view], ..Default::default() })?
            };
            self.give(std::mem::replace(&mut picture, next));
        }
        work.run(Step::Laid, Call { area, values, from: &[&picture.view], stage: Some(stage), ..Default::default() })?;
        self.give(picture);
        Ok(())
    }
}

/// A picture on the chip, with as many halvings of itself as it is drawn from.
fn uploaded(gpu: &Gpu, from: &Bitmap, halvings: u32) -> Result<Picture> {
    let most = from.size[0].max(from.size[1]);
    if most > gpu.device.limits().max_texture_dimension_2d {
        return Err(format!("a photo larger than {} takes", gpu.about.name));
    }
    let levels = (halvings + 1).min(most.ilog2() + 1);
    let mut usage = TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST;
    if levels > 1 {
        usage |= TextureUsages::STORAGE_BINDING;
    }
    let texture = gpu.texture(from.size, levels, TextureFormat::Rgba8Unorm, usage);
    gpu.fill(&texture, &from.bytes);
    if levels > 1 {
        let view = |level| texture.create_view(&wgpu::TextureViewDescriptor { base_mip_level: level, mip_level_count: Some(1), ..Default::default() });
        let mut work = gpu.work([1, 1]);
        for level in 1..levels {
            let area = from.size.map(|n| (n >> level).max(1));
            work.run(Step::Halve, Call { area, from: &[&view(level - 1)], to: Some(&view(level)), ..Default::default() })?;
        }
        work.send(None)?;
    }
    Ok(Picture::of(texture))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn layer(fit: Fit) -> Layer {
        Layer { movie: Some(0), still: None, params: None, fit, look: None, size: None, grade: None, matrix: None, behind: None }
    }

    #[test]
    fn a_letterbox_lies_on_whole_pixels() {
        let mut params = vec![0.0; 56];
        params[..10].copy_from_slice(&[0.0, 0.0, 1920.0, 1080.0, 0.5, 0.5, 0.0, 0.0, 1.0, 1.0]);
        let out = placed(&layer(Fit::Contain), &params, [1080.0, 1920.0], 2.0, 1.0).unwrap();
        // 1080 × 0.5625 = 607.5 pixels across: 608 of them, from (1920 − 607.5) / 2 = 656.25.
        assert_eq!(out[4..8], [656.0, 0.0, 608.0, 1080.0]);
        assert_eq!(out[11], 2.0);
        let out = placed(&layer(Fit::Cover), &params, [1080.0, 1920.0], 0.0, 1.0).unwrap();
        assert_eq!(out[4..8], [0.0, -1167.0 + 0.0, 1920.0, 3413.0]);
    }

    #[test]
    fn footage_says_its_kind_or_is_refused() {
        let source = Source { width: 4, height: 4, turn: 1, deep: true, full: true, matrix: Some(601), display: false, start: 0.0, begins: 0.0, rate: 30.0, input: Vec::new() };
        let mut one = layer(Fit::Cover);
        assert!(kind(&one, &source).is_err());
        one.matrix = Some(601);
        assert_eq!(kind(&one, &source).unwrap(), 1.0 + 2.0 + 16.0 + 32.0);
        one.matrix = Some(709);
        assert!(kind(&one, &source).is_err());
        one.matrix = Some(2020);
        let source = Source { matrix: Some(2020), ..source };
        assert!(kind(&one, &source).is_err());
        one.grade = Some(0);
        assert_eq!(kind(&one, &source).unwrap(), 2.0 + 8.0 + 16.0 + 32.0);
    }
}
