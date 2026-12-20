//! Mono signed 16-bit LE, 8 kHz, 40 peaks/s. One synchronous call consumes
//! whole 200-sample windows. No allocator, retained stream state or imports.
#![no_std]

use core::arch::wasm32::*;

const WINDOW: usize = 200;
const WINDOWS: usize = 160;
static mut PCM: [i16; WINDOW * WINDOWS] = [0; WINDOW * WINDOWS];
static mut PEAKS: [u16; WINDOWS] = [0; WINDOWS];

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    unreachable()
}

#[unsafe(no_mangle)]
pub fn input_ptr() -> *mut i16 {
    (&raw mut PCM).cast()
}

#[unsafe(no_mangle)]
pub fn output_ptr() -> *const u16 {
    (&raw const PEAKS).cast()
}

#[unsafe(no_mangle)]
pub fn peaks(windows: usize) {
    for i in 0..windows.min(WINDOWS) {
        let mut peak = u16x8_splat(0);
        // SAFETY: each complete window is inside PCM. Loads use unaligned
        // v128, and callers cannot change the buffers during this call.
        unsafe {
            let src = input_ptr().add(i * WINDOW);
            for j in (0..WINDOW).step_by(8) {
                let values = v128_load(src.add(j).cast());
                // abs(-32768) is 0x8000, so the max must compare unsigned.
                peak = u16x8_max(peak, i16x8_abs(values));
            }
            let mut lanes = [0u16; 8];
            v128_store(lanes.as_mut_ptr().cast(), peak);
            PEAKS[i] = lanes.into_iter().max().unwrap_or(0);
        }
    }
}
