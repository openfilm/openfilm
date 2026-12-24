//! Bounded little-endian messages from the trusted desktop host. No routes,
//! filesystem paths, texture handles or byte offsets are accepted as input.
use std::io::{self, ErrorKind::InvalidData, Read};

pub const LANES: usize = 6;
pub const BURST: usize = 8;
pub const SLOTS: usize = LANES * 3 * 3;
const MAX: usize = 12 << 20;
const CONFIG: usize = 65536;
const PACKETS: usize = 120;
const MAGIC: [u8; 4] = *b"OFP1";
fn require(ok: bool) -> io::Result<()> {
    ok.then_some(()).ok_or_else(|| InvalidData.into())
}
fn u32le(r: &mut impl Read) -> io::Result<u32> {
    let mut b = [0; 4];
    r.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b))
}
fn take<'a>(buf: &mut &'a [u8], len: usize) -> io::Result<&'a [u8]> {
    let (head, tail) = buf.split_at_checked(len).ok_or(InvalidData)?;
    *buf = tail;
    Ok(head)
}
// Only length-prefixed hvc1, Main 10, 4:2:0. Preserve parameter sets
// byte-for-byte, including colour VUI. Drop container SEI arrays.
fn config(data: &[u8]) -> io::Result<Vec<u8>> {
    require(
        data.len() >= 23
            && data[0] == 1
            && data[1] & 31 == 2
            && data[16] & 3 == 1
            && data[17] & 7 == 2
            && data[18] & 7 == 2
            && data[21] & 3 == 3,
    )?;
    let mut rest = &data[23..];
    let mut out = Vec::new();
    let mut found = 0u8;
    for _ in 0..data[22] {
        let a = take(&mut rest, 3)?;
        let ty = a[0] & 63;
        for _ in 0..u16::from_be_bytes([a[1], a[2]]) {
            let l = take(&mut rest, 2)?;
            let nal = take(&mut rest, u16::from_be_bytes([l[0], l[1]]) as usize)?;
            require(nal.len() >= 2 && (nal[0] >> 1) & 63 == ty)?;
            if (32..=34).contains(&ty) {
                out.extend_from_slice(&[0, 0, 0, 1]);
                out.extend_from_slice(nal);
                found |= 1 << (ty - 32);
            }
        }
    }
    require(found == 7 && rest.is_empty())?;
    Ok(out)
}
fn annex_b(mut bytes: &mut [u8]) -> io::Result<()> {
    require(!bytes.is_empty())?;
    while !bytes.is_empty() {
        let (head, tail) = bytes.split_at_mut_checked(4).ok_or(InvalidData)?;
        let n = u32::from_be_bytes(head[..].try_into().unwrap()) as usize;
        require(n >= 2 && n <= tail.len())?;
        head.copy_from_slice(&[0, 0, 0, 1]);
        bytes = &mut tail[n..];
    }
    Ok(())
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct Stream {
    pub start: bool,
    pub end: bool,
}
// Sparse continuation is restricted to verified desktop burst requests.
// Each request is still independently decodable after a discontinuity.
pub struct Sparse {
    pub source: [u8; 32],
    pub ids: Vec<u16>,
    // Bit k marks a member of wanted[k]'s complete dependency set.
    // Empty on legacy indexed bursts. Zeros are optional reordering input.
    pub masks: Vec<u8>,
}
impl Sparse {
    fn validate_masks(&self, packets: &[(i64, Vec<u8>)], wanted: &[i64]) -> io::Result<()> {
        if self.masks.is_empty() {
            return Ok(());
        }
        let allowed = ((1u16 << wanted.len()) - 1) as u8;
        require(self.masks.len() == packets.len() && self.masks.iter().all(|m| m & !allowed == 0))?;
        require(!self.masks.windows(2).any(|m| m[0] == 0 && m[1] != 0))?;
        for (slot, &pts) in wanted.iter().enumerate() {
            let bit = 1 << slot;
            // Its own access unit is the last element of a verified plan.
            let end = self
                .masks
                .iter()
                .rposition(|m| m & bit != 0)
                .ok_or(InvalidData)?;
            require(
                packets[end].0 == pts && packets.iter().filter(|(t, _)| *t == pts).count() == 1,
            )?;
        }
        Ok(())
    }
}
pub struct Job {
    pub sparse: Option<Sparse>,
    pub stream: Option<Stream>,
    pub packets: Vec<(i64, Vec<u8>)>,
    pub wanted: Vec<i64>,
}
impl Job {
    /// Confirm an independent single-layer IDR or CRA. For the first AU
    /// also return the exact Annex B parameter prefix for a second decoder.
    pub(crate) fn rap_header(&self, i: usize) -> Option<&[u8]> {
        Self::rap_prefix(&self.packets.get(i)?.1, i == 0)
    }

    pub(crate) fn rap_prefix(data: &[u8], first_packet: bool) -> Option<&[u8]> {
        let mut pos = 0;
        let mut prefix = 0;
        let mut parameters = 0;
        while pos <= CONFIG {
            let nal = data.get(pos..)?.strip_prefix(&[0, 0, 0, 1])?;
            let [a, b, first, ..] = *nal else { return None };
            if a & 0x81 != 0 || b != 1 {
                return None;
            }
            let kind = a >> 1;
            match kind {
                19..=21 if first & 0x80 != 0 && (!first_packet || parameters == 7) => {
                    return Some(&data[..prefix]);
                }
                32..=34 if first_packet && pos == prefix => parameters |= 1 << (kind - 32),
                35 | 39 => {} // access-unit delimiter or prefix SEI
                _ => return None,
            }
            pos += 4 + nal[..nal.len().min(CONFIG)]
                .windows(4)
                .position(|v| v == [0, 0, 0, 1])?;
            if kind <= 34 {
                prefix = pos;
            }
        }
        None
    }

    #[cfg(test)]
    pub fn target(&self) -> i64 {
        self.packets.last().unwrap().0
    }
    pub(crate) fn read(r: &mut impl Read, mode: usize) -> io::Result<Self> {
        let sequential = matches!(mode, 0x60000000 | 0x20000000);
        let burst = matches!(mode, 0x50000000 | 0x70000000);
        let mut indexed = false;
        let mut masked = false;
        let mut wanted = Vec::with_capacity(BURST);
        if burst {
            let tag = u32le(r)?;
            indexed = tag & 0x8000_0000 != 0;
            masked = tag & 0x4000_0000 != 0;
            require(!masked || indexed)?;
            let n = (tag & 0x3fff_ffff) as usize;
            // A short seek can follow a longer indexed group without
            // dropping the decoder cursor. Only the complete dependency
            // format is valid for those two or three output slots.
            let short = mode == 0x50000000 && masked && (2..=3).contains(&n);
            require(short || (indexed && n == 1) || (4..=BURST).contains(&n))?;
            for _ in 0..n {
                let mut b = [0; 8];
                r.read_exact(&mut b)?;
                let pts = i64::from_le_bytes(b);
                require((0..=86_400_000_000).contains(&pts) && !wanted.contains(&pts))?;
                wanted.push(pts);
            }
        }
        let stream = if sequential {
            let flags = u32le(r)?;
            let output = u32le(r)?;
            require(flags <= 3 && (1..=3).contains(&output))?;
            for _ in 0..output {
                let mut b = [0; 8];
                r.read_exact(&mut b)?;
                let pts = i64::from_le_bytes(b);
                require(
                    (0..=86_400_000_000).contains(&pts) && wanted.last().is_none_or(|&t| pts > t),
                )?;
                wanted.push(pts);
            }
            Some(Stream {
                start: flags & 1 != 0,
                end: flags & 2 != 0,
            })
        } else {
            None
        };
        let n = u32le(r)? as usize;
        let word = u32le(r)?;
        let count = (word & 65535) as usize;
        require((23..=CONFIG).contains(&n) && count <= PACKETS)?;
        require(count > 0 || stream.is_some_and(|s| !s.start))?;
        require(!(sequential || burst) || word >> 16 == 0)?;
        let sparse = if indexed {
            let mut source = [0; 32];
            r.read_exact(&mut source)?;
            let mut ids = Vec::with_capacity(count);
            for _ in 0..count {
                let mut buf = [0; 2];
                r.read_exact(&mut buf)?;
                let i = u16::from_le_bytes(buf);
                require(i < 4096 && ids.last().is_none_or(|&prev| prev < i))?;
                ids.push(i);
            }
            let mut masks = vec![0; if masked { count } else { 0 }];
            r.read_exact(&mut masks)?;
            Some(Sparse { source, ids, masks })
        } else {
            None
        };
        let mut bytes = vec![0; n];
        r.read_exact(&mut bytes)?;
        let mut prefix = config(&bytes)?;
        if stream.is_some_and(|s| !s.start) {
            prefix.clear();
        }
        let mut packets = Vec::with_capacity(count);
        let mut left = MAX;
        for _ in 0..count {
            let mut b = [0; 8];
            r.read_exact(&mut b)?;
            let pts = i64::from_le_bytes(b);
            let size = u32le(r)? as usize;
            require((0..=86_400_000_000).contains(&pts) && size >= 6 && size <= left)?;
            left -= size;
            let mut data = std::mem::take(&mut prefix);
            let start = data.len();
            data.resize(start + size, 0);
            r.read_exact(&mut data[start..])?;
            annex_b(&mut data[start..])?;
            packets.push((pts, data));
        }
        if sequential || burst {
            if let Some(index) = &sparse {
                index.validate_masks(&packets, &wanted)?;
            }
            return Ok(Self {
                sparse,
                packets,
                wanted,
                stream,
            });
        }
        // Two optional one-based positions in this exact decode plan.
        wanted.push(packets.last().unwrap().0);
        for at in [(word >> 16) & 255, word >> 24] {
            if at > 0 {
                require((at as usize) < count)?;
                let pts = packets[at as usize - 1].0;
                require(!wanted.contains(&pts))?;
                wanted.push(pts);
            }
        }
        Ok(Self {
            sparse,
            packets,
            wanted,
            stream,
        })
    }
}
pub enum Command {
    Batch(u32, Vec<Job>),
    // Mode zero has one to three outputs per lane. Each lane is
    // independently decodable, even if their presentation times differ.
    Planar(u32, Job, usize),
    Composite(u32, Vec<Job>, Vec<crate::composite::Layer>, bool),
    // The reader will parse one remaining job for each subsequent layer.
    CompositeSeek(u32, Job, Vec<crate::composite::Layer>, usize),
    Cancel(u32),
    Release(u32, usize),
}
pub fn receive(r: &mut impl Read) -> io::Result<Command> {
    let mut magic = [0; 4];
    r.read_exact(&mut magic)?;
    require(magic == MAGIC)?;
    let id = u32le(r)?;
    let n = u32le(r)? as usize;
    require(id != 0)?;
    if n == 0x90000000 {
        return Ok(Command::Cancel(id));
    }
    if (0x80000000..0x80000000 + LANES * 3).contains(&n) {
        return Ok(Command::Release(id, n - 0x80000000));
    }
    let mode = n & 0xf0000000;
    require(matches!(
        mode,
        0 | 0x20000000 | 0x40000000 | 0x50000000 | 0x60000000 | 0x70000000
    ))?;
    let n = n & 0x0fffffff;
    require((1..=LANES).contains(&n))?;
    let mut layers = Vec::new();
    if mode != 0 {
        require(n >= 3)?;
    }
    if mode >= 0x40000000 {
        let mut seen = [false; LANES];
        for _ in 0..n {
            let mut params = [0f32; 64];
            for v in &mut params {
                *v = f32::from_bits(u32le(r)?);
                require(v.is_finite())?;
            }
            let layer = crate::composite::Layer::new(params).map_err(|_| InvalidData)?;
            layer.validate(n).map_err(|_| InvalidData)?;
            let at = params[60] as usize;
            require(at < n && at as f32 == params[60] && !seen[at])?;
            seen[at] = true;
            layers.push(layer);
        }
    }
    let mut jobs = Vec::with_capacity(n);
    for lane in 0..n {
        let job = Job::read(r, mode)?;
        if mode == 0 && n > 1 {
            return Ok(Command::Planar(id, job, n));
        }
        if lane == 0 && matches!(mode, 0x40000000 | 0x50000000 | 0x70000000) {
            return Ok(Command::CompositeSeek(id, job, layers, mode));
        }
        jobs.push(job);
    }
    if mode == 0x20000000 {
        require(jobs.iter().all(|j| j.wanted.len() <= 2))?;
    }
    if mode == 0 || mode == 0x20000000 {
        Ok(Command::Batch(id, jobs))
    } else {
        Ok(Command::Composite(id, jobs, layers, mode == 0x70000000))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn burst_ordinals_are_optional_bounded_and_strictly_increasing() {
        let mut config = vec![0u8; 23];
        config[..2].copy_from_slice(&[1, 2]);
        config[16..19].copy_from_slice(&[1, 2, 2]);
        config[21..23].copy_from_slice(&[3, 3]);
        for ty in [32, 33, 34] {
            config.extend([ty, 0, 1, 0, 2, ty << 1, 1]);
        }
        let packet = |ids: Option<[u16; 4]>| {
            let mut b = (if ids.is_some() { 0x8000_0004u32 } else { 4 })
                .to_le_bytes()
                .to_vec();
            for t in 0..4i64 {
                b.extend(t.to_le_bytes());
            }
            b.extend((config.len() as u32).to_le_bytes());
            b.extend(4u32.to_le_bytes());
            if let Some(ids) = ids {
                b.extend([9u8; 32]);
                for id in ids {
                    b.extend(id.to_le_bytes());
                }
            }
            b.extend(&config);
            for t in 0..4i64 {
                b.extend(t.to_le_bytes());
                b.extend(6u32.to_le_bytes());
                b.extend([0, 0, 0, 2, 2, 1]);
            }
            b
        };
        let parse = |b: &[u8]| Job::read(&mut &b[..], 0x5000_0000);
        assert!(parse(&packet(None)).unwrap().sparse.is_none());
        let valid = packet(Some([0, 3, 7, 4095]));
        let sparse = parse(&valid).unwrap().sparse.unwrap();
        assert_eq!(sparse.source, [9; 32]);
        assert_eq!(sparse.ids, [0, 3, 7, 4095]);
        assert!(sparse.masks.is_empty());
        let masked = |masks: [u8; 4]| {
            let mut b = valid.clone();
            b[3] |= 0x40;
            let offset = 4 + 4 * 8 + 8 + 32 + 4 * 2;
            b.splice(offset..offset, masks);
            b
        };
        let tags = [15, 14, 12, 8];
        let mut b = masked(tags);
        let sparse = parse(&b).unwrap().sparse.unwrap();
        assert_eq!(sparse.masks, tags);
        for (n, masks) in [(2, [3, 2, 0, 0]), (3, [7, 6, 4, 0])] {
            let mut short = masked(masks);
            short[0] = n;
            short.drain(4 + n as usize * 8..4 + 4 * 8);
            let job = parse(&short).unwrap();
            assert_eq!(job.wanted.len(), n as usize);
            assert_eq!(job.sparse.unwrap().masks, masks);
            assert!(Job::read(&mut &short[..], 0x7000_0000).is_err());
            for end in 0..short.len() {
                assert!(parse(&short[..end]).is_err());
            }
            short[3] = 0x80;
            assert!(parse(&short).is_err());
        }
        for end in 0..b.len() {
            assert!(parse(&b[..end]).is_err());
        }
        b[3] = 0x40;
        assert!(parse(&b).is_err());
        for masks in [
            [31, 14, 12, 8],
            [15, 0, 12, 8],
            [15, 15, 12, 8],
            [7, 6, 4, 0],
        ] {
            assert!(parse(&masked(masks)).is_err());
        }
        let mut reverse = masked([15, 7, 3, 1]);
        for n in 0..4usize {
            reverse[4 + n * 8] = (3 - n) as u8;
        }
        assert_eq!(parse(&reverse).unwrap().wanted, [3, 2, 1, 0]);
        for ids in [[1, 1, 2, 3], [0, 3, 2, 4], [0, 1, 2, 4096]] {
            assert!(parse(&packet(Some(ids))).is_err());
        }
        for end in 0..valid.len() {
            assert!(parse(&valid[..end]).is_err());
        }
    }

    #[test]
    fn tail_masks_and_eight_slots_do_not_alias_targets() {
        let mut packets = (0..10).map(|t| (t, vec![])).collect::<Vec<_>>();
        let wanted = [0, 1, 2, 3, 4, 5, 6, 7];
        let index = Sparse {
            source: [1; 32],
            ids: (0..10).collect(),
            masks: vec![255, 254, 252, 248, 240, 224, 192, 128, 0, 0],
        };
        index.validate_masks(&packets, &wanted).unwrap();
        packets[9].0 = 7;
        assert!(index.validate_masks(&packets, &wanted).is_err());
    }
    #[test]
    fn lengths() {
        for mut a in [
            vec![],
            vec![1, 2, 3],
            vec![0, 0, 0, 1, 2],
            vec![255, 255, 255, 255, 1, 2],
            vec![0, 0, 0, 2, 1, 1, 0],
        ] {
            assert!(annex_b(&mut a).is_err())
        }
        let mut a = [0, 0, 0, 2, 1, 2, 0, 0, 0, 3, 4, 5, 6];
        annex_b(&mut a).unwrap();
        assert_eq!(a, [0, 0, 0, 1, 1, 2, 0, 0, 0, 1, 4, 5, 6]);
    }
    #[test]
    fn frames() {
        for h in [
            b"OFP1\x02\0\0\0\x12\0\0\x80",
            b"OFP1\x02\0\0\0\0\0\0\0",
            b"bad!\x01\0\0\0\0\0\0\0",
            b"OFP1\0\0\0\0\0\0\0\0",
            b"OFP1\x01\0\0\0\x07\0\0\0",
        ] {
            assert!(receive(&mut &h[..]).is_err());
        }
        assert!(matches!(
            receive(&mut &b"OFP1\x02\0\0\0\x11\0\0\x80"[..]),
            Ok(Command::Release(2, 17))
        ));
    }
}
