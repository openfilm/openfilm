//! List hardware adapters for isolated Windows preview tests. The adapter
//! LUID is local to this boot. Do not persist it as a device preference.
#[cfg(windows)]
fn main() -> windows::core::Result<()> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_ERROR_NOT_FOUND, IDXGIFactory1,
    };

    let factory: IDXGIFactory1 = unsafe { CreateDXGIFactory1()? };
    for index in 0.. {
        let adapter = match unsafe { factory.EnumAdapters1(index) } {
            Ok(adapter) => adapter,
            Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
            Err(e) => return Err(e),
        };
        let desc = unsafe { adapter.GetDesc1()? };
        if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
            continue;
        }
        let name = String::from_utf16_lossy(&desc.Description);
        let id = desc.AdapterLuid;
        println!(
            "0x{:08x}{:08x}  {}",
            id.HighPart as u32,
            id.LowPart,
            name.trim_end_matches('\0')
        );
    }
    Ok(())
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows DXGI adapters are required.");
}
