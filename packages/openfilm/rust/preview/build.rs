//! Compile the fixed compositor once with the Windows shader compiler.
//! No GPU device, SDK command-line compiler or project input is involved.
#[cfg(windows)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    use std::{env, fs, path::PathBuf};
    use windows::{
        Win32::Graphics::Direct3D::{Fxc::*, ID3DBlob},
        core::{PCSTR, s},
    };

    fn bytes(blob: &ID3DBlob) -> &[u8] {
        // The compiler's blob owns this buffer for the lifetime of the borrow.
        unsafe {
            std::slice::from_raw_parts(blob.GetBufferPointer().cast::<u8>(), blob.GetBufferSize())
        }
    }

    const SOURCE: &str = "src/composite.hlsl";
    println!("cargo::rerun-if-changed={SOURCE}");
    let source = fs::read(SOURCE)?;
    let (mut code, mut diagnostics) = (None, None);
    let status = unsafe {
        D3DCompile(
            source.as_ptr().cast(),
            source.len(),
            PCSTR::null(),
            None,
            None,
            s!("main"),
            s!("cs_5_0"),
            D3DCOMPILE_ENABLE_STRICTNESS | D3DCOMPILE_OPTIMIZATION_LEVEL3,
            0,
            &mut code,
            Some(&mut diagnostics),
        )
    };
    if let Err(error) = status {
        if let Some(log) = diagnostics {
            let text = String::from_utf8_lossy(bytes(&log));
            eprintln!("{SOURCE}: {}", text.trim_end_matches('\0'));
        }
        return Err(error.into());
    }
    let code = code.ok_or("D3DCompile returned no compositor bytecode")?;
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo must set OUT_DIR"));
    fs::write(out.join("composite.cso"), bytes(&code))?;
    Ok(())
}

#[cfg(not(windows))]
fn main() {
    panic!("Building openfilm-preview requires a Windows host with d3dcompiler_47.dll");
}
