//! Independent random-access points in one verified camera seek. The
//! primary decoder keeps the later DPB. The optional worker decodes the
//! older group, including leading pictures that need both RAPs.
use crate::{Gpu, Job, Lane, Work, input::Sparse, spawn_worker};
use std::sync::{atomic::Ordering, mpsc::Sender};

pub struct Plan {
    older: u8,
    newer: u8,
    boundary: usize,
    prefix: usize,
}

impl Plan {
    pub fn new(job: &Job) -> Option<Self> {
        let index = job.sparse.as_ref()?;
        let masks = &index.masks;
        if job.stream.is_some()
            || !(4..=8).contains(&job.wanted.len())
            || masks.len() != job.packets.len()
            || masks.len() != index.ids.len()
        {
            return None;
        }
        // Each bit's first occurrence is that output's verified root.
        // The wire may present the newer group first on a reverse drag.
        let older = *masks.first()?;
        let allowed = ((1u16 << job.wanted.len()) - 1) as u8;
        if masks.iter().any(|m| m & !allowed != 0) {
            return None;
        }
        let newer = allowed ^ older;
        for group in [older, newer] {
            if group == 0
                || group.leading_zeros() + group.trailing_zeros() + group.count_ones() != 8
            {
                return None;
            }
        }
        let boundary = masks.iter().position(|m| m & newer != 0)?;
        if masks[boundary] & newer != newer || index.ids[boundary].checked_sub(index.ids[0])? > 120
        {
            return None;
        }
        // A lone shared CRA is already available in the older decoder.
        // There must be enough independent input to amortize another MFT.
        let mut independent = 0;
        let cut = job.packets[boundary].0;
        for (i, (&mask, (pts, _))) in masks.iter().zip(&job.packets).enumerate() {
            if i == boundary {
                continue;
            }
            if mask & older != 0 {
                if mask & newer != 0 || *pts >= cut {
                    return None;
                }
            } else if mask & newer != 0 {
                if *pts <= cut {
                    return None;
                }
                independent += 1;
            }
        }
        if independent < 2 {
            return None;
        }
        let prefix = job.rap_header(0)?.len();
        job.rap_header(boundary)?;
        Some(Self {
            older,
            newer,
            boundary,
            prefix,
        })
    }

    pub fn divide(self, job: Job) -> ((Job, usize), (Job, usize)) {
        let index = job.sparse.expect("validated indexed burst");
        let mut header = job.packets[0].1[..self.prefix].to_vec();
        let branch = |group: u8| {
            let offset = group.trailing_zeros() as usize;
            let end = offset + group.count_ones() as usize;
            let job = Job {
                stream: None,
                sparse: None,
                packets: Vec::new(),
                wanted: job.wanted[offset..end].to_vec(),
            };
            let sparse = Sparse {
                source: index.source,
                ids: vec![],
                masks: vec![],
            };
            (job, sparse, offset)
        };
        let (mut old, mut a, x) = branch(self.older);
        let (mut new, mut b, y) = branch(self.newer);
        for (i, packet) in job.packets.into_iter().enumerate() {
            let mask = index.masks[i];
            let id = index.ids[i];
            if i == self.boundary {
                // Only the shared CRA ever needs to occur in both plans.
                header.extend_from_slice(&packet.1);
                new.packets.push((packet.0, std::mem::take(&mut header)));
                b.ids.push(id);
                b.masks.push((mask & self.newer) >> y);
            }
            if mask & self.older != 0 {
                old.packets.push(packet);
                a.ids.push(id);
                a.masks.push((mask & self.older) >> x);
            } else if i != self.boundary {
                // A verified zero-mask reorder tail belongs to the final RAP.
                new.packets.push(packet);
                b.ids.push(id);
                b.masks.push(mask >> y);
            }
        }
        old.sparse = Some(a);
        new.sparse = Some(b);
        ((old, x), (new, y))
    }
}

pub const READY: u8 = 1;
pub const DECODED: u8 = 2;
const BACKOFF: u8 = 8;

// A warm transform may still have no DXVA surfaces. Only count an MFT as
// already charged against the adapter budget once it has actually decoded.
fn capacity(available: Option<u64>, fresh: usize, states: impl Iterator<Item = u8>) -> usize {
    const COST: u64 = 512 << 20;
    let reserve = (768 + fresh as u64 * 64) << 20;
    let Some(mut spare) = available.and_then(|n| n.checked_sub(reserve)) else {
        return 0;
    };
    let mut keep = 0;
    for state in states {
        if state != DECODED {
            if spare < COST {
                return keep;
            }
            spare -= COST;
        }
        keep += 1;
    }
    // Keep a 128 MiB gap between starting and retiring a worker.
    (keep + (spare.saturating_sub(128 << 20) / COST) as usize).min(2)
}

fn resize_target(current: usize, budget: usize, cooldown: &mut u8) -> usize {
    if budget < current {
        *cooldown = BACKOFF;
    } else if *cooldown != 0 {
        *cooldown -= 1;
        return current;
    }
    budget
}

pub struct Pool {
    cap: usize,
    cameras: usize,
    cooldown: u8,
    workers: Vec<Lane>,
}
impl Default for Pool {
    fn default() -> Self {
        let cap = std::env::var("OPENFILM_PREVIEW_GOP_WORKERS")
            .ok()
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(2)
            .min(2);
        Self {
            cap,
            cameras: 0,
            cooldown: 0,
            workers: vec![],
        }
    }
}
impl Pool {
    fn trim(&mut self, count: usize) {
        while self.workers.len() > count {
            let lane = self.workers.pop().unwrap();
            drop(lane.send);
            let _ = lane.worker.join();
        }
    }

    pub fn prepare(&mut self, gpu: &Gpu, first: &Job, fresh: usize, cameras: usize) {
        if self.cap == 0 {
            return;
        }
        // Reverse indexing always maps a helper to the same camera. A
        // change in track count retires all previous helper DPBs first.
        if self.cameras != cameras {
            self.trim(0);
            self.cameras = cameras;
        }
        let burst =
            first.sparse.as_ref().is_some_and(|s| !s.masks.is_empty()) && first.wanted.len() >= 4;
        if !burst && self.workers.is_empty() {
            return;
        }
        if first.stream.is_some() {
            self.trim(0);
            return;
        }
        let states = self.workers.iter().map(|w| w.state.load(Ordering::Acquire));
        let budget = capacity(gpu.local_headroom(), fresh, states).min(self.cap);
        let budget = resize_target(self.workers.len(), budget, &mut self.cooldown);
        self.trim(budget);
        // Warm off the critical path. Never wait for startup, and never
        // ask an unavailable worker to take ownership of a sub-plan.
        if burst {
            while self.workers.len() < budget {
                let Ok(worker) = spawn_worker(gpu.device.clone(), None) else {
                    self.cooldown = BACKOFF;
                    break;
                };
                self.workers.push(worker);
            }
        }
    }

    // Only the final lanes are eligible. Each helper has at most one job
    // until the next batch fence and cannot evict a still-pinned output.
    pub fn for_lane(&self, i: usize) -> Option<Sender<Work>> {
        let worker = self.workers.get(self.cameras.checked_sub(i + 1)?)?;
        (worker.state.load(Ordering::Acquire) >= READY && !worker.worker.is_finished())
            .then(|| worker.send.clone())
    }
}

#[cfg(test)]
#[path = "split/tests.rs"]
mod tests;
impl Drop for Pool {
    fn drop(&mut self) {
        self.trim(0);
    }
}
