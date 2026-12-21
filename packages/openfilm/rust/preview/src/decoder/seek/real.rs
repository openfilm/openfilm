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
    let config = extract(
        file,
        &["-dump_attachment:v:0", "pipe:1"],
        &["-frames:v", "1", "-c:v", "copy", "-f", "null"],
    );
    let demux = |format| {
        extract(
            file,
            &[],
            &["-frames:v", "48", "-c:v", "copy", "-f", format],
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
    assert_eq!(packets.len(), 48);
    Source { config, packets }
}

// Pass the same sparse wire payload through the production hvcC and
// sample unpacker. Only a batch's first packet gets the parameter sets.
impl Source {
    fn burst(&self, camera: u8, first: i64, count: usize, ids: &[u16]) -> Job {
        let mut data = Vec::new();
        data.extend((0x8000_0000u32 | count as u32).to_le_bytes());
        for n in first..first + count as i64 {
            data.extend(((n * 1_000_000 + 15) / 30).to_le_bytes());
        }
        data.extend((self.config.len() as u32).to_le_bytes());
        data.extend((ids.len() as u32).to_le_bytes());
        data.extend([camera; 32]);
        for id in ids {
            data.extend(id.to_le_bytes());
        }
        data.extend_from_slice(&self.config);
        for &id in ids {
            let (time, bytes) = &self.packets[id as usize];
            data.extend(time.to_le_bytes());
            data.extend((bytes.len() as u32).to_le_bytes());
            data.extend_from_slice(bytes);
        }
        let mut input = data.as_slice();
        let job = Job::read(&mut input, 0x5000_0000).unwrap();
        assert!(input.is_empty());
        job
    }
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
