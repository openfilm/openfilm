//! HEVC short-term reference graph. No compressed video or decoded pixels cross
//! this boundary. The host passes one private, synchronous workspace per isolate.
#![cfg_attr(target_arch = "wasm32", no_std)]

const MAX: usize = 4096;
const LIMIT: usize = 65536;
const WIDTH: usize = 128;
// Two header words (count, POC bits), then rows in decode order:
// display permutation, access point, POC, flags, reference count, 16 signed
// POC deltas, display rank, visited generation, cumulative result length.
const ROW: usize = 24;
const KEY: u32 = 1;
const DISCARD: u32 = 2;
const IDR: u32 = 4;
const REFERENCE: u32 = 8;
const RANK: usize = 21;
const MARK: usize = 22;
const END: usize = 23;
const WORDS: usize = 2 + ROW * MAX + 2 * LIMIT;

fn plan(work: &mut [u32]) -> u32 {
    if work.len() < 2 {
        return 0;
    }
    let n = work[0] as usize;
    let bits = work[1];
    if n == 0
        || n > MAX
        || !(4..=16).contains(&bits)
        || work.len() < 2 + ROW * n + 2 * LIMIT.min(n * WIDTH)
    {
        return 0;
    }
    let (rows, out) = work[2..].split_at_mut(ROW * n);
    for row in rows.chunks_exact_mut(ROW) {
        row[RANK] = u32::MAX;
        row[MARK] = 0;
    }

    // POC is relative to the last IDR, not the last CRA. Leading pictures
    // displayed before a CRA still belong to the preceding access point.
    let mut origin = 0;
    let mut start = 0;
    for rank in 0..n {
        let i = rows[rank * ROW] as usize;
        if i >= n {
            return 0;
        }
        let row = &mut rows[i * ROW..(i + 1) * ROW];
        let flags = row[3];
        if row[RANK] != u32::MAX || i < start || flags > 15 || row[4] > 16 {
            return 0;
        }
        if flags & KEY != 0 {
            if flags & (DISCARD | REFERENCE) != REFERENCE || row[4] != 0 {
                return 0;
            }
            start = i;
        } else if rank == 0 || flags & IDR != 0 {
            return 0;
        }
        if flags & IDR != 0 {
            origin = rank;
        }
        if row[1] as usize != start || row[2] != ((rank - origin) as u32 & ((1 << bits) - 1)) {
            return 0;
        }
        row[RANK] = rank as u32;
    }

    // Each parent already owns a complete dependency closure. A generation
    // number deduplicates overlapping subtrees without per-picture allocation.
    let mut total = 0;
    let mut set = [0u32; WIDTH];
    for i in 0..n {
        let at = ROW * i;
        let start = rows[at + 1] as usize;
        let generation = (i + 1) as u32;
        let mut size = 1;
        set[0] = start as u32;
        rows[start * ROW + MARK] = generation;
        for k in 0..rows[at + 4] as usize {
            let delta = rows[at + 5 + k] as i32;
            let rank = rows[at + RANK] as i64 + delta as i64;
            if rank < 0 || rank >= n as i64 {
                return 0;
            }
            let j = rows[rank as usize * ROW] as usize;
            if j < start || j >= i || rows[j * ROW + 3] & (DISCARD | REFERENCE) != REFERENCE {
                return 0;
            }
            let lo = if j == 0 {
                0
            } else {
                rows[(j - 1) * ROW + END] as usize
            };
            let hi = rows[j * ROW + END] as usize;
            for &v in &out[2 * lo..lo + hi] {
                if (v as usize) < start {
                    return 0;
                }
                let mark = &mut rows[v as usize * ROW + MARK];
                if *mark == generation {
                    continue;
                }
                if size >= WIDTH - 1 {
                    return 0;
                }
                *mark = generation;
                set[size] = v;
                size += 1;
            }
        }
        if start != i {
            set[size] = i as u32;
            size += 1;
        }
        if total + size > LIMIT {
            return 0;
        }
        // Result rows interleave seek IDs in decode order and the other
        // pictures in display order. Omit the target, even for a leading B.
        let from = 2 * total;
        let seek = &mut set[..size];
        seek.sort_unstable();
        out[from..from + size].copy_from_slice(seek);
        let other = &mut seek[..size - 1];
        other.sort_unstable_by_key(|&j| rows[j as usize * ROW + RANK]);
        out[from + size..from + 2 * size - 1].copy_from_slice(other);
        total += size;
        rows[at + END] = total as u32;
    }
    total as u32
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;

    static mut WORK: [u32; WORDS] = [0; WORDS];
    #[panic_handler]
    fn panic(_: &core::panic::PanicInfo) -> ! {
        core::arch::wasm32::unreachable()
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn input_ptr() -> *mut u32 {
        (&raw mut WORK).cast()
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn hevc_index_v1() -> u32 {
        // SAFETY: one non-threaded instance, no imports, and no re-entry.
        plan(unsafe { &mut *(&raw mut WORK) })
    }
}

// Node-API v1, resolved from the running Node executable, without node.lib
// or a per-version V8 ABI. Do not load another DLL from the search path.
#[cfg(all(target_os = "windows", target_arch = "x86_64"))]
mod node {
    use super::*;
    use std::{ffi::c_void, ptr::null_mut};
    type Ptr = *mut c_void;
    type Callback = unsafe extern "C" fn(Ptr, Ptr) -> Ptr;
    type Create = unsafe extern "C" fn(Ptr, *const u8, usize, Callback, Ptr, *mut Ptr) -> i32;
    type Arguments =
        unsafe extern "C" fn(Ptr, Ptr, *mut usize, *mut Ptr, *mut Ptr, *mut Ptr) -> i32;
    type IsBuffer = unsafe extern "C" fn(Ptr, Ptr, *mut bool) -> i32;
    type BufferInfo = unsafe extern "C" fn(Ptr, Ptr, *mut Ptr, *mut usize) -> i32;
    type Number = unsafe extern "C" fn(Ptr, u32, *mut Ptr) -> i32;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetModuleHandleW(module: *const u16) -> Ptr;
        fn GetProcAddress(module: Ptr, name: *const u8) -> Ptr;
    }
    macro_rules! symbol {
        ($name:literal, $ty:ty, $fallback:expr) => {{
            // SAFETY: all signatures below follow the x64 Node-API v1 ABI.
            let p = unsafe {
                GetProcAddress(
                    GetModuleHandleW(std::ptr::null()),
                    concat!($name, "\0").as_ptr(),
                )
            };
            if p.is_null() {
                return $fallback;
            }
            unsafe { std::mem::transmute::<Ptr, $ty>(p) }
        }};
    }
    unsafe extern "C" fn execute(env: Ptr, info: Ptr) -> Ptr {
        let args = symbol!("napi_get_cb_info", Arguments, null_mut());
        let is_buffer = symbol!("napi_is_arraybuffer", IsBuffer, null_mut());
        let buffer_info = symbol!("napi_get_arraybuffer_info", BufferInfo, null_mut());
        let number = symbol!("napi_create_uint32", Number, null_mut());
        let (mut argc, mut arg, mut data, mut len, mut buffer) =
            (1, null_mut(), null_mut(), 0, false);
        // SAFETY: callback arguments are kept alive by Node. Accept only a
        // fixed-size ordinary ArrayBuffer, never a SharedArrayBuffer. No JS
        // is called while Rust borrows it, and no pointers are retained.
        let result = unsafe {
            if args(env, info, &mut argc, &mut arg, null_mut(), null_mut()) != 0
                || argc != 1
                || is_buffer(env, arg, &mut buffer) != 0
                || !buffer
                || buffer_info(env, arg, &mut data, &mut len) != 0
                || data.is_null()
                || !data.cast::<u32>().is_aligned()
                || len != WORDS * 4
            {
                0
            } else {
                plan(std::slice::from_raw_parts_mut(data.cast::<u32>(), WORDS))
            }
        };
        let mut value = null_mut();
        if unsafe { number(env, result, &mut value) } == 0 {
            value
        } else {
            null_mut()
        }
    }
    #[unsafe(no_mangle)]
    pub unsafe extern "C" fn napi_register_module_v1(env: Ptr, exports: Ptr) -> Ptr {
        let create = symbol!("napi_create_function", Create, exports);
        let mut function = null_mut();
        let name = b"hevc_index_v1";
        if unsafe {
            create(
                env,
                name.as_ptr(),
                name.len(),
                execute,
                null_mut(),
                &mut function,
            )
        } == 0
        {
            function
        } else {
            exports
        }
    }
}
