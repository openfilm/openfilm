//! Join each camera's callbacks by its validated schedule. Different
//! decoders can return a GOP in different orders, including during drain.
use crate::{
    input::{BURST, LANES},
    schedule::Frame,
};
use std::sync::mpsc::Receiver;
use windows::{Win32::Foundation::E_FAIL, core::Result};

pub struct Arrival<T> {
    pub lane: usize,
    pub slot: usize,
    pub picture: T,
}

/// The worker returns a slot in its own wanted list. The clock maps that
/// slot to a unique output PTS. Prefer a complete target already waiting
/// in the channel. Without a scene, retain planar batch copy order.
pub fn gather<T>(
    counts: &[usize],
    plan: &[Frame],
    replies: Receiver<Result<Arrival<T>>>,
    mut status: Result<()>,
    mut queue: impl FnMut(usize, &[T]) -> Result<()>,
) -> Result<Vec<T>> {
    let mut images: [[Option<T>; BURST]; LANES] =
        std::array::from_fn(|_| std::array::from_fn(|_| None));
    let mut seen = [[false; BURST]; LANES];
    let mut inputs = Vec::with_capacity(counts.len());
    let mut received = 0;
    let mut queued = 0;
    let mut ready = 0u8;
    let mut target_sent = false;
    let mut next = None;
    // Each worker owns a sender for exactly one job. Even a partial send
    // failure, a bad frame or a GPU error must drain all jobs before reuse.
    while let Some(message) = next.take().or_else(|| replies.recv().ok()) {
        if status.is_err() {
            continue;
        }
        status = (|| {
            let Arrival {
                lane,
                slot,
                picture,
            } = message?;
            if lane >= counts.len()
                || lane >= LANES
                || slot >= counts[lane]
                || slot >= BURST
                || seen[lane][slot]
            {
                return Err(E_FAIL.into());
            }
            seen[lane][slot] = true;
            images[lane][slot] = Some(picture);
            received += 1;
            if plan.is_empty() {
                return Ok(());
            }
            let (ordinal, frame) = plan
                .iter()
                .enumerate()
                .find(|(_, f)| f.inputs[lane] == slot)
                .ok_or(E_FAIL)?;
            let row = &frame.inputs[..counts.len()];
            if row.iter().enumerate().all(|(i, &k)| seen[i][k]) {
                ready |= 1 << ordinal;
            }
            while ready != 0 {
                // During a reverse seek several earlier PTS can arrive
                // while the GPU is allocating surfaces. Before submitting
                // such a reference, check for an already decoded target.
                // Never wait for a missing camera or stall an idle GPU.
                if !target_sent && ready & 1 == 0 {
                    next = replies.try_recv().ok();
                    if next.is_some() {
                        break;
                    }
                }
                let first = ready.trailing_zeros() as usize;
                ready &= ready - 1;
                inputs.clear();
                for (i, &k) in plan[first].inputs[..counts.len()].iter().enumerate() {
                    inputs.push(images[i][k].take().ok_or(E_FAIL)?);
                }
                queue(first, &inputs)?;
                target_sent |= first == 0;
                queued += 1;
            }
            Ok(())
        })();
    }
    status?;
    if received != counts.iter().sum::<usize>() || queued != plan.len() {
        return Err(E_FAIL.into());
    }
    if plan.is_empty() {
        Ok(images.into_iter().flatten().flatten().collect())
    } else {
        Ok(Vec::new())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{input::Job, schedule::Clock};
    use std::{sync::mpsc, thread, time::Duration};

    fn frame(lane: usize, slot: usize) -> Result<Arrival<usize>> {
        Ok(Arrival {
            lane,
            slot,
            picture: lane * 100 + slot,
        })
    }

    #[test]
    fn a_ready_target_overtakes_backlogged_references_without_reordering_cameras() {
        let plan: Vec<_> = (0..BURST)
            .map(|i| Frame {
                pts: (BURST - i) as i64,
                inputs: std::array::from_fn(|lane| (i + lane) % BURST),
            })
            .collect();
        let (tx, rx) = mpsc::channel();
        for row in plan.iter().rev() {
            for (lane, &slot) in row.inputs.iter().enumerate().rev() {
                tx.send(frame(lane, slot)).unwrap();
            }
        }
        drop(tx);
        let mut order = vec![];
        gather(&[BURST; LANES], &plan, rx, Ok(()), |ordinal, pictures| {
            for (lane, &picture) in pictures.iter().enumerate() {
                assert_eq!(picture, lane * 100 + plan[ordinal].inputs[lane]);
            }
            order.push(ordinal);
            Ok(())
        })
        .unwrap();
        assert_eq!(order, (0..BURST).collect::<Vec<_>>());
    }

    #[test]
    fn queues_each_complete_pts_before_later_decode_finishes() {
        let jobs: Vec<_> = (0..LANES)
            .map(|i| {
                let mut wanted: Vec<_> = (0..BURST as i64).rev().collect();
                wanted.rotate_left(i);
                Job {
                    stream: None,
                    sparse: None,
                    wanted,
                    packets: vec![],
                }
            })
            .collect();
        let (plan, _) = Clock::default().plan(&jobs).unwrap();
        let (tx, rx) = mpsc::channel();
        let (submitted, ack) = mpsc::channel();
        // Wait for the first queue before the remainder can be produced.
        // A renderer that waits for every camera's entire batch will time out.
        let producer = thread::spawn(move || {
            for pts in 0..BURST as i64 {
                for (lane, job) in jobs.iter().enumerate().rev() {
                    let slot = job.wanted.iter().position(|&t| t == pts).unwrap();
                    tx.send(Ok(Arrival {
                        lane,
                        slot,
                        picture: (lane, pts),
                    }))
                    .unwrap();
                }
                assert_eq!(ack.recv_timeout(Duration::from_secs(3)).unwrap(), pts);
            }
        });
        let mut order = vec![];
        let result = gather(&[BURST; LANES], &plan, rx, Ok(()), |ordinal, pictures| {
            let pts = plan[ordinal].pts;
            assert_eq!(pictures.len(), LANES);
            for (lane, picture) in pictures.iter().enumerate() {
                assert_eq!(*picture, (lane, pts));
            }
            order.push(ordinal);
            submitted.send(pts).unwrap();
            Ok(())
        })
        .unwrap();
        producer.join().unwrap();
        assert_eq!(order, (0..BURST).rev().collect::<Vec<_>>());
        assert!(result.is_empty());
    }

    #[test]
    fn planar_copies_keep_wire_order() {
        let (tx, rx) = mpsc::channel();
        for (lane, slot) in [(2, 0), (1, 1), (0, 0), (1, 0), (2, 2), (2, 1)] {
            tx.send(frame(lane, slot)).unwrap();
        }
        drop(tx);
        let result = gather(&[1, 2, 3], &[], rx, Ok(()), |_, _| {
            panic!("planar batch queued")
        })
        .unwrap();
        assert_eq!(result, [0, 100, 101, 200, 201, 202]);
    }

    #[test]
    fn no_partial_or_duplicate_picture_can_complete_a_batch() {
        for cases in [
            vec![frame(0, 0), frame(1, 0)],
            vec![frame(0, 0), frame(1, 0), frame(2, 0), frame(0, 0)],
            vec![frame(0, 0), frame(1, 0), frame(3, 0)],
            vec![frame(0, 0), frame(1, 0), frame(2, 1)],
            vec![frame(0, 0), Err(E_FAIL.into()), frame(1, 0), frame(2, 0)],
        ] {
            let (tx, rx) = mpsc::channel();
            for f in cases {
                tx.send(f).unwrap();
            }
            drop(tx);
            let mut queued = 0;
            let result = gather(
                &[1, 1, 1],
                &[Frame {
                    pts: 0,
                    inputs: [0; LANES],
                }],
                rx,
                Ok(()),
                |_, _| {
                    queued += 1;
                    Ok(())
                },
            );
            assert!(result.is_err());
            assert!(queued <= 1);
        }
    }

    #[test]
    fn a_late_decoder_error_invalidates_a_fully_queued_group() {
        let (tx, rx) = mpsc::channel();
        for lane in 0..LANES {
            tx.send(frame(lane, 0)).unwrap();
        }
        // The last worker failed after delivering its last requested
        // picture. The renderer still has to fence, but cannot publish.
        tx.send(Err(E_FAIL.into())).unwrap();
        drop(tx);
        let plan = [Frame {
            pts: 0,
            inputs: [0; LANES],
        }];
        let mut queued = 0;
        let result = gather(&[1; LANES], &plan, rx, Ok(()), |_, _| {
            queued += 1;
            Ok(())
        });
        assert_eq!(queued, 1);
        assert_eq!(result.unwrap_err().code(), E_FAIL);
    }

    #[test]
    fn failed_setup_cannot_queue_or_publish_worker_results() {
        let (tx, rx) = mpsc::channel();
        for lane in 0..LANES {
            tx.send(frame(lane, 0)).unwrap();
        }
        drop(tx);
        let plan = [Frame {
            pts: 0,
            inputs: [0; LANES],
        }];
        let result = gather(&[1; LANES], &plan, rx, Err(E_FAIL.into()), |_, _| {
            panic!("dispatched after initialization failure")
        });
        assert_eq!(result.unwrap_err().code(), E_FAIL);
    }

    #[test]
    fn failed_dispatch_drains_all_late_replies() {
        let (tx, rx) = mpsc::channel();
        let (failed, wait) = mpsc::channel();
        let producer = thread::spawn(move || {
            for lane in 0..3 {
                tx.send(frame(lane, 0)).unwrap();
            }
            wait.recv_timeout(Duration::from_secs(3)).unwrap();
            // A renderer dropping the receiver on the first error could
            // leave old commands running during the next request.
            for lane in 0..3 {
                tx.send(frame(lane, 1)).unwrap();
            }
        });
        let plan = [
            Frame {
                pts: 0,
                inputs: [0; LANES],
            },
            Frame {
                pts: 1,
                inputs: [1; LANES],
            },
        ];
        let result = gather(&[2; 3], &plan, rx, Ok(()), |ordinal, _| {
            assert_eq!(ordinal, 0);
            failed.send(()).unwrap();
            Err(E_FAIL.into())
        });
        assert!(result.is_err());
        producer.join().unwrap();
    }
}
