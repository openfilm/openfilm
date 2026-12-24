//! Opt-in hardware verification. Production never instantiates a readback buffer.
//! Run node plugins/film/scripts/check-six-hdr-p010.mjs PROJECT NEW.json.
use super::Decoder;
use crate::{
    gpu::Gpu,
    input::{self, Command},
};
use std::{
    io::{BufReader, Write},
    path::Path,
    process::{Command as Process, Stdio},
};

#[test]
#[ignore = "requires Windows HEVC hardware, six original MOVs, Node and FFmpeg"]
fn original_p010() -> Result<(), Box<dyn std::error::Error>> {
    let script = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../plugins/film/scripts/check-six-hdr-p010.mjs");
    let gpu = Gpu::new()?;
    let mut decoder = Decoder::new(&gpu.device, 3840, 2160)?;
    let mut slot = None;
    let mut verifier = Process::new("node")
        .arg(script)
        .arg("--pipe")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()?;
    let checked = (|| -> Result<usize, Box<dyn std::error::Error>> {
        let mut output = verifier.stdin.take().unwrap();
        let mut reader = BufReader::new(verifier.stdout.take().unwrap());
        let mut frames = 0;
        while let Command::Batch(id, jobs) = input::receive(&mut reader)? {
            if id as usize != frames + 1 || jobs.len() != 1 {
                return Err("out of order verification job".into());
            }
            let job = &jobs[0];
            let list = job
                .packets
                .iter()
                .map(|(pts, data)| (*pts, data.as_slice()))
                .collect::<Vec<_>>();
            let (texture, slice) = decoder.decode(&list, job.target())?;
            gpu.copy(&texture, slice, &mut slot)?;
            output.write_all(&slot.as_ref().unwrap().readback(&gpu)?)?;
            frames += 1;
        }
        Ok(frames)
    })();
    // Closing both pipes lets the verifier exit on a failed seek too.
    let status = verifier.wait()?;
    let frames = checked?;
    assert!(status.success());
    assert_eq!(frames, 180);
    Ok(())
}
