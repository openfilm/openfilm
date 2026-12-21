//! Bounded little-endian messages from the trusted desktop host. No routes,
//! filesystem paths, texture handles or byte offsets are accepted as input.
use std::io::{self, ErrorKind::InvalidData, Read};

pub const LANES: usize = 6;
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
pub struct Job {
    pub packets: Vec<(i64, Vec<u8>)>,
    pub wanted: Vec<i64>,
}
impl Job {
    #[cfg(test)]
    pub fn target(&self) -> i64 {
        self.packets.last().unwrap().0
    }
    fn read(r: &mut impl Read) -> io::Result<Self> {
        let n = u32le(r)? as usize;
        let word = u32le(r)?;
        let count = (word & 65535) as usize;
        require((23..=CONFIG).contains(&n) && (1..=PACKETS).contains(&count))?;
        let mut bytes = vec![0; n];
        r.read_exact(&mut bytes)?;
        let mut prefix = config(&bytes)?;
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
        // Two optional one-based positions in this exact decode plan.
        let mut wanted = vec![packets.last().unwrap().0];
        for at in [(word >> 16) & 255, word >> 24] {
            if at > 0 {
                require((at as usize) < count)?;
                let pts = packets[at as usize - 1].0;
                require(!wanted.contains(&pts))?;
                wanted.push(pts);
            }
        }
        Ok(Self { packets, wanted })
    }
}
pub enum Command {
    Batch(u32, Vec<Job>),
    Release(u32, usize),
}
pub fn receive(r: &mut impl Read) -> io::Result<Command> {
    let mut magic = [0; 4];
    r.read_exact(&mut magic)?;
    require(magic == MAGIC)?;
    let id = u32le(r)?;
    let n = u32le(r)? as usize;
    require(id != 0)?;
    if (0x80000000..0x80000000 + LANES * 3).contains(&n) {
        return Ok(Command::Release(id, n - 0x80000000));
    }
    require((1..=LANES).contains(&n))?;
    let mut jobs = Vec::with_capacity(n);
    for _ in 0..n {
        jobs.push(Job::read(r)?);
    }
    Ok(Command::Batch(id, jobs))
}
#[cfg(test)]
mod tests {
    use super::*;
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
