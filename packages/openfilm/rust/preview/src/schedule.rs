//! A frame is publishable only if all cameras supplied the same PTS.
//! Packet order and therefore the position of each texture in a worker
//! reply can differ between cameras. Never pair them by ordinal alone.
use crate::input::{Job, LANES};
use windows::{Win32::Foundation::E_INVALIDARG, core::Result};

#[derive(Default, Clone, Copy)]
pub struct Clock {
    last: Option<i64>,
    cameras: usize,
}
#[derive(Debug)]
pub struct Frame {
    pub pts: i64,
    pub inputs: [usize; LANES],
}
impl Clock {
    // Validate and reserve the complete schedule before advancing any
    // decoder. A seek is a discontinuity even if its last PTS coincides.
    pub fn plan(&self, jobs: &[Job]) -> Result<(Vec<Frame>, Self)> {
        if !(3..=LANES).contains(&jobs.len()) {
            return Err(E_INVALIDARG.into());
        }
        let first = &jobs[0];
        let mut next = Self::default();
        if let Some(stream) = first.stream {
            if !stream.start && (self.last.is_none() || self.cameras != jobs.len()) {
                return Err(E_INVALIDARG.into());
            }
            next.cameras = jobs.len();
            if !stream.start {
                next.last = self.last;
            }
        }
        let limit = if first.stream.is_some() {
            3
        } else {
            crate::input::BURST
        };
        if !(1..=limit).contains(&first.wanted.len())
            || jobs.iter().any(|job| {
                job.wanted.len() != first.wanted.len()
                    || job.stream.map(|s| s.start) != first.stream.map(|s| s.start)
            })
        {
            return Err(E_INVALIDARG.into());
        }
        let mut frames = Vec::with_capacity(first.wanted.len());
        for (k, &pts) in first.wanted.iter().enumerate() {
            if first.wanted[..k].contains(&pts) || next.last.is_some_and(|prev| prev >= pts) {
                return Err(E_INVALIDARG.into());
            }
            let mut inputs = [0; LANES];
            for (lane, job) in jobs.iter().enumerate() {
                inputs[lane] = job
                    .wanted
                    .iter()
                    .position(|&t| t == pts)
                    .ok_or(E_INVALIDARG)?;
                if job.stream.is_some() && inputs[lane] != k {
                    return Err(E_INVALIDARG.into());
                }
            }
            if first.stream.is_some() {
                next.last = Some(pts)
            }
            frames.push(Frame { pts, inputs });
        }
        Ok((frames, next))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::input::Stream;
    fn cameras(stamps: &[i64], start: Option<bool>) -> Vec<Job> {
        (0..LANES)
            .map(|_| Job {
                sparse: None,
                stream: start.map(|start| Stream { start, end: false }),
                wanted: stamps.to_vec(),
                packets: vec![],
            })
            .collect()
    }
    #[test]
    fn seeks_pair_by_time() {
        let mut jobs = cameras(&[30, 10, 20], None);
        jobs[3].wanted.rotate_left(1);
        let (plan, _) = Clock::default().plan(&jobs).unwrap();
        assert_eq!(plan[0].inputs, [0, 0, 0, 2, 0, 0]);
        assert_eq!(plan[1].inputs[3], 0);
        jobs[5].wanted[1] = 21;
        assert!(Clock::default().plan(&jobs).is_err());
    }
    #[test]
    fn continuous_clock_requires_an_unbroken_session() {
        let (_, c) = Clock::default()
            .plan(&cameras(&[1, 2, 3], Some(true)))
            .unwrap();
        let ok = cameras(&[4, 5, 6], Some(false));
        assert!(c.plan(&ok).is_ok());
        assert!(c.plan(&ok[..4]).is_err());
        assert!(c.plan(&cameras(&[3, 4, 5], Some(false))).is_err());
        assert!(c.plan(&cameras(&[6, 5], Some(true))).is_err());
        let (_, seek) = c.plan(&cameras(&[4, 3], None)).unwrap();
        assert!(seek.plan(&ok).is_err());
    }
}
