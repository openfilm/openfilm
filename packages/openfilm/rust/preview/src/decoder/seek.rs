//! Forward seeks can continue the HEVC reference picture buffer. A return
//! to an already decoded position can also reuse the actual P010 sample
//! across intervening seeks, even after the transform has flushed its DPB.
use super::*;
use crate::input::{Job, Sparse};

const PIN_LIMIT: usize = 2;
const MAX_AGE: u8 = 12;

// The IMFSample owns the decoder array slice. Keeping a texture pointer
// alone would allow the transform to write another picture into that slice.
struct Anchor {
    source: [u8; 32],
    key: (u16, i64),
    // Zero means an incidental decoder output. It may satisfy the next
    // request but must not displace a long-lived user-selected target.
    age: u8,
    sample: IMFSample,
}

#[derive(Default)]
pub(super) struct Cursor {
    active: Option<Sparse>,
    // Exact AUs produced by the live transform. Keep these in decode
    // identity space so a single-slot release cannot lose the other
    // slots' provenance. Samples from an older flush are never included.
    live: [Option<(u16, i64)>; MAX_OUTPUTS],
    shown: i64,
    held: Option<Exact>,
    anchors: Vec<Anchor>,
    #[cfg(test)]
    reused: usize,
    #[cfg(test)]
    hits: usize,
    #[cfg(test)]
    submitted: usize,
}

// Metadata only. The current batch stays in Decoder::held until its fence.
struct Exact {
    source: [u8; 32],
    units: Vec<(u16, i64)>,
}
impl Exact {
    fn new(index: &Sparse, packets: &[(i64, Vec<u8>)], wanted: &[i64]) -> Result<Self> {
        let units = wanted
            .iter()
            .map(|&pts| {
                let i = packets
                    .iter()
                    .position(|(t, _)| *t == pts)
                    .ok_or(E_INVALIDARG)?;
                Ok((index.ids[i], pts))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Self {
            source: index.source,
            units,
        })
    }

    #[cfg(test)]
    fn matches(&self, prior: Option<&Self>, masks: &[u8]) -> [Option<usize>; MAX_OUTPUTS] {
        self.limit(self.locate(prior, &[]), masks)
    }

    fn locate(&self, prior: Option<&Self>, anchors: &[Anchor]) -> [Option<usize>; MAX_OUTPUTS] {
        let mut hits = [None; MAX_OUTPUTS];
        let old = prior.filter(|p| p.source == self.source);
        for (slot, unit) in self.units.iter().enumerate() {
            hits[slot] = old
                .and_then(|p| p.units.iter().position(|u| u == unit))
                .or_else(|| {
                    anchors
                        .iter()
                        .position(|a| a.source == self.source && a.key == *unit)
                        .map(|i| MAX_OUTPUTS + i)
                });
        }
        hits
    }

    fn limit(
        &self,
        mut hits: [Option<usize>; MAX_OUTPUTS],
        masks: &[u8],
    ) -> [Option<usize>; MAX_OUTPUTS] {
        // A full hit does not touch the MFT. During a partial seek the
        // transform needs surfaces for both reference pictures and reorder
        // output. Keeping a nearly complete prior burst across a flush can
        // exhaust its pool before the first missing sample is returned.
        if hits[..self.units.len()].contains(&None) && hits.iter().flatten().count() > PIN_LIMIT {
            // Prefer delivering the requested picture immediately, then
            // maximize the number of complete input branches removed. At most
            // 21 pairs of hits, with no allocations or texture copies.
            let mut best = None;
            for (i, a) in hits.iter().enumerate() {
                if a.is_none() {
                    continue;
                }
                for (j, b) in hits.iter().enumerate().skip(i + 1) {
                    if b.is_none() {
                        continue;
                    }
                    let pair: u8 = (1 << i) | (1 << j);
                    let removed = masks
                        .iter()
                        .filter(|&&bits| bits != 0 && bits & !pair == 0)
                        .count();
                    let score = (i == 0, removed);
                    if best.is_none_or(|(n, _)| score > n) {
                        best = Some((score, pair));
                    }
                }
            }
            if let Some((_, pair)) = best {
                for (i, slot) in hits.iter_mut().enumerate() {
                    if pair & (1 << i) == 0 {
                        *slot = None;
                    }
                }
            }
        }
        hits
    }

    // Account for *all* old samples across a new decode, including hits.
    // A full hit requires no decoder work. Never exceed the existing
    // eight-output ownership bound even on a repeated full hit.
    fn capacity(&self, hits: usize) -> usize {
        let spare = MAX_OUTPUTS - self.units.len();
        if hits == self.units.len() {
            spare
        } else {
            spare.min(PIN_LIMIT.saturating_sub(hits))
        }
    }

    fn carry(
        &self,
        prior: &mut Cursor,
        previous: &mut [Option<IMFSample>],
        hits: usize,
    ) -> Vec<Anchor> {
        let limit = self.capacity(hits);
        if limit == 0 {
            prior.anchors.clear();
            return Vec::new();
        }
        let mut anchors = std::mem::take(&mut prior.anchors);
        anchors.retain_mut(|a| {
            if a.age == 0 {
                return false;
            }
            a.age += 1;
            a.source == self.source && a.age <= MAX_AGE && !self.units.contains(&a.key)
        });
        anchors.truncate(limit);
        let Some(old) = prior.held.take().filter(|p| p.source == self.source) else {
            return anchors;
        };
        // A release or short return can consume just one picture of
        // an eight-slot burst. No MFT input, flush or drain is needed:
        // transfer ownership of the other samples instead of dropping
        // them. Before any future decode the partial-hit limit applies.
        if hits == self.units.len() {
            for (&key, slot) in old.units.iter().zip(previous) {
                if anchors.len() == limit {
                    break;
                }
                if let Some(sample) = slot.take() {
                    anchors.push(Anchor {
                        source: self.source,
                        key,
                        age: 1,
                        sample,
                    });
                }
            }
            return anchors;
        }
        // Keep one older turning point and the most recent exact target.
        // If the target was consumed, use the far edge of the last burst.
        if let Some(i) = std::iter::once(0)
            .chain((1..old.units.len()).rev())
            .find(|&i| previous[i].is_some() && !self.units.contains(&old.units[i]))
        {
            if anchors.len() >= limit {
                anchors.truncate(limit - 1);
            }
            anchors.push(Anchor {
                source: self.source,
                key: old.units[i],
                age: 1,
                sample: previous[i].take().unwrap(),
            });
        }
        anchors
    }
}

// If an independent seek can omit whole branches, omit their reorder
// tail as well: a lookahead picture might itself reference a removed AU.
// If every old-GOP slot hit, reattach the original parameter sets to
// the independently verified IDR/CRA for all the remaining slots.
fn prune(next: &mut Sparse, packets: &mut Vec<(i64, Vec<u8>)>, needed: u8) {
    if !next.masks.iter().any(|&m| m != 0 && m & needed == 0) {
        return;
    }
    let Some(first) = next.masks.iter().position(|m| m & needed != 0) else {
        return;
    };
    if first > 0 {
        let Some(config) = Job::rap_prefix(&packets[0].1, true) else {
            return;
        };
        if next.masks[first] & needed != needed
            || Job::rap_prefix(&packets[first].1, false).is_none()
            || next.ids[first]
                .checked_sub(next.ids[0])
                .is_none_or(|n| n > 120)
        {
            return;
        }
        let mut bytes = config.to_vec();
        bytes.extend_from_slice(&packets[first].1);
        packets[first].1 = bytes;
    }
    let mut i = 0;
    packets.retain(|_| {
        let keep = next.masks[i] & needed != 0;
        i += 1;
        keep
    });
    let mut masks = next.masks.iter();
    next.ids
        .retain(|_| masks.next().is_some_and(|m| m & needed != 0));
    next.masks.clear();
}
impl Cursor {
    // A cancelled request cannot supply pictures, a decoder cursor or a
    // live DPB. Samples carried into that request were already complete
    // before it started and are owned independently of its decode work.
    pub(super) fn interrupted(&mut self) {
        self.anchors.retain(|a| a.age > 0);
        self.held = None;
        self.active = None;
        self.live = Default::default();
        self.shown = 0;
    }

    // A sliding window on the live transform is just one longer decode
    // run. The retained pictures are part of its eight outputs, not
    // duplicate surfaces from a previous flush. We may pull a pending
    // picture OR append new AUs, but never replay a held AU to do so.
    fn can_continue(
        &self,
        next: &Sparse,
        exact: &Exact,
        hits: &[Option<usize>; MAX_OUTPUTS],
    ) -> bool {
        exact.units.iter().zip(hits).all(|(&unit, hit)| match hit {
            Some(_) => self.live.contains(&Some(unit)),
            None => unit.1 > self.shown,
        }) && self.overlap(next, &[]) != 0
    }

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
    pub(crate) fn enable_residency(&mut self) {
        self.retain = true;
    }

    pub(crate) fn prefers_reuse(&self, job: &Job) -> bool {
        let Some(next) = &job.sparse else {
            return false;
        };
        if !self.cancel.discarded() && self.sparse.overlap(next, &job.wanted) > 0 {
            return true;
        }
        let Ok(key) = Exact::new(next, &job.packets, &job.wanted) else {
            return false;
        };
        if self.cancel.discarded() {
            return self.cancel.stopped()
                && self
                    .sparse
                    .anchors
                    .iter()
                    .any(|a| a.age > 0 && a.source == key.source && key.units.contains(&a.key));
        }
        key.locate(self.sparse.held.as_ref(), &self.sparse.anchors)
            .iter()
            .any(Option::is_some)
    }

    pub(super) fn sparse_each(
        &mut self,
        job: Job,
        mut prior: Cursor,
        send: &mut impl FnMut(usize, Picture) -> Result<()>,
    ) -> Result<()> {
        let Job {
            mut packets,
            wanted,
            sparse,
            ..
        } = job;
        let mut next = sparse.ok_or(E_INVALIDARG)?;
        if next.ids.is_empty()
            || next.ids.len() != packets.len()
            || (!next.masks.is_empty() && next.masks.len() != packets.len())
        {
            return Err(E_INVALIDARG.into());
        }
        let list = packets
            .iter()
            .map(|(t, b)| (*t, b.as_slice()))
            .collect::<Vec<_>>();
        let ticks = requested_times(&list, &wanted)?;
        let ticks = &ticks[..wanted.len()];
        let exact = Exact::new(&next, &packets, &wanted)?;
        let mut hits = exact.locate(prior.held.as_ref(), &prior.anchors);
        if !prior.can_continue(&next, &exact, &hits) {
            hits = exact.limit(hits, &next.masks);
        }
        let mut previous = std::mem::take(&mut self.held);
        let mut missing = Vec::with_capacity(wanted.len());
        let mut needed = 0u8;
        for (slot, &pts) in wanted.iter().enumerate() {
            if let Some(i) = hits[slot] {
                let sample = if i < MAX_OUTPUTS {
                    previous[i].take().ok_or(E_UNEXPECTED)?
                } else {
                    prior.anchors[i - MAX_OUTPUTS].sample.clone()
                };
                self.emit(slot, sample, send)?;
            } else {
                missing.push(pts);
                needed |= 1 << slot;
            }
        }
        if self.retain {
            self.sparse.anchors =
                exact.carry(&mut prior, &mut previous, wanted.len() - missing.len());
        }
        drop(previous);
        self.rolling = Default::default();
        #[cfg(test)]
        {
            self.sparse.hits = wanted.len() - missing.len();
        }
        if missing.is_empty() {
            self.sparse.held = Some(exact);
            self.sparse.active = prior.active;
            self.sparse.shown = prior.shown;
            self.sparse.live = prior.live;
            return Ok(());
        }
        self.cancel.check()?;
        if hits.iter().any(Option::is_some) && prior.overlap(&next, &missing) == 0 {
            prune(&mut next, &mut packets, needed);
        }
        let skip = prior.overlap(&next, &missing);
        // Keep the pin budget local to the actual feed boundary too.
        // A larger hold must never cross a flush or replay any input.
        if wanted.len() - missing.len() > PIN_LIMIT
            && (skip == 0 || !prior.can_continue(&next, &exact, &hits))
        {
            return Err(E_UNEXPECTED.into());
        }
        #[cfg(test)]
        {
            self.sparse.reused = skip;
        }
        let last = *missing.iter().max().ok_or(E_INVALIDARG)?;
        let mut active = if skip == 0 {
            unsafe {
                self.mft.ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0)?;
                self.mft
                    .ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0)?;
            }
            Sparse {
                source: next.source,
                ids: vec![],
                masks: vec![],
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
            .rposition(|(pts, _)| missing.contains(pts))
            .ok_or(E_INVALIDARG)?
            + 1;
        let mut retry = None;
        // Fill spare holds with real decode outputs before the target.
        // On reversal the next request can use such a picture
        // even though it was not a displayed slot in this request.
        let spare = if self.retain && !next.masks.is_empty() {
            exact.capacity(wanted.len() - missing.len())
        } else {
            0
        };
        // Drivers have different reorder depths. Feed only as far as needed.
        // When the verified tail runs out, drain once and leave no live cursor.
        for _ in 0..512 {
            self.cancel.check()?;
            if consumed < end && retry.is_none() {
                let (pts, bytes) = &packets[consumed];
                let sample = make_sample(*pts, bytes, consumed == 0)?;
                match self.feed(&sample) {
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
                    // A hit may still be decoded as a reference of a miss.
                    if hits[i].is_some() {
                        continue;
                    }
                    self.emit(i, sample, send)?;
                    if self.held[..ticks.len()].iter().all(Option::is_some) {
                        #[cfg(test)]
                        {
                            self.sparse.submitted = consumed - skip;
                        }
                        if !draining && active.ids.len() <= 120 && watermark == last * 10 {
                            self.sparse.active = Some(active);
                            for (i, &unit) in exact.units.iter().enumerate() {
                                if hits[i].is_none()
                                    || (skip != 0 && prior.live.contains(&Some(unit)))
                                {
                                    self.sparse.live[i] = Some(unit);
                                }
                            }
                            self.sparse.shown = last;
                        }
                        self.sparse.held = Some(exact);
                        return Ok(());
                    }
                } else if spare > 0
                    && t >= 0
                    && t % 10 == 0
                    && t < ticks[0]
                    && let Some(i) = packets[..consumed]
                        .iter()
                        .position(|(pts, _)| *pts == t / 10)
                    && packets.iter().filter(|(pts, _)| *pts == t / 10).count() == 1
                {
                    let key = (next.ids[i], t / 10);
                    let anchors = &mut self.sparse.anchors;
                    if (spare > 1 || anchors.first().is_none_or(|a| a.age == 0))
                        && !anchors
                            .iter()
                            .any(|a| a.key == key || (a.age == 0 && a.key.1 > key.1))
                    {
                        anchors.truncate(spare - 1);
                        anchors.push(Anchor {
                            source: next.source,
                            key,
                            age: 0,
                            sample,
                        });
                    }
                }
            } else if let Some((pts, bytes)) = packets.get(consumed) {
                let sample = match retry.take() {
                    Some(sample) => sample,
                    None => make_sample(*pts, bytes, consumed == 0)?,
                };
                self.feed(&sample)?;
                active.ids.push(next.ids[consumed]);
                consumed += 1;
            } else if !draining {
                self.cancel.check()?;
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
            masks: vec![],
        }
    }

    #[test]
    fn carried_samples_cannot_expand_the_flush_or_output_budgets() {
        for n in 1..=MAX_OUTPUTS {
            let key = Exact {
                source: [3; 32],
                units: vec![(0, 0); n],
            };
            for hits in 0..=n {
                assert!(key.capacity(hits) + n <= MAX_OUTPUTS);
                if hits == n {
                    assert_eq!(key.capacity(hits), MAX_OUTPUTS - n);
                }
                if hits < n && hits <= PIN_LIMIT {
                    assert!(key.capacity(hits) + hits <= PIN_LIMIT);
                }
            }
        }
    }

    #[test]
    fn only_a_live_run_can_extend_a_large_hold() {
        let mut prior = Cursor {
            active: Some(run(0, &[1, 2, 3, 4, 5, 6])),
            shown: 4,
            ..Default::default()
        };
        let next = run(0, &[1, 2, 3, 4, 5, 6]);
        let exact = Exact {
            source: next.source,
            units: vec![(6, 6), (1, 4), (4, 3), (2, 2), (3, 1)],
        };
        let hits = [None, Some(0), Some(8), Some(9), Some(10), None, None, None];
        let can_continue = |c: &Cursor, n: &Sparse| c.can_continue(n, &exact, &hits);
        // Same ordinal and PTS in a hold from an older flush are not
        // enough. All four hits must belong to the current run.
        assert!(!can_continue(&prior, &next));
        for (slot, &unit) in exact.units[1..].iter().enumerate() {
            prior.live[slot] = Some(unit);
        }
        assert!(can_continue(&prior, &next));
        let append = run(0, &[1, 2, 3, 4, 5, 6, 7]);
        assert!(can_continue(&prior, &append));
        // The skipped B picture cannot be inserted back into decode order.
        prior.active = Some(run(0, &[1, 2, 3, 4, 6]));
        assert!(!can_continue(&prior, &append));
        prior.active = Some(run(0, &[1, 2, 3, 4, 5, 6]));
        let mut edited = run(0, &[1, 2, 3, 4, 5, 6]);
        edited.source[0] ^= 1;
        assert!(!can_continue(&prior, &edited));
        prior.shown = 6;
        assert!(!can_continue(&prior, &next));
        prior.interrupted();
        assert!(!can_continue(&prior, &next));
    }

    #[test]
    fn exact_matches_require_the_same_revision_ordinal_and_time() {
        let packets = (0..6).map(|t| (t, vec![])).collect::<Vec<_>>();
        let mut index = run(10, &[11, 12, 13, 14, 15]);
        let prior = Exact::new(&index, &packets, &[1, 2, 3, 4]).unwrap();
        let current = Exact::new(&index, &packets, &[4, 3, 2, 1]).unwrap();
        assert_eq!(
            &current.matches(Some(&prior), &[])[..4],
            &[Some(3), Some(2), Some(1), Some(0)]
        );
        let current = Exact::new(&index, &packets, &[5, 4, 3, 0]).unwrap();
        assert_eq!(
            &current.matches(Some(&prior), &[])[..4],
            &[None, Some(3), Some(2), None]
        );
        assert_eq!(current.matches(None, &[]), [None; MAX_OUTPUTS]);
        index.source[31] ^= 1;
        let edit = Exact::new(&index, &packets, &[1, 2, 3, 4]).unwrap();
        assert_eq!(edit.matches(Some(&prior), &[]), [None; MAX_OUTPUTS]);
        let changed = Exact {
            source: prior.source,
            units: vec![(11, 2), (14, 5)],
        };
        assert_eq!(changed.matches(Some(&prior), &[]), [None; MAX_OUTPUTS]);
    }

    #[test]
    fn full_reversal_and_partial_reversal_have_different_surface_budgets() {
        let pictures = |times: [u16; MAX_OUTPUTS]| Exact {
            source: [9; 32],
            units: times.into_iter().map(|t| (t, i64::from(t))).collect(),
        };
        let prior = pictures([33, 34, 36, 38, 40, 42, 44, 48]);
        let reverse = pictures([48, 44, 42, 40, 38, 36, 34, 33]);
        assert_eq!(
            reverse.matches(Some(&prior), &[]).iter().flatten().count(),
            8
        );
        let partial = pictures([49, 48, 44, 40, 36, 34, 33, 32]);
        assert_eq!(
            partial.matches(Some(&prior), &[255, 127, 96, 64, 15, 7, 3, 1, 1, 1]),
            [None, None, None, None, None, Some(1), Some(0), None]
        );
    }

    #[test]
    fn requested_picture_wins_over_costlier_reference_hits() {
        let prior = Exact {
            source: [2; 32],
            units: vec![(0, 0), (1, 1), (2, 2)],
        };
        let next = Exact {
            source: prior.source,
            units: vec![(0, 0), (1, 1), (2, 2), (3, 3)],
        };
        // The first AU is needed by the missing fourth picture. Reusing
        // 1 and 2 would eliminate more input but delay the exact target.
        let hits = next.matches(Some(&prior), &[15, 2, 4, 8]);
        assert_eq!(&hits[..4], &[Some(0), Some(1), None, None]);
    }

    #[test]
    fn pruning_keeps_shared_references_and_requires_a_proven_rap_to_move_hvcc() {
        let mut index = run(0, &[1, 2, 4, 5, 6, 7, 8, 9]);
        index.masks = vec![15, 15, 8, 8, 3, 3, 2, 0, 0];
        let mut packets = index
            .ids
            .iter()
            .map(|&id| (i64::from(id), vec![]))
            .collect::<Vec<_>>();
        prune(&mut index, &mut packets, 3);
        assert_eq!(index.ids, [0, 1, 5, 6, 7]);
        assert_eq!(
            packets.into_iter().map(|(t, _)| t).collect::<Vec<_>>(),
            [0, 1, 5, 6, 7]
        );
        let mut cross = run(0, &[1, 29, 33]);
        cross.masks = vec![1, 1, 2, 2];
        let mut packets = vec![(0, vec![]); 4];
        prune(&mut cross, &mut packets, 2);
        assert_eq!(cross.ids, [0, 1, 29, 33]);
        assert_eq!(packets.len(), 4);
        let config = [32, 33, 34]
            .into_iter()
            .flat_map(|kind| [0, 0, 0, 1, kind << 1, 1, 1])
            .collect::<Vec<_>>();
        packets[0].1 = config
            .iter()
            .copied()
            .chain([0, 0, 0, 1, 38, 1, 128])
            .collect();
        packets[2].1 = vec![0, 0, 0, 1, 2, 1, 128];
        prune(&mut cross, &mut packets, 2);
        assert_eq!(cross.ids, [0, 1, 29, 33]);
        let cra = vec![0, 0, 0, 1, 42, 1, 128];
        packets[2].1 = cra.clone();
        prune(&mut cross, &mut packets, 2);
        assert_eq!(cross.ids, [29, 33]);
        assert_eq!(packets[0].1, [config, cra].concat());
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
