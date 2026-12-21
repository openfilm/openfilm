//! Reuse only an unbroken Media Foundation decoded picture buffer.
//! This is lane-local. Never alias another source merely because a time,
//! worker number, parameter set or frame ordinal happened to match.
use super::*;
use crate::input::{Job, Sparse};

#[derive(Default)]
pub(super) struct Cursor {
    active: Option<Sparse>,
    shown: i64,
    #[cfg(test)]
    reused: usize,
}
impl Cursor {
    // The desktop sends the complete transitive dependency union on every
    // request, in original decode order. A previously skipped subtree can
    // never be inserted before the hardware decoder's input cursor.
    fn overlap(&self, next: &Sparse, wanted: &[i64]) -> usize {
        let Some(current) = &self.active else {
            return 0;
        };
        if current.source != next.source
            || !next
                .ids
                .first()
                .is_some_and(|i| current.ids.binary_search(i).is_ok())
            || wanted.iter().any(|&t| t <= self.shown)
        {
            return 0;
        }
        let Some(&last) = current.ids.last() else {
            return 0;
        };
        let count = next.ids.partition_point(|&i| i <= last);
        if next.ids[..count]
            .iter()
            .any(|i| current.ids.binary_search(i).is_err())
        {
            return 0;
        }
        count
    }
}

impl Decoder {
    pub(super) fn sparse_each(
        &mut self,
        job: Job,
        prior: Cursor,
        send: &mut impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        let Job {
            packets,
            wanted,
            sparse,
            ..
        } = job;
        let next = sparse.ok_or(E_INVALIDARG)?;
        if next.ids.is_empty()
            || next.ids.len() != packets.len()
            || wanted.windows(2).any(|v| v[0] >= v[1])
        {
            return Err(E_INVALIDARG.into());
        }
        let list = packets
            .iter()
            .map(|(t, b)| (*t, b.as_slice()))
            .collect::<Vec<_>>();
        let ticks = requested_times(&list, &wanted)?;
        let ticks = &ticks[..wanted.len()];
        let skip = prior.overlap(&next, &wanted);
        #[cfg(test)]
        {
            self.sparse.reused = skip;
        }
        self.held = Default::default();
        self.rolling = Default::default();
        let mut active = if skip == 0 {
            unsafe {
                self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0)?;
                self.mft
                    .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            }
            Sparse {
                source: next.source,
                ids: vec![],
            }
        } else {
            prior.active.ok_or(E_INVALIDARG)?
        };
        // A single burst may have carried the immediately following RAP.
        // Discard the old prefix once playback has left its leading pictures.
        active.ids.retain(|&id| id >= next.ids[0]);
        let mut consumed = skip;
        let mut draining = false;
        let mut watermark = i64::MIN;
        // Queue the required inputs without asking the MFT to synchronize
        // output after every reference. Once it applies backpressure, keep
        // the unaccepted sample and drain ready output before resubmitting.
        let end = packets
            .iter()
            .rposition(|(pts, _)| wanted.contains(pts))
            .ok_or(E_INVALIDARG)?
            + 1;
        let mut retry = None;
        // Drivers have different reorder depths. Feed only as far as needed.
        // When the verified tail runs out, drain once and leave no live cursor.
        for _ in 0..512 {
            if consumed < end && retry.is_none() {
                let (pts, bytes) = &packets[consumed];
                let sample = make_sample(*pts, bytes, consumed == 0)?;
                match unsafe { self.mft.ProcessInput(0, &sample, 0) } {
                    Ok(()) => {
                        active.ids.push(next.ids[consumed]);
                        consumed += 1;
                        continue;
                    }
                    Err(e) if e.code() == MF_E_NOTACCEPTING => retry = Some(sample),
                    Err(e) => return Err(e),
                }
            }
            if let Some(sample) = self.output()? {
                let t = unsafe { sample.GetSampleTime()? };
                watermark = watermark.max(t);
                if let Some(i) = ticks.iter().position(|&stamp| stamp == t) {
                    self.emit(i, sample, send)?;
                    if self.held[..ticks.len()].iter().all(Option::is_some) {
                        if !draining && active.ids.len() <= 120 && ticks.last() == Some(&watermark)
                        {
                            self.sparse = Cursor {
                                active: Some(active),
                                #[cfg(test)]
                                reused: skip,
                                shown: *wanted.last().ok_or(E_INVALIDARG)?,
                            };
                        }
                        return Ok(());
                    }
                }
            } else if let Some((pts, bytes)) = packets.get(consumed) {
                let sample = match retry.take() {
                    Some(sample) => sample,
                    None => make_sample(*pts, bytes, consumed == 0)?,
                };
                unsafe {
                    self.mft.ProcessInput(0, &sample, 0)?;
                }
                active.ids.push(next.ids[consumed]);
                consumed += 1;
            } else if !draining {
                unsafe {
                    self.mft
                        .ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0)?;
                    self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_DRAIN, 0)?;
                }
                draining = true;
            } else {
                return Err(MF_E_INVALID_TIMESTAMP.into());
            }
        }
        Err(E_UNEXPECTED.into())
    }
}

#[cfg(test)]
mod real;

#[cfg(test)]
mod tests {
    use super::*;
    fn run(rap: u16, ids: &[u16]) -> Sparse {
        Sparse {
            source: [7; 32],
            ids: std::iter::once(rap).chain(ids.iter().copied()).collect(),
        }
    }

    #[test]
    fn only_verified_monotonic_subsequences_can_continue() {
        let prior = Cursor {
            active: Some(run(0, &[1, 2, 3, 4, 5, 6, 9, 10])),
            shown: 8,
            ..Default::default()
        };
        let mut next = run(0, &[1, 5, 9, 10, 11, 12, 13, 14]);
        assert_eq!(prior.overlap(&next, &[9, 10, 11, 12]), 5);
        // Same PTS at an edit, a late B frame from a skipped subtree,
        // or a different random-access point all force an independent job.
        assert_eq!(prior.overlap(&next, &[8, 9, 10, 11]), 0);
        assert_eq!(prior.overlap(&run(0, &[1, 5, 7, 9, 10]), &[9]), 0);
        assert_eq!(prior.overlap(&run(7, &[9, 10]), &[9]), 0);
        assert_eq!(prior.overlap(&run(5, &[6, 9, 10, 12]), &[9]), 4);
        next.source[31] = 1;
        assert_eq!(prior.overlap(&next, &[9]), 0);
    }
}
