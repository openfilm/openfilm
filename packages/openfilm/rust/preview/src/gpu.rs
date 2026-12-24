//! One GPU-only copy from a decoder array slice into a reusable, shareable
//! P010 texture. Steady-state presentation avoids CPU mapping, color
//! conversion and per-frame texture allocation.
use windows::{
    Win32::{
        Foundation::{
            DUPLICATE_CLOSE_SOURCE, DUPLICATE_SAME_ACCESS, DuplicateHandle, E_FAIL, E_INVALIDARG,
            E_POINTER, HANDLE, LUID, S_OK, WAIT_ABANDONED, WAIT_TIMEOUT,
        },
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_UNKNOWN,
            Direct3D11::*,
            Dxgi::{
                Common::{DXGI_FORMAT_P010, DXGI_FORMAT_R16G16B16A16_FLOAT, DXGI_SAMPLE_DESC},
                CreateDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE, DXGI_ERROR_ACCESS_LOST,
                DXGI_ERROR_UNSUPPORTED, DXGI_ERROR_WAIT_TIMEOUT, DXGI_ERROR_WAS_STILL_DRAWING,
                DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE, DXGI_SHARED_RESOURCE_READ,
                DXGI_SHARED_RESOURCE_WRITE, IDXGIAdapter1, IDXGIFactory4, IDXGIFactory6,
                IDXGIKeyedMutex, IDXGIResource1,
            },
        },
        System::Threading::{GetCurrentProcess, OpenProcess, PROCESS_DUP_HANDLE},
    },
    core::{Error, Interface, Owned, PCWSTR, Result},
};

pub(crate) const WIDTH: u32 = 3840;
pub(crate) const HEIGHT: u32 = 2160;

pub struct Gpu {
    pub device: ID3D11Device,
    pub(crate) context: ID3D11DeviceContext,
}

enum Access {
    Planar(IDXGIKeyedMutex),
    Composite(ID3D11UnorderedAccessView),
}

pub struct Surface {
    texture: ID3D11Texture2D,
    access: Access,
    handle: Owned<HANDLE>,
    // Keep the same process object alive, even if its PID is later recycled.
    // Only the handle returned by our own DuplicateHandle may be reclaimed.
    remote: Option<(Owned<HANDLE>, HANDLE)>,
}

fn description() -> D3D11_TEXTURE2D_DESC {
    D3D11_TEXTURE2D_DESC {
        Width: WIDTH,
        Height: HEIGHT,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_P010,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        ..Default::default()
    }
}

// The display adapter can be the integrated GPU on a hybrid system. Use
// Electron's high-performance preference, or its exact LUID when supplied.
// A requested LUID must never silently fall back to a different adapter.
fn adapter() -> Result<IDXGIAdapter1> {
    let factory: IDXGIFactory4 = unsafe { CreateDXGIFactory1()? };
    let adapter: IDXGIAdapter1 = match std::env::var("OPENFILM_PREVIEW_ADAPTER_LUID") {
        Ok(text) => {
            let value = match text.strip_prefix("0x").or_else(|| text.strip_prefix("0X")) {
                Some(hex) => u64::from_str_radix(hex, 16),
                None => text.parse::<u64>(),
            }
            .map_err(|_| Error::new(E_INVALIDARG, "Invalid adapter LUID"))?;
            let luid = LUID {
                LowPart: value as u32,
                HighPart: (value >> 32) as i32,
            };
            unsafe { factory.EnumAdapterByLuid(luid)? }
        }
        Err(std::env::VarError::NotPresent) => match factory.cast::<IDXGIFactory6>() {
            Ok(factory) => unsafe {
                factory.EnumAdapterByGpuPreference(0, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE)?
            },
            Err(_) => unsafe { factory.EnumAdapters1(0)? },
        },
        Err(_) => return Err(Error::from(E_INVALIDARG)),
    };
    if unsafe { adapter.GetDesc1()? }.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
        return Err(Error::from(DXGI_ERROR_UNSUPPORTED));
    }
    Ok(adapter)
}

pub(crate) fn local_headroom(device: &ID3D11Device) -> Option<u64> {
    use windows::Win32::Graphics::Dxgi::{
        DXGI_MEMORY_SEGMENT_GROUP_LOCAL, DXGI_QUERY_VIDEO_MEMORY_INFO, IDXGIAdapter3, IDXGIDevice,
    };
    unsafe {
        let adapter: IDXGIAdapter3 = device
            .cast::<IDXGIDevice>()
            .ok()?
            .GetAdapter()
            .ok()?
            .cast()
            .ok()?;
        let mut info = DXGI_QUERY_VIDEO_MEMORY_INFO::default();
        adapter
            .QueryVideoMemoryInfo(0, DXGI_MEMORY_SEGMENT_GROUP_LOCAL, &mut info)
            .ok()?;
        Some(info.Budget.saturating_sub(info.CurrentUsage))
    }
}

impl Gpu {
    pub(crate) fn local_headroom(&self) -> Option<u64> {
        local_headroom(&self.device)
    }

    pub fn new() -> Result<Self> {
        let (mut device, mut context) = (None, None);
        unsafe {
            D3D11CreateDevice(
                &adapter()?,
                D3D_DRIVER_TYPE_UNKNOWN,
                Default::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
            let device = device.ok_or_else(|| Error::from(E_POINTER))?;
            let context = context.ok_or_else(|| Error::from(E_POINTER))?;
            // Media Foundation can access the same immediate context from
            // its decoder worker even when our own command loop is serial.
            let threading: ID3D11Multithread = context.cast()?;
            let _ = threading.SetMultithreadProtected(true);
            if !threading.GetMultithreadProtected().as_bool() {
                return Err(Error::new(
                    E_FAIL,
                    "D3D11 multithread protection unavailable",
                ));
            }
            Ok(Self { device, context })
        }
    }

    pub(crate) fn texture(&self, desc: &D3D11_TEXTURE2D_DESC) -> Result<ID3D11Texture2D> {
        let mut texture = None;
        unsafe {
            self.device
                .CreateTexture2D(desc, None, Some(&mut texture))?
        };
        texture.ok_or_else(|| Error::from(E_POINTER))
    }

    pub fn copy(
        &self,
        source: &ID3D11Texture2D,
        subresource: u32,
        slot: &mut Option<Surface>,
    ) -> Result<()> {
        self.copy_batch([(source, subresource, slot)])
    }

    // Acquire all destination keys before issuing the first GPU command.
    // A busy texture or invalid decoder slice leaves the whole batch unwritten.
    pub fn copy_batch<'src, 'dst>(
        &self,
        copies: impl IntoIterator<Item = (&'src ID3D11Texture2D, u32, &'dst mut Option<Surface>)>,
    ) -> Result<()> {
        let locked = copies
            .into_iter()
            .map(|(source, slice, slot)| {
                let (texture, key) = self.lock_destination(source, slice, slot)?;
                Ok((source, slice, texture, key))
            })
            .collect::<Result<Vec<_>>>()?;
        if locked.is_empty() {
            return Err(E_INVALIDARG.into());
        }
        // Decoders may pad 2160 rows to 2176. Bound both planes to the
        // visible rectangle, keeping the original ten-bit values unchanged.
        let rect = D3D11_BOX {
            right: WIDTH,
            bottom: HEIGHT,
            back: 1,
            ..Default::default()
        };
        unsafe {
            for &(source, slice, texture, _) in &locked {
                self.context
                    .CopySubresourceRegion(texture, 0, 0, 0, 0, source, slice, Some(&rect));
            }
            // One submission for all cameras and references. The keyed
            // mutex still orders each individual import in the consumer.
            self.context.Flush();
        }
        for (_, _, _, mut key) in locked {
            key.release()?;
        }
        unsafe { self.device.GetDeviceRemovedReason() }
    }

    fn lock_destination<'dst>(
        &self,
        source: &ID3D11Texture2D,
        subresource: u32,
        slot: &'dst mut Option<Surface>,
    ) -> Result<(&'dst ID3D11Texture2D, WriteKey<'dst>)> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        unsafe { source.GetDesc(&mut desc) };
        // CopySubresourceRegion has no HRESULT. Reject wrong input before
        // the driver can silently skip the copy and expose an old picture.
        if desc.Format != DXGI_FORMAT_P010
            || desc.Width < WIDTH
            || desc.Height < HEIGHT
            || desc.SampleDesc.Count != 1
            || desc.MipLevels != 1
            || subresource >= desc.ArraySize
            || unsafe { source.GetDevice()? } != self.device
        {
            return Err(Error::new(
                E_INVALIDARG,
                "Expected a local 4K P010 decoder slice",
            ));
        }
        let dst = Surface::available(self, slot, false)?;
        let Access::Planar(mutex) = &dst.access else {
            return Err(E_INVALIDARG.into());
        };
        if source == &dst.texture {
            return Err(Error::from(E_INVALIDARG));
        }
        acquire(mutex)?;
        Ok((&dst.texture, WriteKey(Some(mutex))))
    }
}

// On failed acquisition of a later key, or a failed ReleaseSync, drop
// returns every remaining key. Never release the same acquisition twice.
struct WriteKey<'a>(Option<&'a IDXGIKeyedMutex>);

impl WriteKey<'_> {
    fn release(&mut self) -> Result<()> {
        if let Some(key) = self.0.take() {
            unsafe { key.ReleaseSync(0)? };
        }
        Ok(())
    }
}
impl Drop for WriteKey<'_> {
    fn drop(&mut self) {
        let _ = self.release();
    }
}

fn acquire(mutex: &IDXGIKeyedMutex) -> Result<()> {
    // AcquireSync returns positive WAIT_* codes. The generated Result<()>
    // binding treats all positive HRESULTs as success, including timeout.
    let hr = unsafe { (mutex.vtable().AcquireSync)(mutex.as_raw(), 0, 16) };
    match hr {
        S_OK => Ok(()),
        h if h.0 == WAIT_TIMEOUT.0 as i32 => Err(Error::from(DXGI_ERROR_WAIT_TIMEOUT)),
        h if h.0 == WAIT_ABANDONED.0 as i32 => Err(Error::from(DXGI_ERROR_ACCESS_LOST)),
        h if h.is_err() => Err(Error::from(h)),
        _ => Err(Error::from(E_FAIL)),
    }
}

impl Surface {
    // Preallocate empty slots while all their decoders are working.
    // Neither acquire the keyed mutex nor duplicate the shared handle
    // here. Both require a validated, complete set of decoder outputs.
    pub(crate) fn reserve(gpu: &Gpu, slot: &mut Option<Self>, rgb: bool) -> Result<()> {
        if slot.is_none() {
            *slot = Some(Self::new(gpu, rgb)?);
        }
        Ok(())
    }

    fn available<'a>(gpu: &Gpu, slot: &'a mut Option<Self>, rgb: bool) -> Result<&'a Self> {
        if let Some(s) = slot {
            if s.remote.is_some() {
                return Err(DXGI_ERROR_WAS_STILL_DRAWING.into());
            }
            if unsafe { s.texture.GetDevice()? } != gpu.device {
                return Err(E_INVALIDARG.into());
            }
        }
        if slot
            .as_ref()
            .is_none_or(|s| matches!(s.access, Access::Composite(_)) != rgb)
        {
            *slot = Some(Self::new(gpu, rgb)?);
        }
        slot.as_ref().ok_or(E_FAIL.into())
    }

    pub(crate) fn composite_target<'a>(
        gpu: &Gpu,
        slot: &'a mut Option<Self>,
    ) -> Result<&'a ID3D11UnorderedAccessView> {
        match &Self::available(gpu, slot, true)?.access {
            Access::Composite(view) => Ok(view),
            Access::Planar(_) => Err(E_INVALIDARG.into()),
        }
    }

    fn new(gpu: &Gpu, rgb: bool) -> Result<Self> {
        // Electron imports RGB with a plain shared NT handle. Wait for
        // the compute fence before publishing it (see composite.rs).
        let mut desc = description();
        desc.BindFlags = D3D11_BIND_SHADER_RESOURCE.0 as u32;
        if rgb {
            desc.Format = DXGI_FORMAT_R16G16B16A16_FLOAT;
            desc.BindFlags |= D3D11_BIND_UNORDERED_ACCESS.0 as u32;
            desc.MiscFlags =
                (D3D11_RESOURCE_MISC_SHARED_NTHANDLE | D3D11_RESOURCE_MISC_SHARED).0 as u32;
        } else {
            desc.MiscFlags = (D3D11_RESOURCE_MISC_SHARED_NTHANDLE
                | D3D11_RESOURCE_MISC_SHARED_KEYEDMUTEX)
                .0 as u32;
        }
        let texture = gpu.texture(&desc)?;
        let access = if rgb {
            let mut uav = None;
            unsafe {
                gpu.device
                    .CreateUnorderedAccessView(&texture, None, Some(&mut uav))?;
            }
            Access::Composite(uav.ok_or(E_POINTER)?)
        } else {
            Access::Planar(texture.cast()?)
        };

        let resource: IDXGIResource1 = texture.cast()?;
        // CreateSharedHandle may be called only once per texture.
        let handle = unsafe {
            Owned::new(resource.CreateSharedHandle(
                None,
                (DXGI_SHARED_RESOURCE_READ | DXGI_SHARED_RESOURCE_WRITE).0,
                PCWSTR::null(),
            )?)
        };
        Ok(Self {
            texture,
            access,
            handle,
            remote: None,
        })
    }

    pub fn share(&mut self, pid: u32) -> Result<u64> {
        if self.remote.is_some() {
            return Err(Error::from(DXGI_ERROR_WAS_STILL_DRAWING));
        }
        let mut remote = HANDLE::default();
        unsafe {
            let process = Owned::new(OpenProcess(PROCESS_DUP_HANDLE, false, pid)?);
            DuplicateHandle(
                GetCurrentProcess(),
                *self.handle,
                *process,
                &mut remote,
                0,
                false,
                DUPLICATE_SAME_ACCESS,
            )?;
            self.remote = Some((process, remote));
        }
        Ok(remote.0 as usize as u64)
    }

    // Electron duplicates the incoming handle. Wait for allReferencesReleased
    // before letting this texture be overwritten. Never accept a handle from IPC.
    pub fn release(&mut self) -> Result<()> {
        if let Some((process, remote)) = self.remote.take() {
            let mut local = HANDLE::default();
            unsafe {
                // DUPLICATE_CLOSE_SOURCE consumes the remote handle even
                // when the duplication fails. Never retry a recycled value.
                DuplicateHandle(
                    *process,
                    remote,
                    GetCurrentProcess(),
                    &mut local,
                    0,
                    false,
                    DUPLICATE_SAME_ACCESS | DUPLICATE_CLOSE_SOURCE,
                )?;
                drop(Owned::new(local));
            }
        }
        Ok(())
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        let _ = self.release();
    }
}

// Test-only P010 readback. This path is deliberately absent in release builds.
#[cfg(test)]
impl Surface {
    pub fn readback(&self, gpu: &Gpu) -> Result<Vec<u8>> {
        if self.remote.is_some() {
            return Err(Error::from(DXGI_ERROR_WAS_STILL_DRAWING));
        }
        read_p010(gpu, &self.texture)
    }
}

#[cfg(test)]
fn read_p010(gpu: &Gpu, texture: &ID3D11Texture2D) -> Result<Vec<u8>> {
    if unsafe { texture.GetDevice()? } != gpu.device {
        return Err(Error::from(E_INVALIDARG));
    }
    let staging = gpu.texture(&D3D11_TEXTURE2D_DESC {
        Usage: D3D11_USAGE_STAGING,
        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
        ..description()
    })?;
    let mutex: IDXGIKeyedMutex = texture.cast()?;
    let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
    let row = WIDTH as usize * 2;
    let rows = HEIGHT as usize * 3 / 2;
    let mut data = Vec::with_capacity(row * rows);
    acquire(&mutex)?;
    unsafe {
        gpu.context.CopyResource(&staging, texture);
        gpu.context.Flush();
        mutex.ReleaseSync(0)?;
        gpu.device.GetDeviceRemovedReason()?;
        gpu.context
            .Map(&staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))?;
        // Each plane uses the same driver row pitch. Omit only padding.
        if !mapped.pData.is_null() && mapped.RowPitch as usize >= row {
            for i in 0..rows {
                let start = mapped.pData.cast::<u8>().add(i * mapped.RowPitch as usize);
                data.extend_from_slice(std::slice::from_raw_parts(start, row));
            }
        }
        gpu.context.Unmap(&staging, 0);
    }
    if data.len() != row * rows {
        return Err(Error::from(E_FAIL));
    }
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cross_format_reserve_leaves_room_for_the_entire_incoming_batch() {
        use crate::{Slot, input::LANES};
        for (composed, bytes, cap) in [(false, 24, 2), (true, 64, LANES)] {
            let threshold = (1024 + 6 * bytes) << 20;
            assert_eq!(Slot::spare_limit(composed, 6, None), 0);
            assert_eq!(Slot::spare_limit(composed, 6, Some(threshold - 1)), 0);
            assert_eq!(Slot::spare_limit(composed, 6, Some(threshold)), cap);
        }
    }

    #[test]
    #[ignore = "requires Windows hardware with shared FP16 and P010 surfaces"]
    fn alternating_formats_reuse_bounded_spares_and_shed_them_under_pressure() -> Result<()> {
        use crate::{
            Slot,
            input::{LANES, SLOTS},
        };
        let gpu = Gpu::new()?;
        let mut pool: [Slot; SLOTS] = std::array::from_fn(|_| Slot::default());
        let ample = || Some(4 << 30);
        for pass in 0..10 {
            for (composed, n) in [(false, LANES), (true, 2)] {
                let slots = Slot::reserve_free(&mut pool, composed, n, ample);
                assert_eq!(slots.len(), n);
                for slot in slots {
                    assert_eq!(slot.composed, composed);
                    assert_eq!(slot.surface.is_none(), pass == 0);
                    Surface::reserve(&gpu, &mut slot.surface, composed)?;
                }
            }
        }
        let live = |pool: &[Slot], rgb| {
            pool.iter()
                .filter(|s| s.composed == rgb && s.surface.is_some())
                .count()
        };
        // Even when there are many free holes, discard excess spares.
        for slot in Slot::reserve_free(&mut pool, true, 3, ample) {
            Surface::reserve(&gpu, &mut slot.surface, true)?;
        }
        assert_eq!(live(&pool, true), 3);
        Slot::reserve_free(&mut pool, false, LANES, ample);
        assert_eq!(live(&pool, true), 2);
        let active = Slot::reserve_free(&mut pool, true, 1, ample).remove(0);
        active.share(1, 0, std::process::id())?;
        Slot::reserve_free(&mut pool, false, LANES, || Some(0));
        assert_eq!(live(&pool, true), 1);
        assert_eq!(live(&pool, false), LANES);
        crate::release(&mut pool, 1, Some(0))?;
        Slot::reserve_free(&mut pool, false, LANES, || None);
        assert_eq!(live(&pool, true), 0);
        Ok(())
    }

    #[test]
    #[ignore = "requires Windows hardware with shared FP16 surfaces"]
    fn handoff_reuses_surfaces_above_released_planar_slots() -> Result<()> {
        use crate::Slot;
        let gpu = Gpu::new()?;
        let mut pool: [Slot; 4] = std::array::from_fn(|_| Slot::default());
        pool[0].lease.batch = 1;
        pool[1].lease.batch = 1;
        for slot in Slot::reserve_free(&mut pool, true, 2, || panic!("no opposite surfaces")) {
            Surface::reserve(&gpu, &mut slot.surface, true)?;
        }
        assert!(!pool[0].composed && !pool[1].composed);
        assert!(pool[2].surface.is_some() && pool[3].surface.is_some());
        crate::release(&mut pool, 1, None)?;
        for slot in Slot::reserve_free(&mut pool, true, 2, || panic!("only empty holes")) {
            assert!(slot.surface.is_some());
        }
        pool[2].lease.batch = 2;
        assert_eq!(
            Slot::reserve_free(&mut pool, false, 4, || panic!("all free slots selected")).len(),
            3
        );
        assert!(pool[2].composed && pool[2].surface.is_some());
        assert!(!pool[3].composed && pool[3].surface.is_none());
        Ok(())
    }

    fn array_fixture(gpu: &Gpu) -> Result<(ID3D11Texture2D, Vec<u8>)> {
        let desc = D3D11_TEXTURE2D_DESC {
            Height: HEIGHT + 16,
            ArraySize: 2,
            ..description()
        };
        let row = WIDTH as usize * 2;
        let mut pattern = vec![0u8; row * desc.Height as usize * 3 / 2];
        // Vary all ten significant bits of both planes, including values
        // that conversion through an 8-bit intermediate would erase.
        for (i, v) in pattern.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            v.copy_from_slice(
                &((((i + 17 * (i / WIDTH as usize)) % 1024) as u16) << 6).to_le_bytes(),
            );
        }
        let blank = vec![0u8; pattern.len()];
        let slices = [&blank, &pattern].map(|bytes| D3D11_SUBRESOURCE_DATA {
            pSysMem: bytes.as_ptr().cast(),
            SysMemPitch: row as u32,
            SysMemSlicePitch: bytes.len() as u32,
        });
        let mut source = None;
        unsafe {
            gpu.device
                .CreateTexture2D(&desc, Some(slices.as_ptr()), Some(&mut source))?
        };
        let uv = desc.Height as usize * row;
        let y = HEIGHT as usize * row;
        pattern.copy_within(uv..uv + y / 2, y);
        pattern.truncate(y + y / 2);
        Ok((source.unwrap(), pattern))
    }

    #[test]
    #[ignore = "requires Windows hardware with 4K P010 and shared NT handles"]
    fn p010_array_slice_round_trip() -> Result<()> {
        let gpu = Gpu::new()?;
        let consumer = Gpu::new()?;
        let (source, pattern) = array_fixture(&gpu)?;
        let mut slot = None;
        assert!(gpu.copy(&source, 2, &mut slot).is_err());
        assert!(consumer.copy(&source, 1, &mut slot).is_err());
        gpu.copy(&source, 1, &mut slot)?;
        let dst = slot.as_mut().unwrap();
        let pid = std::process::id();
        let handle = HANDLE(dst.share(pid)? as usize as _);
        assert!(dst.share(pid).is_err());
        assert!(gpu.copy(&source, 0, &mut slot).is_err());
        let device: ID3D11Device1 = consumer.device.cast()?;
        let opened: ID3D11Texture2D = unsafe { device.OpenSharedResource1(handle)? };
        let received = read_p010(&consumer, &opened)?;
        assert!(received == pattern, "P010 luma or chroma mismatch");
        let dst = slot.as_mut().unwrap();
        dst.release()?;
        dst.release()?;
        // A consumer retaining the lock must never lead to an overwrite.
        let mutex: IDXGIKeyedMutex = opened.cast()?;
        acquire(&mutex)?;
        let blocked = gpu.copy(&source, 0, &mut slot).unwrap_err();
        unsafe { mutex.ReleaseSync(0)? };
        assert_eq!(blocked.code(), DXGI_ERROR_WAIT_TIMEOUT);
        gpu.copy(&source, 0, &mut slot)?;
        let second = slot.as_ref().unwrap().readback(&gpu)?;
        assert!(second.iter().all(|byte| *byte == 0));
        Ok(())
    }

    #[test]
    #[ignore = "requires Windows hardware with 4K P010 and shared NT handles"]
    fn p010_batch_releases_keys_before_retry() -> Result<()> {
        let gpu = Gpu::new()?;
        let consumer = Gpu::new()?;
        let (source, pattern) = array_fixture(&gpu)?;
        let (mut a, mut b) = (None, None);
        Surface::reserve(&gpu, &mut a, false)?;
        let original = a.as_ref().unwrap().texture.clone();
        gpu.copy_batch([(&source, 1, &mut a), (&source, 0, &mut b)])?;
        assert_eq!(a.as_ref().unwrap().texture, original);
        let handle = HANDLE(b.as_mut().unwrap().share(std::process::id())? as usize as _);
        let device: ID3D11Device1 = consumer.device.cast()?;
        let opened: ID3D11Texture2D = unsafe { device.OpenSharedResource1(handle)? };
        assert!(read_p010(&consumer, &opened)?.iter().all(|v| *v == 0));

        // Neither a still leased second slot nor a busy second key may
        // overwrite the first slot. Readback also reacquires its key.
        let leased = gpu
            .copy_batch([(&source, 0, &mut a), (&source, 1, &mut b)])
            .unwrap_err();
        assert_eq!(leased.code(), DXGI_ERROR_WAS_STILL_DRAWING);
        b.as_mut().unwrap().release()?;
        let mutex: IDXGIKeyedMutex = opened.cast()?;
        acquire(&mutex)?;
        let blocked = gpu.copy_batch([(&source, 0, &mut a), (&source, 1, &mut b)]);
        unsafe { mutex.ReleaseSync(0)? };
        assert_eq!(blocked.unwrap_err().code(), DXGI_ERROR_WAIT_TIMEOUT);
        assert!(a.as_ref().unwrap().readback(&gpu)? == pattern);

        gpu.copy_batch([(&source, 0, &mut a), (&source, 1, &mut b)])?;
        assert!(a.as_ref().unwrap().readback(&gpu)?.iter().all(|v| *v == 0));
        assert!(read_p010(&consumer, &opened)? == pattern);
        Ok(())
    }
}
