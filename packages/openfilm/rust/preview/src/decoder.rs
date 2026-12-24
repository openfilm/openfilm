//! Synchronous Media Foundation HEVC decoder. Keep the decoder sample alive
//! until the renderer fences its GPU reads. Never fall back to CPU pixels.
mod planar;
pub(super) mod seek;
use crate::composite::DecoderViews;
use crate::control::Cancel;
use std::mem::ManuallyDrop;
use std::ptr::{copy_nonoverlapping, null_mut};
use windows::{
    Win32::{
        Foundation::{E_INVALIDARG, E_UNEXPECTED},
        Graphics::{Direct3D11::*, Dxgi::Common::DXGI_FORMAT_P010},
        Media::MediaFoundation::*,
        System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoTaskMemFree, CoUninitialize},
    },
    core::{Interface, Result},
};

struct Runtime;

impl Runtime {
    fn start() -> Result<Self> {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            if let Err(e) = MFStartup(MF_VERSION, MFSTARTUP_FULL) {
                CoUninitialize();
                return Err(e);
            }
        }
        Ok(Self)
    }
}
impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe {
            let _ = MFShutdown();
            CoUninitialize();
        }
    }
}
thread_local! {
    static RUNTIME: Result<Runtime> = Runtime::start();
}

/// Call on each decoder thread. Balanced once at thread shutdown.
pub fn init() -> Result<()> {
    RUNTIME.with(|r| r.as_ref().map(|_| ()).map_err(Clone::clone))
}

fn transforms() -> Result<Vec<IMFActivate>> {
    let input = MFT_REGISTER_TYPE_INFO {
        guidMajorType: MFMediaType_Video,
        guidSubtype: MFVideoFormat_HEVC,
    };
    let mut list = null_mut();
    let mut len = 0;
    // The Windows HEVC extension is a synchronous D3D-aware transform, even
    // when it uses DXVA. Do not filter it out by asking for hardware MFTs.
    unsafe {
        MFTEnumEx(
            MFT_CATEGORY_VIDEO_DECODER,
            MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER,
            Some(&input),
            None,
            &mut list,
            &mut len,
        )?;
        let mut out = Vec::new();
        if !list.is_null() {
            for i in 0..len as usize {
                if let Some(a) = (*list.add(i)).take() {
                    out.push(a);
                }
            }
            CoTaskMemFree(Some(list.cast()));
        }
        Ok(out)
    }
}

pub type Picture = (ID3D11Texture2D, u32);
const MAX_OUTPUTS: usize = crate::input::BURST;

// A queue slot describes one real, unambiguous input picture. Never ask
// the transform for pictures outside this seek or infer adjacent PTS.
fn requested_times(packets: &[(i64, &[u8])], wanted: &[i64]) -> Result<[i64; MAX_OUTPUTS]> {
    if !(1..=MAX_OUTPUTS).contains(&wanted.len()) {
        return Err(E_INVALIDARG.into());
    }
    let mut times = [0; MAX_OUTPUTS];
    for (id, &pts) in wanted.iter().enumerate() {
        if wanted[..id].contains(&pts)
            || packets.iter().filter(|(time, _)| *time == pts).count() != 1
        {
            return Err(E_INVALIDARG.into());
        }
        times[id] = pts.checked_mul(10).ok_or(E_INVALIDARG)?;
    }
    Ok(times)
}

#[derive(Default)]
struct Rolling {
    packets: std::collections::VecDeque<(i64, Vec<u8>)>,
    active: bool,
    first: bool,
    end: bool,
    draining: bool,
    last: Option<i64>,
}
pub struct Decoder {
    views: Option<DecoderViews>,
    cancel: Cancel,
    planar: planar::History,
    retain: bool,
    sparse: seek::Cursor,
    rolling: Rolling,
    held: [Option<IMFSample>; MAX_OUTPUTS],
    mft: IMFTransform,
    activation: IMFActivate,
    _manager: IMFDXGIDeviceManager,
    device: ID3D11Device,
    width: u32,
    height: u32,
}

fn video_type(width: u32, height: u32) -> Result<IMFMediaType> {
    unsafe {
        let ty = MFCreateMediaType()?;
        ty.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        ty.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_HEVC)?;
        ty.SetUINT64(
            &MF_MT_FRAME_SIZE,
            (u64::from(width) << 32) | u64::from(height),
        )?;
        ty.SetUINT64(&MF_MT_FRAME_RATE, (30 << 32) | 1)?;
        ty.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1 << 32) | 1)?;
        ty.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        ty.SetUINT32(&MF_MT_MPEG2_PROFILE, 2)?;
        ty.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT2020.0 as u32)?;
        ty.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_HLG.0 as u32)?;
        ty.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT2020_10.0 as u32)?;
        ty.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
        Ok(ty)
    }
}

fn select_p010(mft: &IMFTransform) -> Result<()> {
    unsafe {
        for i in 0..32 {
            let ty = match mft.GetOutputAvailableType(0, i) {
                Ok(t) => t,
                Err(e) if e.code() == MF_E_NO_MORE_TYPES => break,
                Err(e) => return Err(e),
            };
            let subtype = ty.GetGUID(&MF_MT_SUBTYPE)?;
            if subtype == MFVideoFormat_P010 {
                mft.SetOutputType(0, &ty, 0)?;
                return Ok(());
            }
        }
        Err(MF_E_INVALIDMEDIATYPE.into())
    }
}

impl Decoder {
    pub fn views(&mut self, composed: bool) -> Option<DecoderViews> {
        if !composed {
            self.views = None;
        } else {
            self.views.get_or_insert_default();
        }
        self.views.clone()
    }

    pub fn new(device: &ID3D11Device, width: u32, height: u32) -> Result<Self> {
        init()?;
        let mut token = 0;
        let mut manager = None;
        unsafe {
            MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
        }
        let manager = manager.ok_or(E_UNEXPECTED)?;
        unsafe {
            manager.ResetDevice(device, token)?;
        }
        let input = video_type(width, height)?;
        let mut last = MF_E_TOPO_CODEC_NOT_FOUND.into();
        for activation in transforms()? {
            let attempt = (|| unsafe {
                let mft = activation.ActivateObject::<IMFTransform>()?;
                let attrs = mft.GetAttributes()?;
                if attrs.GetUINT32(&MF_SA_D3D11_AWARE)? == 0 {
                    return Err(MF_E_UNSUPPORTED_D3D_TYPE.into());
                }
                let _ = attrs.SetUINT32(&MF_LOW_LATENCY, 1);
                mft.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, manager.as_raw() as usize)?;
                mft.SetInputType(0, &input, 0)?;
                select_p010(&mft)?;
                mft.ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)?;
                Ok(mft)
            })();
            match attempt {
                Ok(mft) => {
                    return Ok(Self {
                        views: None,
                        cancel: Cancel::default(),
                        planar: Default::default(),
                        retain: false,
                        held: Default::default(),
                        rolling: Default::default(),
                        sparse: Default::default(),
                        mft,
                        activation,
                        _manager: manager,
                        device: device.clone(),
                        width,
                        height,
                    });
                }
                Err(e) => {
                    last = e;
                    let _ = unsafe { activation.ShutdownObject() };
                }
            }
        }
        Err(last)
    }

    #[cfg(test)]
    pub fn decode(
        &mut self,
        packets: &[(i64, &[u8])],
        target: i64,
    ) -> Result<(ID3D11Texture2D, u32)> {
        self.decode_group(packets, &[target])?
            .pop()
            .ok_or(E_UNEXPECTED.into())
    }

    /// Deliver validated slices in the order the transform produces them.
    /// The callback's index always refers to the caller's wanted list.
    pub fn run(
        &mut self,
        job: crate::input::Job,
        cancel: Cancel,
        mut send: impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        // A sibling may have observed cancellation after we delivered
        // the last picture. Never continue that batch's DPB. Keep the MFT
        // itself hot: each fresh seek or stream start flushes it below.
        cancel.check()?;
        let planar = self.retain && self.planar.begin(&job, &self.cancel);
        if self.cancel.stopped() {
            self.sparse.interrupted();
            self.rolling = Default::default();
        } else if self.cancel.discarded() {
            self.sparse = Default::default();
            self.rolling = Default::default();
        }
        self.cancel = cancel;
        let prior = std::mem::take(&mut self.sparse);
        if job.sparse.is_some() {
            return self.sparse_each(job, prior, &mut send);
        }
        drop(prior);
        if job.stream.is_some() {
            return self.advance_each(job, &mut send);
        }
        if planar {
            if let Some(sample) = self.planar.recall(&job) {
                #[cfg(test)]
                {
                    self.planar.hit = true;
                }
                self.held = Default::default();
                return self.emit(0, sample, &mut send);
            }
            self.planar.prepare();
        }
        let packets = job
            .packets
            .iter()
            .map(|(t, b)| (*t, b.as_slice()))
            .collect::<Vec<_>>();
        let result = self.seek_each(&packets, &job.wanted, &mut send);
        if planar {
            self.planar
                .finish(job, result.as_ref().ok().and(self.held[0].as_ref()));
        }
        result
    }

    /// Pin before notifying the renderer. The worker also keeps these
    /// samples on a subsequent error until the renderer has fenced the batch.
    fn emit(
        &mut self,
        slot: usize,
        sample: IMFSample,
        send: &mut impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        self.cancel.check()?;
        let picture = self.texture(&sample)?;
        let held = self.held.get_mut(slot).ok_or(E_INVALIDARG)?;
        if held.is_some() {
            return Err(MF_E_INVALID_TIMESTAMP.into());
        }
        *held = Some(sample);
        self.cancel.check()?;
        send(slot, picture)
    }

    #[cfg(test)]
    pub fn decode_group(
        &mut self,
        packets: &[(i64, &[u8])],
        wanted: &[i64],
    ) -> Result<Vec<Picture>> {
        let mut out: [Option<Picture>; MAX_OUTPUTS] = Default::default();
        self.seek_each(packets, wanted, &mut |slot, picture| {
            out[slot] = Some(picture);
            Ok(())
        })?;
        Ok(out.into_iter().flatten().collect())
    }

    fn seek_each(
        &mut self,
        packets: &[(i64, &[u8])],
        wanted: &[i64],
        send: &mut impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        self.held = Default::default();
        self.rolling = Rolling::default();
        let ticks = requested_times(packets, wanted)?;
        let ticks = &ticks[..wanted.len()];
        unsafe {
            self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0)?;
            self.mft
                .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            for (i, &(time, bytes)) in packets.iter().enumerate() {
                self.cancel.check()?;
                let sample = make_sample(time, bytes, i == 0)?;
                match self.feed(&sample) {
                    Ok(()) => {}
                    Err(e) if e.code() == MF_E_NOTACCEPTING => {
                        self.pull(ticks, send)?;
                        self.feed(&sample)?;
                    }
                    Err(e) => return Err(e),
                }
            }
            self.cancel.check()?;
            // A B picture can be displayed before both of the references
            // that produced it. Keep draining until the final slot is full.
            self.mft
                .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)?;
            self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)?;
            self.pull(ticks, send)?;
        }
        if self.held[..ticks.len()].iter().any(Option::is_none) {
            return Err(MF_E_INVALID_TIMESTAMP.into());
        }
        Ok(())
    }

    // Keep the HEVC DPB alive between playback batches. The host sends
    // decode order, while the clock and every output are in display order.
    // Stop pulling at the requested boundary: extra input remains compressed.
    #[cfg(test)]
    pub fn advance(&mut self, job: crate::input::Job) -> Result<Vec<Picture>> {
        let mut out = Vec::with_capacity(job.wanted.len());
        self.advance_each(job, &mut |_, picture| {
            out.push(picture);
            Ok(())
        })?;
        Ok(out)
    }

    fn advance_each(
        &mut self,
        job: crate::input::Job,
        send: &mut impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        let stream = job.stream.ok_or(E_INVALIDARG)?;
        self.held = Default::default();
        if stream.start {
            self.rolling = Rolling {
                active: true,
                first: true,
                ..Default::default()
            };
            unsafe {
                self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0)?;
                self.mft
                    .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            }
        }
        if !self.rolling.active
            || (self.rolling.end && !job.packets.is_empty())
            || self.rolling.packets.len() + job.packets.len() > 144
            || self
                .rolling
                .packets
                .iter()
                .chain(job.packets.iter())
                .map(|(_, b)| b.len())
                .sum::<usize>()
                > 24 << 20
            || !(1..=MAX_OUTPUTS).contains(&job.wanted.len())
        {
            return Err(E_INVALIDARG.into());
        }
        self.rolling.packets.extend(job.packets);
        self.rolling.end |= stream.end;
        for (slot, pts) in job.wanted.into_iter().enumerate() {
            if self.rolling.last.is_some_and(|t| t >= pts) {
                return Err(MF_E_INVALID_TIMESTAMP.into());
            }
            let ticks = pts.checked_mul(10).ok_or(E_INVALIDARG)?;
            // At most the initial RAP and a bounded reordering window
            // may precede a batch. Later gaps are stream errors.
            for _ in 0..320 {
                if let Some(sample) = self.output()? {
                    let time = unsafe { sample.GetSampleTime()? };
                    if time < ticks && self.rolling.last.is_none() {
                        continue;
                    }
                    if time != ticks {
                        return Err(MF_E_INVALID_TIMESTAMP.into());
                    }
                    self.emit(slot, sample, send)?;
                    self.rolling.last = Some(pts);
                    break;
                }
                self.cancel.check()?;
                if let Some((pts, data)) = self.rolling.packets.pop_front() {
                    let sample = make_sample(pts, &data, self.rolling.first)?;
                    self.feed(&sample)?;
                    self.rolling.first = false;
                } else if self.rolling.end && !self.rolling.draining {
                    unsafe {
                        self.mft
                            .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)?;
                        self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)?;
                    }
                    self.rolling.draining = true;
                } else {
                    return Err(MF_E_INVALID_TIMESTAMP.into());
                }
            }
            if self.held[slot].is_none() {
                return Err(E_UNEXPECTED.into());
            }
        }
        Ok(())
    }

    fn pull(
        &mut self,
        ticks: &[i64],
        send: &mut impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        for _ in 0..256 {
            let Some(sample) = self.output()? else {
                return Ok(());
            };
            let pts = unsafe { sample.GetSampleTime()? };
            let Some(id) = ticks.iter().position(|&t| t == pts) else {
                self.planar.observe(pts, sample);
                continue;
            };
            self.emit(id, sample, send)?;
            if self.held[..ticks.len()].iter().all(Option::is_some) {
                return Ok(());
            }
        }
        Err(E_UNEXPECTED.into())
    }

    #[inline]
    fn feed(&self, sample: &IMFSample) -> Result<()> {
        self.cancel.check()?;
        unsafe { self.mft.ProcessInput(0, sample, 0) }
    }

    fn output(&mut self) -> Result<Option<IMFSample>> {
        unsafe {
            for _ in 0..256 {
                self.cancel.check()?;
                let mut out = MFT_OUTPUT_DATA_BUFFER::default();
                let mut flags = 0;
                let status = self
                    .mft
                    .ProcessOutput(0, std::slice::from_mut(&mut out), &mut flags);
                // IMFTransform returns owned COM references even when signaling a
                // stream change. The bindings declare both fields ManuallyDrop.
                let sample = ManuallyDrop::into_inner(out.pSample);
                drop(ManuallyDrop::into_inner(out.pEvents));
                self.cancel.check()?;
                match status {
                    Err(e) if e.code() == MF_E_TRANSFORM_NEED_MORE_INPUT => return Ok(None),
                    Err(e) if e.code() == MF_E_TRANSFORM_STREAM_CHANGE => {
                        if let Some(views) = self.views.take() {
                            views.invalidate();
                        }
                        select_p010(&self.mft)?;
                        continue;
                    }
                    Err(e) => return Err(e),
                    Ok(()) => {}
                }
                let Some(sample) = sample else {
                    continue;
                };
                if sample
                    .GetUINT32(&MFSampleExtension_FrameCorruption)
                    .unwrap_or(0)
                    != 0
                {
                    return Err(MF_E_INVALIDMEDIATYPE.into());
                }

                return Ok(Some(sample));
            }
            Err(E_UNEXPECTED.into())
        }
    }

    fn texture(&self, sample: &IMFSample) -> Result<(ID3D11Texture2D, u32)> {
        unsafe {
            let dxgi = sample.GetBufferByIndex(0)?.cast::<IMFDXGIBuffer>()?;
            let mut p = null_mut();
            dxgi.GetResource(&ID3D11Texture2D::IID, &mut p)?;
            if p.is_null() {
                return Err(E_UNEXPECTED.into());
            }
            let tex = ID3D11Texture2D::from_raw(p);
            let slice = dxgi.GetSubresourceIndex()?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);
            if desc.Format != DXGI_FORMAT_P010
                || desc.MipLevels != 1
                || desc.ArraySize <= slice
                || desc.Width < self.width
                || desc.Height < self.height
                || tex.GetDevice()? != self.device
            {
                return Err(MF_E_UNSUPPORTED_D3D_TYPE.into());
            }

            Ok((tex, slice))
        }
    }
}
impl Drop for Decoder {
    fn drop(&mut self) {
        self.views = None;
        self.held = Default::default();
        self.sparse = Default::default();
        self.planar = Default::default();
        unsafe {
            let _ = self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
            let _ = self.mft.ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0);
            let _ = self.mft.ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, 0);
            let _ = self.activation.ShutdownObject();
        }
    }
}

fn make_sample(time: i64, bytes: &[u8], first: bool) -> Result<IMFSample> {
    let len = u32::try_from(bytes.len()).map_err(|_| E_INVALIDARG)?;
    if len == 0 {
        return Err(E_INVALIDARG.into());
    }
    unsafe {
        let sample = MFCreateSample()?;
        let buffer = MFCreateMemoryBuffer(len)?;
        let mut dst = null_mut();
        buffer.Lock(&mut dst, None, None)?;
        copy_nonoverlapping(bytes.as_ptr(), dst, bytes.len());
        buffer.Unlock()?;
        buffer.SetCurrentLength(len)?;
        sample.AddBuffer(&buffer)?;
        sample.SetSampleTime(time.checked_mul(10).ok_or(E_INVALIDARG)?)?;
        sample.SetSampleDuration(333_333)?;
        if first {
            sample.SetUINT32(&MFSampleExtension_Discontinuity, 1)?;
            sample.SetUINT32(&MFSampleExtension_CleanPoint, 1)?;
        }
        Ok(sample)
    }
}

#[cfg(test)]
#[path = "decoder_tests.rs"]
mod tests;

#[cfg(test)]
mod group_tests {
    use super::*;
    use crate::gpu::Gpu;
    use std::{path::Path, process::Command};

    #[test]
    fn requested_pictures_are_unique_and_present() {
        let packets: &[(i64, &[u8])] =
            &[(0, &[]), (4, &[]), (2, &[]), (1, &[]), (8, &[]), (8, &[])];
        assert_eq!(
            requested_times(packets, &[1, 4, 2]).unwrap()[..3],
            [10, 40, 20]
        );
        assert_eq!(
            requested_times(packets, &[1, 0, 2, 4]).unwrap()[..4],
            [10, 0, 20, 40]
        );
        for invalid in [&[][..], &[1, 1], &[1, 3], &[8], &[0; MAX_OUTPUTS + 1]] {
            assert!(requested_times(packets, invalid).is_err());
        }
        assert!(requested_times(&[(i64::MAX, &[])], &[i64::MAX]).is_err());
    }

    fn extract(file: &Path, args: &[&str]) -> Vec<u8> {
        let result = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-nostdin",
                "-noautorotate",
                "-hwaccel",
                "none",
                "-i",
            ])
            .arg(file)
            .args(["-map", "0:v:0"])
            .args(args)
            .arg("pipe:1")
            .output()
            .expect("ffmpeg");
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        result.stdout
    }

    // The six-camera fixture opens with decode order 0,4,2,1. Display
    // order 1,2,4 is different again from the requested order 1,4,2.
    #[test]
    #[ignore = "requires Windows HEVC hardware, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
    fn reordered_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
        let root =
            std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
        let gpu = Gpu::new()?;
        let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
        let mut slot = None;
        for camera in 1..=6 {
            let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
            // Cumulative packet boundaries come from demuxing the original,
            // independently of the host's HEVC dependency implementation.
            let mut prefix = Vec::new();
            let mut units = Vec::new();
            for count in 1..=13 {
                let bytes = extract(
                    &file,
                    &[
                        "-frames:v",
                        &count.to_string(),
                        "-c:v",
                        "copy",
                        "-bsf:v",
                        "hevc_mp4toannexb",
                        "-f",
                        "hevc",
                    ],
                );
                assert!(bytes.starts_with(&prefix) && bytes.len() > prefix.len());
                units.push(bytes[prefix.len()..].to_vec());
                prefix = bytes;
            }
            let packets = [0, 133333, 66667, 33333]
                .into_iter()
                .zip(units.iter().map(Vec::as_slice))
                .collect::<Vec<_>>();
            let output = decoder.decode_group(&packets, &[33333, 133333, 66667])?;
            let reference = extract(
                &file,
                &[
                    "-vf",
                    r"select=eq(n\,1)+eq(n\,2)+eq(n\,4)",
                    "-frames:v",
                    "3",
                    "-fps_mode",
                    "passthrough",
                    "-pix_fmt",
                    "p010le",
                    "-f",
                    "rawvideo",
                ],
            );
            let size = 3840 * 2160 * 3;
            assert_eq!(reference.len(), 3 * size);
            assert_eq!(output.len(), 3);
            for ((texture, slice), rank) in output.into_iter().zip([0, 2, 1]) {
                gpu.copy(&texture, slice, &mut slot)?;
                let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                assert!(
                    bytes == reference[rank * size..(rank + 1) * size],
                    "camera {camera}, rank {rank}"
                );
            }

            // Exercise the persistent MFT cursor across an IPC boundary,
            // a zero-packet tail and an explicit drain, then reset on
            // the next camera. These are independently demuxed original
            // pictures, including B pictures on each side of a P picture.
            let pts = |n: i64| (n * 1_000_000 + 15) / 30;
            let mut packets = [0, 4, 2, 1, 3, 8, 6, 5, 7, 12, 10, 9, 11]
                .into_iter()
                .map(pts)
                .zip(units)
                .collect::<Vec<_>>();
            let rest = packets.split_off(9);
            for (batch, packets) in [packets, rest, vec![], vec![], vec![], vec![]]
                .into_iter()
                .enumerate()
            {
                let first = batch * 2 + 1;
                let output = decoder.advance(crate::input::Job {
                    sparse: None,
                    stream: Some(crate::input::Stream {
                        start: batch == 0,
                        end: batch != 0,
                    }),
                    wanted: vec![pts(first as i64), pts(first as i64 + 1)],
                    packets,
                })?;
                assert_eq!(output.len(), 2);
                for (i, (texture, slice)) in output.into_iter().enumerate() {
                    let rank = match first + i {
                        1 => 0,
                        2 => 1,
                        4 => 2,
                        _ => continue,
                    };
                    gpu.copy(&texture, slice, &mut slot)?;
                    let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                    assert!(
                        bytes == reference[rank * size..(rank + 1) * size],
                        "stream camera {camera}, rank {rank}"
                    );
                }
            }
        }
        Ok(())
    }
}
