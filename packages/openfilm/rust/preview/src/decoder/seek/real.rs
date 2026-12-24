//! Compare reordered sparse bursts to software decoding of each original.
use super::*;
use crate::gpu::Gpu;
use std::{path::Path, process::Command};

fn extract(file: &Path, input: &[&str], args: &[&str]) -> Vec<u8> {
    let result = Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-nostdin",
            "-noautorotate",
            "-hwaccel",
            "none",
        ])
        .args(input)
        .arg("-i")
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

struct Source {
    config: Vec<u8>,
    packets: Vec<(i64, Vec<u8>)>,
}

// Keep the original length-prefixed samples. hevc_mp4toannexb would
// inject parameter sets and extra SEI again at the second CRA.
fn units(file: &Path) -> Source {
    units_until(file, 48)
}

fn units_until(file: &Path, count: usize) -> Source {
    let config = extract(
        file,
        &["-dump_attachment:v:0", "pipe:1"],
        &["-frames:v", "1", "-c:v", "copy", "-f", "null"],
    );
    let demux = |format| {
        extract(
            file,
            &[],
            &[
                "-frames:v",
                &count.to_string(),
                "-c:v",
                "copy",
                "-f",
                format,
            ],
        )
    };
    let data = demux("data");
    let table = String::from_utf8(demux("framecrc")).unwrap();
    assert!(table.lines().any(|s| s.trim() == "#tb 0: 1/600"));
    let mut cursor = 0;
    let mut packets = vec![];
    for line in table.lines().filter(|s| !s.starts_with('#')) {
        let mut fields = line.split(',').map(str::trim);
        let time: i64 = fields.nth(2).unwrap().parse().unwrap();
        let len: usize = fields.nth(1).unwrap().parse().unwrap();
        packets.push((
            (time * 1_000_000 + 300) / 600,
            data[cursor..cursor + len].to_vec(),
        ));
        cursor += len;
    }
    assert_eq!(cursor, data.len());
    assert_eq!(packets.len(), count);
    Source { config, packets }
}

// Pass the same sparse wire payload through the production hvcC and
// sample unpacker. Only a batch's first packet gets the parameter sets.
impl Source {
    // Original host seek lists in decode order. All six camera indexes
    // agree on this GOP. Validate each requested AU against the actual
    // demuxed timestamp, then form the same union of masks as the host.
    fn pressure_burst(&self, camera: u8, frames: &[i64; 8]) -> Vec<u8> {
        let mut index = std::collections::BTreeMap::<u16, u8>::new();
        for (slot, &frame) in frames.iter().enumerate() {
            let plan: &[u16] = match frame {
                32 => &[29],
                33 => &[29, 33, 34, 35],
                34 => &[29, 33, 34],
                36 => &[29, 33],
                38 => &[29, 33, 37, 38],
                40 => &[29, 33, 37],
                42 => &[29, 33, 37, 41, 42],
                44 => &[29, 33, 37, 41],
                48 => &[29, 33, 37, 41, 45],
                49 => &[29, 33, 37, 41, 45, 49, 50, 51],
                _ => panic!("unexpected drag frame {frame}"),
            };
            assert_eq!(
                self.packets[*plan.last().unwrap() as usize].0,
                (frame * 1_000_000 + 15) / 30
            );
            for &id in plan {
                *index.entry(id).or_default() |= 1 << slot;
            }
        }
        if frames[0] == 33 {
            // After display 48 the JS reorder window skips 46..48,
            // whose PTS precede 48. AUs 49 and 50 display at 52 and 50.
            for (id, frame) in [(49, 52), (50, 50)] {
                assert_eq!(self.packets[id as usize].0, (frame * 1_000_000 + 15) / 30);
                index.insert(id, 0);
            }
        }
        let (ids, masks): (Vec<_>, Vec<_>) = index.into_iter().unzip();
        self.payload(camera, frames, &ids, &masks)
    }

    fn burst(&self, camera: u8, first: i64, count: usize, ids: &[u16]) -> Job {
        let frames = (first..first + count as i64).collect::<Vec<_>>();
        self.indexed(camera, &frames, ids, &[])
    }

    fn indexed(&self, camera: u8, frames: &[i64], ids: &[u16], masks: &[u8]) -> Job {
        Self::parse(&self.payload(camera, frames, ids, masks))
    }

    fn payload(&self, camera: u8, frames: &[i64], ids: &[u16], masks: &[u8]) -> Vec<u8> {
        let mut data = Vec::new();
        let tag = if masks.is_empty() {
            0x8000_0000u32
        } else {
            0xc000_0000u32
        };
        data.extend((tag | frames.len() as u32).to_le_bytes());
        for &n in frames {
            data.extend(((n * 1_000_000 + 15) / 30).to_le_bytes());
        }
        data.extend((self.config.len() as u32).to_le_bytes());
        data.extend((ids.len() as u32).to_le_bytes());
        data.extend([camera; 32]);
        for id in ids {
            data.extend(id.to_le_bytes());
        }
        data.extend(masks);
        data.extend_from_slice(&self.config);
        for &id in ids {
            let (time, bytes) = &self.packets[id as usize];
            data.extend(time.to_le_bytes());
            data.extend((bytes.len() as u32).to_le_bytes());
            data.extend_from_slice(bytes);
        }
        data
    }

    fn parse(mut input: &[u8]) -> Job {
        let job = Job::read(&mut input, 0x5000_0000).unwrap();
        assert!(input.is_empty());
        job
    }
}

const REVERSAL: [[i64; 8]; 2] = [
    [33, 34, 36, 38, 40, 42, 44, 48],
    [49, 48, 44, 40, 36, 34, 33, 32],
];

#[test]
#[ignore = "requires six concurrent Windows HEVC decoders, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn concurrent_six_reversal() -> std::result::Result<(), Box<dyn std::error::Error>> {
    use crate::{Action, Checkpoint, Publisher, Reader, Slot, Stage, input::SLOTS};
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let cameras: Vec<_> = (1..=6)
        .map(|i| units_until(&Path::new(&root).join(format!("assets/cam{i:02}.mov")), 52))
        .collect();
    // Exercise the actual staged reader, six MFTs, PTS join, composition
    // and both fences. The test process is its own shared handle recipient.
    let mut wire = Vec::new();
    for (i, frames) in REVERSAL.iter().enumerate() {
        wire.extend(b"OFP1");
        wire.extend((i as u32 + 1).to_le_bytes());
        wire.extend(0x70000006u32.to_le_bytes());
        for lane in (0..6).rev() {
            let mut layer = [0f32; 64];
            layer[0] = (lane % 3) as f32 * 1280. - 96.;
            layer[1] = (lane / 3) as f32 * 1080. - 64.;
            layer[2..8].copy_from_slice(&[1472., 1208., 0.5, 0.17, 90., 1.]);
            for k in [8, 13, 18, 23] {
                layer[k] = 1.;
            }
            layer[60] = lane as f32;
            for v in layer {
                wire.extend(v.to_le_bytes());
            }
        }
        for (lane, source) in cameras.iter().enumerate() {
            wire.extend(source.pressure_burst(lane as u8 + 1, frames));
        }
    }
    drop(cameras);
    let gpu = Gpu::new()?;
    let workers: Vec<_> = (0..6)
        .map(|i| crate::start(gpu.device.clone(), i))
        .collect();
    let reader = Reader::start(std::io::Cursor::new(wire));
    let publisher = Publisher::start(std::io::sink(), Checkpoint::wait)?;
    let mut pool: [Slot; SLOTS] = std::array::from_fn(|_| Slot::default());
    let mut stage = Stage::default();
    for frames in REVERSAL {
        let Some(Action::Render(req)) = reader.next() else {
            panic!("missing request")
        };
        assert!(req.tail.is_some() && req.progressive);
        let id = req.id;
        let cancel = req.cancel.clone();
        let start = std::time::Instant::now();
        let result = stage.render(
            &gpu,
            &workers,
            &mut pool,
            std::process::id(),
            req,
            &publisher,
        )?;
        cancel.close()?;
        eprintln!("six cameras {frames:?} {:?}", start.elapsed());
        let mut expected = format!("OK {id}");
        for (ordinal, frame) in frames.into_iter().enumerate() {
            let lease = &pool
                .iter()
                .find(|s| s.lease.batch == id && s.lease.ordinal == ordinal)
                .unwrap()
                .lease;
            assert_ne!(lease.handle, 0);
            expected.push_str(&format!(
                " {} {}",
                lease.handle,
                (frame * 1_000_000 + 15) / 30
            ));
            crate::release(&mut pool, id, Some(ordinal))?;
        }
        assert_eq!(result, expected);
    }
    assert!(reader.next().is_none());
    reader.finish()?;
    for worker in workers {
        drop(worker.send);
        worker.worker.join().unwrap();
    }
    Ok(())
}

#[test]
#[ignore = "requires Windows HEVC hardware, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn eight_output_reversal_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    let mut slot = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units_until(&file, 52);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=32",
                "-frames:v",
                "18",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 18 * SIZE);
        // Six hits on reversal but four of those also have to be decoded
        // as references of frame 49. Holding both copies can exhaust DXVA.
        for (frames, expected) in REVERSAL.into_iter().zip([(0, 11), (2, 8)]) {
            let job = Source::parse(&source.pressure_burst(camera, &frames));
            let count = job.packets.len();
            let mut pictures = Vec::with_capacity(8);
            let start = std::time::Instant::now();
            decoder.run(job, Default::default(), |i, picture| {
                pictures.push((i, picture));
                Ok(())
            })?;
            eprintln!(
                "camera {camera} {frames:?} {:?} reused {} pictures, fed {}/{count} AUs",
                start.elapsed(),
                decoder.sparse.hits,
                decoder.sparse.submitted
            );
            assert_eq!(decoder.held.iter().flatten().count(), 8);
            assert_eq!((decoder.sparse.hits, decoder.sparse.submitted), expected);
            let mut seen = [false; 8];
            for (i, (texture, slice)) in pictures {
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut slot)?;
                let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                let offset = (frames[i] as usize - 32) * SIZE;
                assert!(
                    bytes == reference[offset..offset + SIZE],
                    "camera {camera} frame {}",
                    frames[i]
                );
            }
            assert!(seen.into_iter().all(|s| s));
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires two-picture HEVC hardware reorder, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn sliding_reversal_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    decoder.enable_residency();
    let mut surface = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=1",
                "-frames:v",
                "11",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 11 * SIZE);
        // Decode order is 0,4,2,1,3,8,6,5,7,12,10,9,11. The first
        // reversal appends AU 11, the second AU 12 for reordering,
        // and the final reverse target is already queued. Revalidate
        // every retained slice after each append at maximum occupancy.
        for (frames, ids, masks, expected) in [
            (
                [1, 2, 3, 4, 5, 6, 7, 8],
                &[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10][..],
                &[255, 255, 7, 1, 4, 240, 112, 16, 64, 0, 0][..],
                (0, 11),
            ),
            (
                [9, 8, 7, 6, 5, 4, 3, 2],
                &[0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11][..],
                &[255, 255, 192, 64, 31, 28, 16, 4, 1, 1, 1][..],
                (7, 1),
            ),
            (
                [3, 4, 5, 6, 7, 8, 9, 10],
                &[0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12][..],
                &[255, 255, 1, 1, 252, 28, 4, 16, 192, 192, 64, 0][..],
                (7, 1),
            ),
            (
                [11, 10, 9, 8, 7, 6, 5, 4],
                &[0, 1, 5, 6, 7, 8, 9, 10, 11, 12][..],
                &[255, 255, 127, 112, 64, 16, 7, 7, 4, 1][..],
                (7, 0),
            ),
        ] {
            let job = source.indexed(camera, &frames, ids, masks);
            let mut seen = [false; 8];
            let token = Cancel::default();
            decoder.run(job, token.clone(), |i, (texture, slice)| {
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut surface)?;
                let at = (frames[i] as usize - 1) * SIZE;
                assert!(
                    surface.as_ref().unwrap().readback(&gpu)? == reference[at..at + SIZE],
                    "camera {camera}, display frame {}",
                    frames[i]
                );
                Ok(())
            })?;
            token.close()?;
            assert!(seen.into_iter().all(|s| s));
            assert!(decoder.sparse.anchors.is_empty());
            let actual = (decoder.sparse.hits, decoder.sparse.submitted);
            eprintln!("camera {camera} {frames:?} hits and feeds {actual:?}");
            assert_eq!(actual, expected);
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires Windows HEVC hardware, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn overlapping_reverse_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    let mut slot = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=1",
                "-frames:v",
                "6",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 6 * SIZE);
        // The first eight access units of all six cameras have display
        // ordinals 0,4,2,1,3,8,6,5. No lookahead: each omitted AU is
        // either an exact output or a dependency of only cached slots.
        let reverse = ([4, 3, 2, 1], &[0, 1, 2, 3, 4][..], &[15, 15, 14, 8, 2][..]);
        let forward = ([1, 2, 3, 4], reverse.1, &[15, 15, 7, 1, 4][..]);
        let overlap = (
            [6, 5, 4, 3],
            &[0, 1, 2, 4, 5, 6, 7][..],
            &[15, 15, 8, 8, 3, 3, 2][..],
        );
        for ((frames, ids, masks), hits, submitted, interrupt) in [
            (reverse, 0, 5, false),
            (forward, 4, 0, false),
            (overlap, 2, 5, false),
            (reverse, 2, 4, false),
            (forward, 4, 0, true),
            (reverse, 0, 5, false),
        ] {
            let job = source.indexed(camera, &frames, ids, masks);
            let cancel = Cancel::default();
            let mut seen = [false; 4];
            let result = decoder.run(job, cancel.clone(), |i, (texture, slice)| {
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut slot)?;
                let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                let start = (frames[i] as usize - 1) * SIZE;
                assert!(
                    bytes == reference[start..start + SIZE],
                    "camera {camera} frame {}",
                    frames[i]
                );
                if interrupt {
                    cancel.stop();
                }
                Ok(())
            });
            if interrupt {
                assert_eq!(seen, [true, false, false, false]);
                assert_eq!(
                    result.unwrap_err().code(),
                    windows::Win32::Foundation::ERROR_CANCELLED.to_hresult()
                );
                assert_eq!(decoder.held.iter().flatten().count(), 1);
                continue;
            }
            result?;
            assert!(seen.into_iter().all(|s| s));
            assert_eq!(decoder.sparse.hits, hits);
            assert_eq!(decoder.sparse.submitted, submitted);
            assert_eq!(decoder.held.iter().flatten().count(), 4);
            eprintln!(
                "camera {camera} {frames:?} reused {hits} pictures, fed {submitted}/{} AUs",
                ids.len()
            );
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires Windows HEVC hardware, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn returning_across_gops_preserves_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    decoder.enable_residency();
    let mut slot = None;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=1",
                "-frames:v",
                "1",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 3840 * 2160 * 3);
        let first = || source.indexed(camera, &[1], &[0, 1, 2, 3], &[1; 4]);
        let last = Cancel::default();
        for (step, job) in [
            first(),
            source.indexed(camera, &[32], &[29], &[1]),
            source.indexed(camera, &[34], &[29, 33, 34], &[1; 3]),
            source.indexed(camera, &[36], &[29, 33], &[1; 2]),
            first(),
            first(),
        ]
        .into_iter()
        .enumerate()
        {
            let back = step == 4;
            if step == 5 {
                // A late cancellation of the sibling invalidates both the
                // previous batch and its longer-lived turning points.
                last.stop();
            }
            assert_eq!(decoder.prefers_reuse(&job), back);
            let check = job.wanted[0] == 33_333;
            let token = if back {
                last.clone()
            } else {
                Cancel::default()
            };
            let mut seen = false;
            decoder.run(job, token, |i, (texture, slice)| {
                assert_eq!(i, 0);
                assert!(!seen);
                seen = true;
                if check {
                    gpu.copy(&texture, slice, &mut slot)?;
                    assert!(slot.as_ref().unwrap().readback(&gpu)? == reference);
                }
                Ok(())
            })?;
            assert!(seen);
            assert_eq!(decoder.sparse.hits, usize::from(back));
            assert!(decoder.sparse.anchors.len() <= PIN_LIMIT);
            if check {
                assert_eq!(decoder.sparse.submitted, if back { 0 } else { 4 });
            }
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires Windows HEVC hardware, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn cancellation_keeps_only_previous_verified_p010()
-> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    decoder.enable_residency();
    let mut slot = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                r"select=eq(n\,0)+eq(n\,4)+eq(n\,32)+eq(n\,34)+eq(n\,36)",
                "-frames:v",
                "5",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 5 * SIZE);
        for (rev, frame, feeds, cancel) in [
            // Frame zero is a dependency of 4 but is not requested.
            (camera, 4, 2, false),
            (camera, 0, 0, false),
            // A sibling stops this newer batch after our output arrived.
            (camera, 32, 1, true),
            (camera, 0, 0, false),
            (camera, 32, 1, false),
            // A revision boundary cannot transfer the old sample, and
            // even incidental output of a cancelled batch is forbidden.
            (camera + 6, 4, 2, true),
            (camera + 6, 0, 1, false),
        ] {
            let (ids, at): (&[u16], usize) = match frame {
                0 => (&[0], 0),
                4 => (&[0, 1], 1),
                32 => (&[29], 2),
                _ => unreachable!(),
            };
            let job = source.indexed(rev, &[frame], ids, &vec![1; ids.len()]);
            assert_eq!(decoder.prefers_reuse(&job), feeds == 0);
            let token = Cancel::default();
            let mut seen = false;
            decoder.run(job, token.clone(), |i, (texture, slice)| {
                assert!(!seen && i == 0);
                gpu.copy(&texture, slice, &mut slot)?;
                assert!(
                    slot.as_ref().unwrap().readback(&gpu)? == reference[at * SIZE..(at + 1) * SIZE]
                );
                seen = true;
                Ok(())
            })?;
            assert!(seen);
            if cancel {
                token.stop();
            }
            assert_eq!(token.close().is_err(), cancel);
            assert_eq!(
                decoder.sparse.submitted, feeds,
                "camera {camera}, frame {frame}"
            );
            assert!(decoder.sparse.anchors.len() <= PIN_LIMIT);
        }
        // Return slot zero immediately and rebase the remaining three
        // outputs onto an independently decodable CRA in the next GOP.
        let job = source.indexed(
            camera + 6,
            &[0, 32, 34, 36],
            &[0, 29, 33, 34],
            &[1, 14, 12, 4],
        );
        let mut order = Vec::new();
        decoder.run(job, Cancel::default(), |i, (texture, slice)| {
            assert!(!order.contains(&i));
            order.push(i);
            let offset = [0, 2, 3, 4][i] * SIZE;
            gpu.copy(&texture, slice, &mut slot)?;
            assert!(slot.as_ref().unwrap().readback(&gpu)? == reference[offset..offset + SIZE]);
            Ok(())
        })?;
        assert_eq!(order.len(), 4);
        assert_eq!(order[0], 0);
        assert_eq!(decoder.sparse.hits, 1);
        assert_eq!(decoder.sparse.submitted, 3);
    }
    Ok(())
}

#[test]
#[ignore = "requires Windows HEVC hardware, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn planar_ping_pong_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    decoder.enable_residency();
    let mut surface = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                r"select=eq(n\,0)+eq(n\,1)+eq(n\,4)+eq(n\,32)",
                "-frames:v",
                "4",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 4 * SIZE);
        for (frame, hit, stop) in [
            (4, false, false),
            (0, true, false),
            (32, false, false),
            (4, true, false),
            (32, true, false),
            (1, false, true),
            (32, true, false),
            (1, false, false),
            (1, true, false),
        ] {
            let (at, ids): (usize, &[u16]) = match frame {
                0 => (0, &[0]),
                1 => (1, &[0, 1, 2, 3]),
                4 => (2, &[0, 1]),
                32 => (3, &[29]),
                _ => unreachable!(),
            };
            let mut job = source.indexed(camera, &[frame], ids, &vec![1; ids.len()]);
            job.sparse = None;
            if hit {
                assert!(decoder.planar.recall(&job).is_some());
                // A matching target PTS or final packet alone cannot
                // validate a changed parameter set or a retimed reference.
                job.packets[0].1[6] ^= 1;
                assert!(decoder.planar.recall(&job).is_none());
                job.packets[0].1[6] ^= 1;
                job.packets[0].0 += 1;
                assert!(decoder.planar.recall(&job).is_none());
                job.packets[0].0 -= 1;
                let tail = job.packets.last_mut().unwrap();
                *tail.1.last_mut().unwrap() ^= 1;
                assert!(decoder.planar.recall(&job).is_none());
                *job.packets.last_mut().unwrap().1.last_mut().unwrap() ^= 1;
            }
            let token = Cancel::default();
            let mut seen = false;
            decoder.run(job, token.clone(), |i, (texture, slice)| {
                assert_eq!(i, 0);
                assert!(!seen);
                seen = true;
                gpu.copy(&texture, slice, &mut surface)?;
                assert!(
                    surface.as_ref().unwrap().readback(&gpu)?
                        == reference[at * SIZE..(at + 1) * SIZE]
                );
                Ok(())
            })?;
            assert!(seen);
            if stop {
                token.stop();
            }
            assert_eq!(token.close().is_err(), stop);
            assert_eq!(decoder.planar.hit, hit, "camera {camera}, frame {frame}");
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires two-picture HEVC hardware reorder, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn reverse_across_cra_after_single_slot_release_p010()
-> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    decoder.enable_residency();
    let mut surface = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=28",
                "-frames:v",
                "13",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 13 * SIZE);
        // The first open GOP straddles CRA 29. AUs 33 and 37 (display
        // frames 36 and 40) have already been submitted for reordering.
        let forward = [28, 29, 30, 31, 32, 33, 34, 35];
        let ids = [
            0, 1, 5, 9, 13, 17, 21, 25, 29, 30, 31, 32, 33, 34, 35, 36, 37,
        ];
        let masks = [
            15, 15, 15, 15, 15, 15, 15, 15, 254, 14, 2, 8, 224, 224, 32, 128, 0,
        ];
        let reverse = [40, 36, 35, 34, 33, 32, 31, 30];
        let reverse_ids = [0, 1, 5, 9, 13, 17, 21, 25, 29, 30, 32, 33, 34, 35, 36, 37];
        let reverse_masks = [
            192, 192, 192, 192, 192, 192, 192, 192, 255, 192, 64, 31, 28, 16, 4, 1,
        ];
        let release = (&[32][..], &[29][..], &[1][..]);
        let back = (&reverse[..], &reverse_ids[..], &reverse_masks[..]);
        for ((frames, packets, bits), hits, feeds) in [
            ((&forward[..], &ids[..], &masks[..]), 0, 17),
            (release, 1, 0),
            (back, 6, 0),
            (release, 1, 0),
            (back, 8, 0),
            // Short returns use the same indexed wire. Exercise both
            // sizes and retain the original 32-frame release across them.
            ((&[40, 36][..], &[29, 33, 37][..], &[3, 3, 1][..]), 2, 0),
            ((&[36, 34, 32][..], &[29, 33, 34][..], &[7, 3, 2][..]), 3, 0),
            (release, 1, 0),
            // New input after a seven-sample hold must obey the
            // ordinary flush bound again.
            ((&[28][..], &ids[..8], &[1; 8][..]), 0, 8),
        ] {
            let job = source.indexed(camera, frames, packets, bits);
            let mut seen = vec![false; frames.len()];
            let token = Cancel::default();
            decoder.run(job, token.clone(), |i, (texture, slice)| {
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut surface)?;
                let at = (frames[i] - 28) as usize * SIZE;
                assert!(
                    surface.as_ref().unwrap().readback(&gpu)? == reference[at..at + SIZE],
                    "camera {camera}, display frame {}",
                    frames[i]
                );
                Ok(())
            })?;
            token.close()?;
            assert!(seen.into_iter().all(|s| s));
            assert_eq!(
                (decoder.sparse.hits, decoder.sparse.submitted),
                (hits, feeds),
                "camera {camera}, frames {frames:?}"
            );
            if frames == [32] {
                assert_eq!(decoder.sparse.anchors.len(), 7);
            } else if feeds > 0 {
                assert!(decoder.sparse.anchors.len() <= PIN_LIMIT);
            }
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires two-picture HEVC hardware reorder, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn sparse_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    let mut slot = None;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        // Full dependencies and two later reorder pictures per burst.
        // Frames 28..35 straddle the CRA (AU 29, display frame 32).
        // The following seek retains 29, 33 and 37 without feeding that
        // CRA twice. The old RAP must disappear from the cursor.
        for (first, count, ids, reused) in [
            (1, 4, vec![0, 1, 2, 3, 4, 5, 6], 0),
            (5, 4, vec![0, 1, 5, 6, 7, 8, 9, 10], 4),
            (9, 4, vec![0, 1, 5, 9, 10, 11, 12, 13, 14], 5),
            (1, 4, vec![0, 1, 2, 3, 4, 5, 6], 0),
            (
                28,
                8,
                vec![
                    0, 1, 5, 9, 13, 17, 21, 25, 29, 30, 31, 32, 33, 34, 35, 36, 37,
                ],
                3,
            ),
            (36, 4, vec![29, 33, 37, 38, 39, 40, 41], 3),
            // Release on the pending frame. All requested input is live,
            // so the MFT only needs draining, without resubmission.
            (40, 1, vec![29, 33, 37], 3),
        ] {
            let job = source.burst(camera, first, count, &ids);
            let reference = extract(
                &file,
                &[],
                &[
                    "-vf",
                    &format!("trim=start_frame={first}"),
                    "-frames:v",
                    &count.to_string(),
                    "-fps_mode",
                    "passthrough",
                    "-pix_fmt",
                    "p010le",
                    "-f",
                    "rawvideo",
                ],
            );
            const SIZE: usize = 3840 * 2160 * 3;
            assert_eq!(reference.len(), count * SIZE);
            let mut seen = vec![false; count];
            decoder.run(job, Default::default(), |i, (texture, slice)| {
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut slot)?;
                let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                assert!(
                    bytes == reference[i * SIZE..(i + 1) * SIZE],
                    "camera {camera}, frame {}",
                    first + i as i64
                );
                Ok(())
            })?;
            assert!(seen.iter().all(|&v| v));
            if count == 1 {
                assert_eq!(decoder.sparse.reused, reused);
                assert!(decoder.sparse.active.is_none());
                continue;
            }
            let active = decoder
                .sparse
                .active
                .as_ref()
                .expect("unexpected MFT drain");
            assert_eq!(
                active.ids.first(),
                ids.first(),
                "camera {camera}, frame {first}"
            );
            assert_eq!(
                decoder.sparse.reused, reused,
                "camera {camera}, frame {first}"
            );
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires HEVC hardware reorder, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn interrupted_sparse_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    let mut slot = None;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=5",
                "-frames:v",
                "4",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        const SIZE: usize = 3840 * 2160 * 3;
        assert_eq!(reference.len(), 4 * SIZE);
        // A sibling may still be decoding when this lane has finished.
        // A cancel in either state invalidates even a reusable live cursor.
        for stop_after in [1, 4] {
            let token = Cancel::default();
            let mut emitted = 0;
            let job = source.burst(camera, 1, 4, &[0, 1, 2, 3, 4, 5, 6]);
            let result = decoder.run(job, token.clone(), |_, _| {
                emitted += 1;
                if emitted == stop_after {
                    token.stop();
                }
                Ok(())
            });
            assert_eq!(emitted, stop_after);
            assert_eq!(decoder.held.iter().flatten().count(), stop_after);
            if stop_after == 1 {
                assert_eq!(
                    result.unwrap_err().code(),
                    windows::Win32::Foundation::ERROR_CANCELLED.to_hresult()
                );
            } else {
                result?;
                assert!(decoder.sparse.active.is_some());
            }
            let next = source.burst(camera, 5, 4, &[0, 1, 5, 6, 7, 8, 9, 10]);
            let mut seen = [false; 4];
            decoder.run(next, Default::default(), |i, (texture, slice)| {
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut slot)?;
                let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                assert!(
                    bytes == reference[i * SIZE..(i + 1) * SIZE],
                    "camera {camera}, interrupted after {stop_after}, frame {}",
                    i + 5
                );
                Ok(())
            })?;
            assert!(seen.into_iter().all(|v| v));
            assert_eq!(decoder.sparse.reused, 0);
        }
    }
    Ok(())
}

#[test]
#[ignore = "requires two Windows HEVC decoders, OPENFILM_SIX_HDR_PROJECT and FFmpeg"]
fn split_cross_gop_p010() -> std::result::Result<(), Box<dyn std::error::Error>> {
    use std::sync::mpsc;
    let root = std::env::var_os("OPENFILM_SIX_HDR_PROJECT").ok_or("missing six-camera fixture")?;
    let gpu = Gpu::new()?;
    let primary = crate::start(gpu.device.clone(), 0);
    let helper = crate::spawn_worker(gpu.device.clone(), None)?;
    let mut slot = None;
    const SIZE: usize = 3840 * 2160 * 3;
    for camera in 1..=6 {
        let file = Path::new(&root).join(format!("assets/cam{camera:02}.mov"));
        let source = units(&file);
        let reference = extract(
            &file,
            &[],
            &[
                "-vf",
                "trim=start_frame=28",
                "-frames:v",
                "8",
                "-fps_mode",
                "passthrough",
                "-pix_fmt",
                "p010le",
                "-f",
                "rawvideo",
            ],
        );
        assert_eq!(reference.len(), 8 * SIZE);
        for reverse in [false, true] {
            // CRA 29 must reach both MFTs. Leading pictures 30..32 still
            // depend on the old RAP. AU 37 is a forward-only reorder hint.
            let mut frames = [28, 29, 30, 31, 32, 33, 34, 35];
            let mut ids = vec![0, 1, 5, 9, 13, 17, 21, 25, 29, 30, 31, 32, 33, 34, 35, 36];
            let mut masks = vec![15u8; 8];
            masks.extend([254, 14, 2, 8, 224, 224, 32, 128]);
            if reverse {
                frames.reverse();
                masks.iter_mut().for_each(|m| *m = m.reverse_bits());
            } else {
                ids.push(37);
                masks.push(0);
            }
            // Use distinct revisions so both directions must be cold.
            let job = source.indexed(camera + u8::from(reverse) * 6, &frames, &ids, &masks);
            let cancel = Cancel::default();
            let (reply, pictures) = mpsc::channel();
            let (send, part) = mpsc::channel();
            primary.send.send(crate::Work {
                job,
                composed: false,
                lane: 0,
                offset: 0,
                helper: Some(send),
                cancel: cancel.clone(),
                reply,
            })?;
            // Explicitly observe the worker split. A silent fallback to
            // serial decoding must never satisfy this regression.
            let older = part.recv()?;
            assert_eq!(older.offset, if reverse { 4 } else { 0 });
            helper.send.send(older)?;
            let mut seen = [false; 8];
            for picture in pictures {
                let crate::Arrival {
                    lane,
                    slot: i,
                    picture: ((texture, slice), _),
                } = picture?;
                assert_eq!(lane, 0);
                assert!(!seen[i]);
                seen[i] = true;
                gpu.copy(&texture, slice, &mut slot)?;
                let bytes = slot.as_ref().unwrap().readback(&gpu)?;
                let start = (frames[i] as usize - 28) * SIZE;
                assert!(
                    bytes == reference[start..start + SIZE],
                    "camera {camera} frame {}",
                    frames[i]
                );
            }
            assert!(seen.into_iter().all(|s| s));
            cancel.close()?;
        }
    }
    for worker in [primary, helper] {
        drop(worker.send);
        worker.worker.join().unwrap();
    }
    Ok(())
}
