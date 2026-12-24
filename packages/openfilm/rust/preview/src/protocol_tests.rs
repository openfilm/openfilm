//! Protocol tests run with a byte stream, fake numeric handles and a
//! controllable fence. No device, media file or timing benchmark required.
use super::*;
use crate::{Lease, Slot, early_target, publish::Publisher, release};
use std::{
    io::{Cursor, Write},
    sync::Mutex,
    time::{Duration, Instant},
};

fn header(id: u32, word: u32) -> Vec<u8> {
    let mut b = b"OFP1".to_vec();
    b.extend(id.to_le_bytes());
    b.extend(word.to_le_bytes());
    b
}

fn burst(id: u32, progressive: bool, indexed: bool) -> Vec<u8> {
    fixture(id, progressive, indexed, false)
}

fn fixture(id: u32, progressive: bool, indexed: bool, masked: bool) -> Vec<u8> {
    let mut b = header(id, if progressive { 0x70000003 } else { 0x50000003 });
    for i in 0..3 {
        let mut layer = [0f32; 64];
        layer[2] = 3840.;
        layer[3] = 2160.;
        for j in [7, 8, 13, 18, 23] {
            layer[j] = 1.;
        }
        layer[60] = i as f32;
        for f in layer {
            b.extend(f.to_le_bytes());
        }
    }
    let mut config = vec![0u8; 23];
    config[..2].copy_from_slice(&[1, 2]);
    config[16..19].copy_from_slice(&[1, 2, 2]);
    config[21..23].copy_from_slice(&[3, 3]);
    for ty in [32, 33, 34] {
        config.extend([ty, 0, 1, 0, 2, ty << 1, 1]);
    }
    for i in 0..3 {
        let tag = if masked {
            0xc0000004u32
        } else if indexed {
            0x80000004u32
        } else {
            4
        };
        b.extend(tag.to_le_bytes());
        let reverse = masked && i == 1;
        for t in 0..4i64 {
            b.extend(if reverse { 3 - t } else { t }.to_le_bytes());
        }
        b.extend((config.len() as u32).to_le_bytes());
        b.extend(4u32.to_le_bytes());
        if indexed {
            b.extend([5; 32]);
            for i in 0..4u16 {
                b.extend(i.to_le_bytes());
            }
            if masked {
                b.extend(if reverse {
                    [15, 7, 3, 1]
                } else {
                    [15, 14, 12, 8]
                });
            }
        }
        b.extend(&config);
        for t in 0..4i64 {
            b.extend(t.to_le_bytes());
            b.extend(6u32.to_le_bytes());
            b.extend([0, 0, 0, 2, 2, 1]);
        }
    }
    b
}

fn request(reader: &Reader) -> Request {
    match reader.next() {
        Some(Action::Render(job)) => job,
        _ => panic!("expected render"),
    }
}

fn check_cancelled(cancel: &Cancel) {
    assert!(cancel.stopped());
    assert_eq!(cancel.check().unwrap_err().code().0 as u32, 0x800704c7);
    assert_eq!(cancel.close().unwrap_err().code().0 as u32, 0x800704c7);
}

#[test]
fn each_masked_lane_can_start_before_the_next_payload_is_written() {
    for progressive in [false, true] {
        let (read, mut write) = io::pipe().unwrap();
        let (start, ready) = mpsc::channel();
        let writer = thread::spawn(move || {
            let bytes = fixture(18, progressive, true, true);
            let header = 12 + 3 * 64 * 4;
            let length = (bytes.len() - header) / 3;
            write.write_all(&bytes[..header]).unwrap();
            for (i, lane) in bytes[header..].chunks_exact(length).enumerate() {
                write.write_all(lane).unwrap();
                assert_eq!(ready.recv_timeout(Duration::from_secs(3)).unwrap(), i);
            }
        });
        let reader = Reader::start(read);
        let req = request(&reader);
        assert_eq!(req.jobs.len(), 1);
        assert_eq!(req.progressive, progressive);
        let mut rows = crate::Frame::rows(&req.jobs[0]).unwrap();
        crate::dispatch(req.jobs, req.tail, 3, &mut rows, &req.cancel, |lane, _| {
            start.send(lane).unwrap();
            Ok(())
        })
        .unwrap();
        assert_eq!(&rows[0].inputs[..3], &[0, 3, 0]);
        assert_eq!(&rows[3].inputs[..3], &[3, 0, 3]);
        writer.join().unwrap();
        assert!(reader.next().is_none());
        reader.finish().unwrap();
    }
}

fn planar_lane() -> Vec<u8> {
    // Reuse only the config and four access units of a non-indexed
    // fixture. Ordinary jobs carry reference ordinals instead of PTS.
    let wire = fixture(1, false, false, false);
    let body = &wire[12 + 3 * 64 * 4..];
    body[4 + 4 * 8..body.len() / 3].to_vec()
}

fn release_header() -> Vec<u8> {
    let mut bytes = header(32, 0x40000006);
    let example = fixture(1, false, false, false);
    for i in 0..6 {
        let mut layer = example[12..12 + 64 * 4].to_vec();
        layer[60 * 4..61 * 4].copy_from_slice(&(i as f32).to_le_bytes());
        bytes.extend(layer);
    }
    bytes
}

#[test]
fn playback_still_receives_the_whole_schedule_before_advancing() {
    for mode in [0x20000000u32, 0x60000000u32] {
        let mut bytes = header(32, mode | 6);
        let composed = mode == 0x60000000;
        if composed {
            bytes.extend_from_slice(&release_header()[12..]);
        }
        for _ in 0..6 {
            bytes.extend(1u32.to_le_bytes()); // initial stream batch
            bytes.extend(1u32.to_le_bytes());
            bytes.extend(3i64.to_le_bytes());
            bytes.extend(planar_lane());
        }
        let reader = Reader::start(Cursor::new(bytes));
        let req = request(&reader);
        assert_eq!(req.layers.is_some(), composed);
        assert!(req.tail.is_none());
        assert_eq!(req.jobs.len(), 6);
        assert!(req.jobs.iter().all(|j| j.stream.is_some_and(|s| s.start)));
        assert!(reader.next().is_none());
        reader.finish().unwrap();
    }
}

#[test]
fn six_camera_release_starts_each_decode_before_the_next_lane_arrives() {
    for refs in [false, true] {
        let (read, mut write) = io::pipe().unwrap();
        let (started, ready) = mpsc::channel();
        let writer = thread::spawn(move || {
            write.write_all(&release_header()).unwrap();
            for i in 0..6 {
                let mut lane = planar_lane();
                if refs {
                    lane[6..8].copy_from_slice(if i % 2 == 0 { &[1, 3] } else { &[3, 1] });
                }
                write.write_all(&lane).unwrap();
                assert_eq!(ready.recv_timeout(Duration::from_secs(3)).unwrap(), i);
            }
            write.write_all(&header(32, 0x80000000)).unwrap();
        });
        let reader = Reader::start(read);
        let req = request(&reader);
        assert_eq!(req.lanes, 6);
        assert_eq!(req.layers.unwrap().len(), 6);
        assert!(!req.progressive);
        let mut rows = crate::Frame::rows(&req.jobs[0]).unwrap();
        crate::dispatch(req.jobs, req.tail, 6, &mut rows, &req.cancel, |i, job| {
            assert_eq!(job.wanted[0], 3);
            started.send(i).unwrap();
            Ok(())
        })
        .unwrap();
        assert_eq!(rows.len(), if refs { 3 } else { 1 });
        assert_eq!(rows[0].inputs, [0; 6]);
        if refs {
            assert_eq!(rows[1].inputs, [1, 2, 1, 2, 1, 2]);
            assert_eq!(rows[2].inputs, [2, 1, 2, 1, 2, 1]);
        }
        writer.join().unwrap();
        assert!(matches!(reader.next(), Some(Action::Release(32, 0))));
        assert!(reader.next().is_none());
        reader.finish().unwrap();
    }
}

#[test]
fn a_mismatched_release_lane_fails_before_composition_and_drains_later_inputs() {
    let mut bytes = release_header();
    for i in 0..6 {
        let mut lane = planar_lane();
        if i == 2 {
            lane[6] = 1;
        }
        bytes.extend(lane);
    }
    bytes.extend(burst(33, true, true));
    let reader = Reader::start(Cursor::new(bytes));
    let req = request(&reader);
    let mut rows = crate::Frame::rows(&req.jobs[0]).unwrap();
    let mut sent = 0;
    let result = crate::dispatch(req.jobs, req.tail, 6, &mut rows, &req.cancel, |_, _| {
        sent += 1;
        Ok(())
    });
    assert_eq!(sent, 2);
    assert_eq!(
        result.unwrap_err().code(),
        windows::Win32::Foundation::E_INVALIDARG
    );
    let next = request(&reader);
    assert_eq!(next.id, 33);
    assert_eq!(next.tail.unwrap().into_iter().count(), 2);
    assert!(reader.next().is_none());
    reader.finish().unwrap();
}

#[test]
fn truncated_planar_tail_rejects_the_whole_batch() {
    let mut bytes = header(7, 2);
    bytes.extend(planar_lane());
    bytes.extend(planar_lane());
    bytes.pop();
    let reader = Reader::start(Cursor::new(bytes));
    let req = request(&reader);
    let mut sent = 0;
    let result = crate::dispatch(
        req.jobs,
        req.tail,
        req.lanes,
        &mut [],
        &req.cancel,
        |_, _| {
            sent += 1;
            Ok(())
        },
    );
    assert_eq!(sent, 1);
    assert_eq!(
        result.unwrap_err().code(),
        windows::Win32::Foundation::E_INVALIDARG
    );
    assert!(reader.next().is_none());
    assert_eq!(
        reader.finish().unwrap_err().kind(),
        io::ErrorKind::UnexpectedEof
    );
}

#[test]
fn planar_seeks_overlap_the_reader_and_keep_each_cameras_wire_order() {
    let payload = planar_lane();
    let (read, mut write) = io::pipe().unwrap();
    let (started, ready) = mpsc::channel();
    let writer = thread::spawn(move || {
        write.write_all(&header(4, 3)).unwrap();
        for (i, refs) in [[0, 0], [3, 2], [1, 0]].iter().enumerate() {
            let mut bytes = payload.clone();
            bytes[6..8].copy_from_slice(refs);
            write.write_all(&bytes).unwrap();
            assert_eq!(ready.recv_timeout(Duration::from_secs(3)).unwrap(), i);
        }
        write.write_all(&header(4, 0x80000005)).unwrap();
    });
    let reader = Reader::start(read);
    let req = request(&reader);
    assert!(req.layers.is_none() && req.jobs.len() == 1 && req.lanes == 3);
    let mut stamps = Vec::new();
    crate::dispatch(
        req.jobs,
        req.tail,
        req.lanes,
        &mut [],
        &req.cancel,
        |lane, job| {
            stamps.extend(job.wanted);
            started.send(lane).unwrap();
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(stamps, [3, 3, 2, 1, 3, 0]);
    writer.join().unwrap();
    assert!(matches!(reader.next(), Some(Action::Release(4, 5))));
    assert!(reader.next().is_none());
    reader.finish().unwrap();
}

#[test]
fn failed_dispatch_discards_partial_work_without_reusing_a_cursor() {
    use windows::Win32::Foundation::{E_FAIL, E_INVALIDARG};
    for mode in ["truncated", "different_pts", "worker_closed"] {
        let mut bytes = fixture(7, true, true, true);
        if mode == "truncated" {
            bytes.pop();
        } else {
            bytes.extend(header(6, 0x80000000));
        }
        let reader = Reader::start(Cursor::new(bytes));
        let mut req = request(&reader);
        if mode == "different_pts" {
            req.jobs[0].wanted[3] = 4;
        }
        let mut rows = crate::Frame::rows(&req.jobs[0]).unwrap();
        let worker = req.cancel.clone();
        let mut sent = 0;
        let result = crate::dispatch(req.jobs, req.tail, 3, &mut rows, &req.cancel, |lane, _| {
            if mode == "worker_closed" && lane == 1 {
                return Err(E_FAIL.into());
            }
            sent += 1;
            Ok(())
        });
        assert_eq!(sent, if mode == "truncated" { 2 } else { 1 });
        assert_eq!(
            result.unwrap_err().code(),
            if mode == "worker_closed" {
                E_FAIL
            } else {
                E_INVALIDARG
            }
        );
        req.cancel.close().unwrap();
        req.cancel.reject();
        assert!(worker.discarded());
        assert!(!worker.stopped());
        if mode == "truncated" {
            assert!(reader.next().is_none());
            assert_eq!(
                reader.finish().unwrap_err().kind(),
                io::ErrorKind::UnexpectedEof
            );
        } else {
            assert!(matches!(reader.next(), Some(Action::Release(6, 0))));
            assert!(reader.next().is_none());
            reader.finish().unwrap();
        }
    }
}

#[test]
fn queued_masked_successor_cannot_block_cancel_or_a_busy_retry() {
    let mut data = fixture(11, true, true, true);
    data.extend(fixture(12, true, true, true));
    data.extend(header(11, 0x90000000));
    data.extend(fixture(13, false, true, true));
    let reader = Reader::start(Cursor::new(data));
    let first = request(&reader);
    let deadline = Instant::now() + Duration::from_secs(3);
    while !first.cancel.stopped() && Instant::now() < deadline {
        thread::yield_now();
    }
    check_cancelled(&first.cancel);
    let mut rows = crate::Frame::rows(&first.jobs[0]).unwrap();
    assert!(
        crate::dispatch(
            first.jobs,
            first.tail,
            3,
            &mut rows,
            &first.cancel,
            |_, _| panic!()
        )
        .is_err()
    );
    // A busy batch is dropped before receiving any tail payload.
    let busy = request(&reader);
    assert_eq!(busy.id, 12);
    busy.cancel.close().unwrap();
    drop(busy);
    let retry = request(&reader);
    assert_eq!(retry.id, 13);
    let mut sent = 0;
    crate::dispatch(
        retry.jobs,
        retry.tail,
        3,
        &mut rows,
        &retry.cancel,
        |_, _| {
            sent += 1;
            Ok(())
        },
    )
    .unwrap();
    assert_eq!(sent, 3);
    retry.cancel.close().unwrap();
    assert!(reader.next().is_none());
    reader.finish().unwrap();
}

#[test]
fn progressive_mode_uses_the_burst_payload_and_cancel_is_exact() {
    for progressive in [false, true] {
        for indexed in [false, true] {
            let data = burst(81, progressive, indexed);
            let reader = Reader::start(Cursor::new(data));
            let req = request(&reader);
            assert_eq!((req.id, req.lanes, req.progressive), (81, 3, progressive));
            assert_eq!(req.layers.unwrap().len(), 3);
            assert_eq!(req.jobs.len(), 1);
            let mut rows = crate::Frame::rows(&req.jobs[0]).unwrap();
            let mut sent = 0;
            crate::dispatch(req.jobs, req.tail, 3, &mut rows, &req.cancel, |_, job| {
                assert_eq!(job.sparse.is_some(), indexed);
                assert_eq!(job.wanted, [0, 1, 2, 3]);
                sent += 1;
                Ok(())
            })
            .unwrap();
            assert_eq!(sent, 3);
            assert!(reader.next().is_none());
            reader.finish().unwrap();
        }
    }
    assert!(matches!(
        input::receive(&mut &header(55, 0x90000000)[..]),
        Ok(Command::Cancel(55))
    ));
    for (id, word) in [
        (0, 0x90000000),
        (55, 0x90000001),
        (55, 0x70000002),
        (55, 0x70000007),
    ] {
        assert!(input::receive(&mut &header(id, word)[..]).is_err());
    }
    for slot in 0..8 {
        for outstanding in 0..8 {
            assert!(!early_target(false, slot, outstanding));
            assert_eq!(
                early_target(true, slot, outstanding),
                slot == 0 && outstanding >= 2
            );
        }
    }
}

#[test]
fn reader_preempts_a_busy_batch_without_consuming_the_ack_queue() {
    let mut input = burst(17, true, true);
    for i in 0..SLOTS {
        input.extend(header(1 + i as u32, 0x80000000));
    }
    input.extend(burst(18, false, false));
    input.extend(header(17, 0x90000000));
    input.extend(header(17, 0x90000000));
    let reader = Reader::start(Cursor::new(input));
    let current = request(&reader);
    // Simulate a blocked renderer. An entire pool of ACKs and one pending
    // decode cannot block a cancellation behind them.
    let deadline = Instant::now() + Duration::from_secs(3);
    while !current.cancel.stopped() && Instant::now() < deadline {
        thread::yield_now();
    }
    check_cancelled(&current.cancel);
    for i in 0..SLOTS {
        assert!(matches!(reader.next(),Some(Action::Release(id,0)) if id==1+i as u32));
    }
    let next = request(&reader);
    assert_eq!(next.id, 18);
    next.cancel.close().unwrap();
    assert!(reader.next().is_none());
    reader.finish().unwrap();
}

#[test]
fn queued_cancel_is_local_and_recycling_an_id_is_safe() {
    let mut input = header(22, 0x90000000);
    input.extend(burst(21, true, false));
    input.extend(burst(22, false, false));
    input.extend(header(22, 0x90000000));
    input.extend(burst(22, true, true));
    let reader = Reader::start(Cursor::new(input));
    let a = request(&reader);
    let b = request(&reader);
    let c = request(&reader);
    assert!(reader.next().is_none());
    reader.finish().unwrap();
    a.cancel.close().unwrap();
    check_cancelled(&b.cancel);
    c.cancel.close().unwrap();
    c.cancel.stop();
    assert!(!c.cancel.stopped(), "late cancel after terminal OK");
}

#[test]
fn eof_drains_complete_requests_but_rejects_truncation() {
    let valid = burst(77, true, false);
    let data = burst(78, false, true);
    for end in [0, 1, 8, 12, data.len() - 1] {
        let mut bytes = valid.clone();
        bytes.extend(&data[..end]);
        let reader = Reader::start(Cursor::new(bytes));
        let req = request(&reader);
        assert_eq!(req.id, 77);
        assert_eq!(req.tail.unwrap().into_iter().count(), 2);
        req.cancel.close().unwrap();
        if end == data.len() - 1 {
            // A staged job can start, but a truncated third camera
            // can never turn into a complete composite.
            let bad = request(&reader);
            let mut rows = crate::Frame::rows(&bad.jobs[0]).unwrap();
            assert!(
                crate::dispatch(bad.jobs, bad.tail, 3, &mut rows, &bad.cancel, |_, _| Ok(()))
                    .is_err()
            );
        }
        assert!(reader.next().is_none());
        let result = reader.finish();
        if end == 0 {
            result.unwrap()
        } else {
            assert_eq!(result.unwrap_err().kind(), io::ErrorKind::UnexpectedEof);
        }
    }
}

#[derive(Clone, Default)]
struct Output(Arc<Mutex<Vec<u8>>>);
impl Write for Output {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
impl Output {
    fn bytes(&self) -> Vec<u8> {
        self.0.lock().unwrap().clone()
    }
}

#[test]
fn first_fence_does_not_block_gather_or_duplicate_the_target() {
    use crate::{
        gather::{Arrival, gather},
        schedule::Frame,
    };
    let mut output = Output::default();
    let (queued, wait) = mpsc::channel();
    let publisher = Publisher::start(output.clone(), move |()| {
        // Progress requires the renderer to dispatch another row.
        wait.recv_timeout(Duration::from_secs(3)).unwrap();
        Ok(())
    })
    .unwrap();
    let cancel = Cancel::default();
    let mut lease = Lease::default();
    let mut pending = None;
    let plan: Vec<_> = (0..4)
        .map(|i| Frame {
            pts: i as i64 + 99,
            inputs: [i; input::LANES],
        })
        .collect();
    let (send, receive) = mpsc::channel();
    for slot in [1, 0, 3, 2] {
        for lane in 0..3 {
            send.send(Ok(Arrival {
                lane,
                slot,
                picture: slot,
            }))
            .unwrap();
        }
    }
    drop(send);
    let mut left = 4;
    gather(&[4; 3], &plan, receive, Ok(()), |i, _| {
        left -= 1;
        if early_target(true, i, left) {
            lease.claim(9, i, || Ok(12345))?;
            pending = Some(publisher.submit((), &cancel, &lease, 99)?);
        }
        if i == 3 {
            assert!(output.bytes().is_empty());
            queued.send(()).unwrap();
        }
        Ok(())
    })
    .unwrap();
    pending.unwrap().complete(&mut lease, Ok(())).unwrap();
    let handle = lease.claim(9, 0, || panic!("duplicated target")).unwrap();
    assert!(lease.claim(9, 1, || panic!()).is_err());
    cancel.close().unwrap();
    writeln!(output, "OK 9 {handle} 99 22 100 33 101 44 102").unwrap();
    assert_eq!(
        output.bytes(),
        b"PART 9 0 12345 99\nOK 9 12345 99 22 100 33 101 44 102\n"
    );
}

#[test]
fn canceled_or_failed_fence_never_publishes_an_unsynchronized_lease() {
    for cancel_during_wait in [false, true] {
        let output = Output::default();
        let ticket = Cancel::default();
        let mut lease = Lease::default();
        lease.claim(4, 0, || Ok(72)).unwrap();
        let thread_ticket = ticket.clone();
        let publisher = Publisher::start(output.clone(), move |()| {
            if cancel_during_wait {
                thread_ticket.stop();
                Ok(())
            } else {
                Err(windows::Win32::Foundation::E_FAIL.into())
            }
        })
        .unwrap();
        let pending = publisher.submit((), &ticket, &lease, 55).unwrap();
        let final_sync = if cancel_during_wait {
            Ok(())
        } else {
            Err(windows::Win32::Foundation::E_FAIL.into())
        };
        assert!(pending.complete(&mut lease, final_sync).is_err());
        assert!(output.bytes().is_empty());
        assert!(lease.releasable(4, None));
        if cancel_during_wait {
            check_cancelled(&ticket);
        }
    }
}

#[test]
fn failed_optional_wait_reuses_unpublished_handle_only_after_final_sync() {
    let mut output = Output::default();
    let publisher = Publisher::start(output.clone(), |()| {
        Err(windows::Win32::Foundation::E_FAIL.into())
    })
    .unwrap();
    for terminal_error in [true, false] {
        let mut slots = [Slot::default()];
        let lease = &mut slots[0].lease;
        let cancel = Cancel::default();
        lease.claim(4, 0, || Ok(72)).unwrap();
        let pending = publisher.submit((), &cancel, lease, 55).unwrap();
        pending.complete(lease, Ok(())).unwrap();
        assert!(output.bytes().is_empty());
        assert!(lease.releasable(4, None));
        assert!(lease.claim(5, 0, || panic!()).is_err());
        if terminal_error {
            cancel.stop();
            check_cancelled(&cancel);
            release(&mut slots, 4, None).unwrap();
        } else {
            let handle = lease.claim(4, 0, || panic!("duplicate target")).unwrap();
            cancel.close().unwrap();
            writeln!(output, "OK 4 {handle} 55").unwrap();
            assert_eq!(output.bytes(), b"OK 4 72 55\n");
            release(&mut slots, 4, Some(0)).unwrap();
        }
        assert_eq!(slots[0].lease.batch, 0);
    }
}

#[test]
fn only_the_matching_ack_releases_a_published_target_on_error() {
    let output = Output::default();
    let publisher = Publisher::start(output.clone(), |()| Ok(())).unwrap();
    let mut slots: [Slot; 2] = std::array::from_fn(|_| Slot::default());
    for (ordinal, slot) in slots.iter_mut().enumerate() {
        slot.lease
            .claim(7, ordinal, || Ok(35 + ordinal as u64))
            .unwrap();
    }
    let cancel = Cancel::default();
    publisher
        .submit((), &cancel, &slots[0].lease, 86)
        .unwrap()
        .complete(
            &mut slots[0].lease,
            Err(windows::Win32::Foundation::E_FAIL.into()),
        )
        .unwrap_err();
    assert_eq!(output.bytes(), b"PART 7 0 35 86\n");
    cancel.stop();
    check_cancelled(&cancel);
    release(&mut slots, 7, None).unwrap();
    release(&mut slots, 7, Some(1)).unwrap();
    release(&mut slots, 8, Some(0)).unwrap();
    assert_eq!(slots[1].lease.batch, 0);
    assert_eq!(slots[0].lease.batch, 7);
    release(&mut slots, 7, Some(0)).unwrap();
    release(&mut slots, 7, Some(0)).unwrap();
    assert_eq!(slots[0].lease.batch, 0);
    assert_eq!(slots[0].lease.claim(8, 0, || Ok(99)).unwrap(), 99);
}
#[test]
fn live_pipe_stops_a_running_request_and_orders_ack_after_terminal() {
    let (read, mut write) = io::pipe().unwrap();
    let reader = Reader::start(read);
    write.write_all(&burst(40, true, false)).unwrap();
    let first = request(&reader);
    assert_eq!(first.id, 40);
    assert!(!first.cancel.stopped());
    // A real pipe remains open while the host consumes an early target,
    // acknowledges it, then cancels the outstanding reference frames.
    write.write_all(&header(40, 0x80000000)).unwrap();
    write.write_all(&header(40, 0x90000000)).unwrap();
    let deadline = Instant::now() + Duration::from_secs(3);
    while !first.cancel.stopped() && Instant::now() < deadline {
        thread::yield_now();
    }
    check_cancelled(&first.cancel);
    assert!(matches!(reader.next(), Some(Action::Release(40, 0))));
    write.write_all(&burst(41, false, false)).unwrap();
    let second = request(&reader);
    assert_eq!(second.id, 41);
    second.cancel.close().unwrap();
    write.write_all(&header(41, 0x90000000)).unwrap();
    drop(write);
    assert!(reader.next().is_none());
    reader.finish().unwrap();
    assert!(!second.cancel.stopped());
}

#[test]
fn uncertain_output_after_flush_error_retains_target_until_ack() {
    struct Broken(Output);
    impl Write for Broken {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0.write(bytes)
        }
        fn flush(&mut self) -> io::Result<()> {
            Err(io::ErrorKind::BrokenPipe.into())
        }
    }
    let output = Output::default();
    let publisher = Publisher::start(Broken(output.clone()), |()| Ok(())).unwrap();
    let mut lease = Lease::default();
    lease.claim(7, 0, || Ok(34)).unwrap();
    let pending = publisher
        .submit((), &Cancel::default(), &lease, 2300)
        .unwrap();
    assert!(pending.complete(&mut lease, Ok(())).is_err());
    assert_eq!(output.bytes(), b"PART 7 0 34 2300\n");
    assert!(!lease.releasable(7, None));
    assert!(lease.releasable(7, Some(0)));
}
