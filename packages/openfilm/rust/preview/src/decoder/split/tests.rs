use super::*;

fn nal(ty: u8) -> Vec<u8> {
    vec![0, 0, 0, 1, ty << 1, 1, 0x80]
}

fn fixture(reverse: bool) -> Job {
    // A CRA for frame 32 is decoded before the leading frames 29..31.
    let mut first = Vec::new();
    for ty in [32, 33, 34, 35, 39, 19] {
        first.extend(nal(ty));
    }
    let mut packets = vec![
        (0, first),
        (28, nal(1)),
        (32, nal(21)),
        (30, nal(8)),
        (29, nal(8)),
        (31, nal(8)),
        (36, nal(1)),
        (34, nal(1)),
        (33, nal(1)),
        (35, nal(1)),
        (40, nal(1)),
    ];
    let mut ids = vec![0, 25, 29, 30, 31, 32, 33, 34, 35, 36, 37];
    let mut masks = vec![15u8, 15, 254, 14, 2, 8, 224, 224, 32, 128, 0];
    let mut wanted = (28..=35).collect::<Vec<_>>();
    if reverse {
        wanted.reverse();
        ids.pop();
        packets.pop();
        masks.pop();
        masks.iter_mut().for_each(|m| *m = m.reverse_bits());
    }
    Job {
        sparse: Some(Sparse {
            source: [11; 32],
            ids,
            masks,
        }),
        stream: None,
        wanted,
        packets,
    }
}

#[test]
fn both_directions_keep_the_complete_open_gop_and_slot_mapping() {
    for reverse in [false, true] {
        let job = fixture(reverse);
        let expected = job.wanted.clone();
        let prefix = job.rap_header(0).unwrap().to_vec();
        let ((old, x), (new, y)) = Plan::new(&job).unwrap().divide(job);
        assert_eq!((x, y), if reverse { (4, 0) } else { (0, 4) });
        assert_eq!(old.sparse.as_ref().unwrap().ids, [0, 25, 29, 30, 31, 32]);
        assert_eq!(old.packets[2].1, nal(21));
        assert_eq!(new.packets[0].1, [prefix, nal(21)].concat());
        assert_eq!(
            new.sparse.as_ref().unwrap().ids,
            if reverse {
                vec![29, 33, 34, 35, 36]
            } else {
                vec![29, 33, 34, 35, 36, 37]
            }
        );
        for (part, offset) in [(old, x), (new, y)] {
            assert_eq!(part.wanted, expected[offset..offset + 4]);
            let index = part.sparse.unwrap();
            assert_eq!(index.source, [11; 32]);
            for (slot, pts) in part.wanted.into_iter().enumerate() {
                let i = index
                    .masks
                    .iter()
                    .rposition(|m| m & (1 << slot) != 0)
                    .unwrap();
                assert_eq!(part.packets[i].0, pts);
            }
        }
    }
}

#[test]
fn ambiguous_roots_and_non_random_access_never_split() {
    for mutate in [
        (|j: &mut Job| j.packets[0].1 = nal(20)) as fn(&mut Job),
        |j| j.packets[2].1 = nal(1),
        |j| j.packets[2].1.truncate(6),
        |j| j.packets[2].1[6] = 0,
        |j| j.packets[2].1[5] = 9,
        |j| j.sparse.as_mut().unwrap().masks.clear(),
        |j| j.sparse.as_mut().unwrap().masks[0] = 255,
        |j| j.sparse.as_mut().unwrap().masks[0] = 21,
        |j| j.sparse.as_mut().unwrap().masks[2] = 126,
        |j| j.sparse.as_mut().unwrap().masks[3] = 30,
        |j| j.packets[3].0 = 34,
        |j| j.packets[7].0 = 28,
    ] {
        let mut job = fixture(false);
        mutate(&mut job);
        assert!(Plan::new(&job).is_none());
    }
}

#[test]
fn pool_budget_accounts_for_pending_float_outputs_and_limits_two_helpers() {
    let slots = |n: u64, states: &[u8]| capacity(Some(n << 20), 8, states.iter().copied());
    assert_eq!(capacity(None, 8, [DECODED; 2].into_iter()), 0);
    assert_eq!(slots(1200, &[DECODED, DECODED]), 0);
    assert_eq!(slots(1792, &[]), 0);
    assert_eq!(slots(1920, &[]), 1);
    assert_eq!(slots(1792, &[READY, READY]), 1);
    assert_eq!(slots(1792, &[0, READY]), 1);
    assert_eq!(slots(1792, &[READY, DECODED]), 2);
    assert_eq!(slots(1400, &[DECODED, READY]), 1);
    assert_eq!(slots(1400, &[DECODED, DECODED]), 2);
    assert_eq!(slots(8192, &[]), 2);
}

#[test]
fn pressure_releases_immediately_but_recovery_waits() {
    let mut cooldown = 0;
    assert_eq!(resize_target(0, 2, &mut cooldown), 2);
    assert_eq!(resize_target(2, 1, &mut cooldown), 1);
    assert_eq!(resize_target(1, 2, &mut cooldown), 1);
    assert_eq!(resize_target(1, 0, &mut cooldown), 0);
    for _ in 0..BACKOFF {
        assert_eq!(resize_target(0, 2, &mut cooldown), 0);
    }
    assert_eq!(resize_target(0, 2, &mut cooldown), 2);
}
