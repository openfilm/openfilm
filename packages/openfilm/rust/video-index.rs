//! Stable presentation order of AVC samples. Decoding itself stays on the device.
//! Input is checked by the demuxer and the JS adapter: non-negative safe integers in microseconds.
#![no_std]
const MAX: usize = 120_000;
const BITS: usize = 11;
const BUCKETS: usize = 1 << BITS;
static mut TIMES: [f64; MAX] = [0.0; MAX];
static mut A: [u32; MAX] = [0; MAX];
static mut B: [u32; MAX] = [0; MAX];

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[unsafe(no_mangle)]
pub fn input_ptr() -> *mut f64 {
    (&raw mut TIMES).cast()
}

#[unsafe(no_mangle)]
pub fn order(count: usize) -> *const u32 {
    let n = count.min(MAX);
    // SAFETY: three disjoint arrays, single-threaded WASM with no imports.
    // JS copies the output before the next call. No references escape this call.
    let (pts, mut src, mut dst) = unsafe {
        (
            &(&*(&raw const TIMES))[..n],
            &mut (&mut *(&raw mut A))[..n],
            &mut (&mut *(&raw mut B))[..n],
        )
    };
    let mut top = 0u64;
    for (i, v) in src.iter_mut().enumerate() {
        *v = i as u32;
        top |= pts[i] as u64;
    }
    let mut shift = 0;
    while top != 0 {
        let bucket = |index: u32| ((pts[index as usize] as u64 >> shift) as usize) & (BUCKETS - 1);
        let mut positions = [0u32; BUCKETS];
        for &index in src.iter() {
            positions[bucket(index)] += 1;
        }
        let mut cursor = 0;
        for p in positions.iter_mut() {
            let n = *p;
            *p = cursor;
            cursor += n;
        }
        for &index in src.iter() {
            let p = &mut positions[bucket(index)];
            dst[*p as usize] = index;
            *p += 1;
        }
        core::mem::swap(&mut src, &mut dst);
        top >>= BITS;
        shift += BITS;
    }
    src.as_ptr()
}
