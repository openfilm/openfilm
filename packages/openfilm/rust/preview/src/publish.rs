//! One ordered PART per progressive batch. Only the publishing thread
//! waits for the target checkpoint. It never owns a surface or a GPU context.
use crate::{Lease, control::Cancel};
use std::{
    io::{self, Write},
    sync::mpsc::{self, Receiver, SyncSender},
    thread,
};
use windows::{
    Win32::Foundation::{E_FAIL, ERROR_CANCELLED},
    core::Result,
};

struct Target<T> {
    marker: T,
    cancel: Cancel,
    id: u32,
    handle: u64,
    pts: i64,
    done: SyncSender<Outcome>,
}
enum Outcome {
    Skipped(windows::core::Error),
    Written(Result<()>),
}
pub struct Publisher<T>(SyncSender<Target<T>>);
pub struct Pending(Receiver<Outcome>);

impl<T: Send + 'static> Publisher<T> {
    pub fn start(
        mut output: impl Write + Send + 'static,
        wait: impl Fn(T) -> Result<()> + Send + 'static,
    ) -> io::Result<Self> {
        let (send, receive) = mpsc::sync_channel::<Target<T>>(1);
        thread::Builder::new()
            .name("target-fence".into())
            .spawn(move || {
                for Target {
                    marker,
                    cancel,
                    id,
                    handle,
                    pts,
                    done,
                } in receive
                {
                    let ready = cancel
                        .check()
                        .and_then(|()| wait(marker))
                        .and_then(|()| cancel.check());
                    let outcome = match ready {
                        Err(error) => Outcome::Skipped(error),
                        Ok(()) => Outcome::Written(
                            writeln!(output, "PART {id} 0 {handle} {pts}")
                                .and_then(|()| output.flush())
                                .map_err(|_| E_FAIL.into()),
                        ),
                    };
                    let _ = done.send(outcome);
                }
            })?;
        Ok(Self(send))
    }

    pub fn submit(&self, marker: T, cancel: &Cancel, lease: &Lease, pts: i64) -> Result<Pending> {
        if lease.batch == 0 || lease.ordinal != 0 || lease.early {
            return Err(E_FAIL.into());
        }
        let (done, ack) = mpsc::sync_channel(1);
        self.0
            .try_send(Target {
                marker,
                cancel: cancel.clone(),
                id: lease.batch,
                handle: lease.handle,
                pts,
                done,
            })
            .map_err(|_| E_FAIL)?;
        Ok(Pending(ack))
    }
}
impl Pending {
    /// Join before writing the terminal response, on success or failure.
    /// If the pipe broke during a write we cannot assume it delivered no
    /// bytes. Retain that handle just like an acknowledged PART.
    pub fn complete(self, lease: &mut Lease, finished: Result<()>) -> Result<()> {
        let published = match self.0.recv() {
            // Only the optional marker failed. No bytes were written, so
            // the terminal OK may publish this same handle once the later
            // fence proves all work completed. On ERR it remains reclaimable.
            Ok(Outcome::Skipped(error)) if error.code() != ERROR_CANCELLED.to_hresult() => Ok(()),
            Ok(Outcome::Skipped(error)) => Err(error),
            result => {
                lease.early = true;
                match result {
                    Ok(Outcome::Written(status)) => status,
                    _ => Err(E_FAIL.into()),
                }
            }
        };
        finished.and(published)
    }
}
