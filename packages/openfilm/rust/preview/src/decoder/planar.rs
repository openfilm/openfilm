//! Individual stills use the legacy wire format without revision IDs.
//! A matching PTS is insufficient: compare every compressed byte (including
//! parameter sets), every timestamp, and the entire ordered dependency plan.
use super::{Cancel, IMFSample};
use crate::input::Job;

const BYTES: usize = 3 << 20;

struct Saved {
    packets: Vec<(i64, Vec<u8>)>,
    target: IMFSample,
    pivot: Option<(usize, IMFSample)>,
}

#[derive(Default)]
pub(super) struct History {
    #[cfg(test)]
    pub(crate) hit: bool,
    recent: Option<Saved>,
    previous: Option<Saved>,
    pending: bool,
    capture: bool,
    pivot: Option<(i64, IMFSample)>,
}

fn eligible(job: &Job) -> bool {
    job.stream.is_none()
        && job.sparse.is_none()
        && job.wanted.len() == 1
        && job.packets.last().is_some_and(|p| p.0 == job.wanted[0])
        && job.packets.iter().map(|p| p.1.capacity()).sum::<usize>() <= BYTES
        && job.rap_header(0).is_some()
}

impl History {
    pub(super) fn begin(&mut self, job: &Job, prior: &Cancel) -> bool {
        #[cfg(test)]
        {
            self.hit = false;
        }
        if !eligible(job) {
            *self = Self::default();
            return false;
        }
        // Only the previous render's terminal status can confirm it.
        // A cancelled cache hit did not create a new sample.
        if prior.discarded() && !prior.stopped() {
            *self = Self::default();
        } else if self.pending && prior.stopped() {
            self.recent = None;
        }
        self.pending = false;
        true
    }

    pub(super) fn recall(&self, job: &Job) -> Option<IMFSample> {
        for old in self.recent.iter().chain(&self.previous) {
            if old.packets == job.packets {
                return Some(old.target.clone());
            }
            if let Some((end, sample)) = &old.pivot
                && old.packets[..*end] == job.packets
            {
                return Some(sample.clone());
            }
        }
        None
    }

    pub(super) fn prepare(&mut self) {
        // Keep one proven target over a miss. Together with a possible
        // predecessor from this decode, this uses at most two extra
        // samples per MFT. The current target shares Decoder::held.
        if let Some(mut old) = self.recent.take() {
            old.pivot = None;
            self.previous = Some(old);
        }
        self.capture = true;
    }

    pub(super) fn observe(&mut self, ticks: i64, sample: IMFSample) {
        if self.capture && ticks >= 0 && ticks % 10 == 0 {
            self.pivot = Some((ticks / 10, sample));
        }
    }

    pub(super) fn finish(&mut self, job: Job, target: Option<&IMFSample>) {
        self.capture = false;
        let pivot = self.pivot.take();
        if let Some(target) = target {
            let pivot = pivot.and_then(|(t, sample)| {
                let mut positions = job.packets.iter().enumerate().filter(|(_, p)| p.0 == t);
                let (at, _) = positions.next()?;
                positions.next().is_none().then_some((at + 1, sample))
            });
            self.recent = Some(Saved {
                packets: job.packets,
                target: target.clone(),
                pivot,
            });
            self.pending = true;
        }
    }
}
