//! The pipe reader can invalidate a request while the render thread is
//! gathering pictures. The render thread owns the leases and joins the
//! optional PART writer before sending each terminal response on stdout.
use crate::{
    Request,
    input::{self, Command, SLOTS},
};
use std::{
    io::{self, BufRead, BufReader, Read},
    sync::{
        Arc,
        atomic::{AtomicU8, Ordering},
        mpsc::{self, Receiver, SyncSender},
    },
    thread::{self, JoinHandle},
};
use windows::{Win32::Foundation::ERROR_CANCELLED, core::Result};

const ACTIVE: u8 = 0;
const CANCELLED: u8 = 1;
const CLOSED: u8 = 2;

/// A fresh token per request. Completed tokens cannot be cancelled by
/// late commands even while retained by a decoder's continuity state.
#[derive(Clone, Default)]
pub struct Cancel(Arc<AtomicU8>);
impl Cancel {
    pub(super) fn stop(&self) {
        let _ = self
            .0
            .compare_exchange(ACTIVE, CANCELLED, Ordering::AcqRel, Ordering::Acquire);
    }
    #[inline]
    pub fn stopped(&self) -> bool {
        self.0.load(Ordering::Acquire) == CANCELLED
    }
    #[inline]
    pub fn check(&self) -> Result<()> {
        if self.stopped() {
            Err(ERROR_CANCELLED.to_hresult().into())
        } else {
            Ok(())
        }
    }
    /// Linearize cancellation against the one terminal response. Retain
    /// CANCELLED so a worker which completed early also drops continuity.
    pub fn close(&self) -> Result<()> {
        let _ = self
            .0
            .compare_exchange(ACTIVE, CLOSED, Ordering::AcqRel, Ordering::Acquire);
        self.check()
    }
}

enum Notice {
    Render,
    Release(u32, usize),
}

pub enum Action {
    Render(Request),
    Release(u32, usize),
}

pub struct Reader {
    notices: Receiver<Notice>,
    requests: Receiver<Request>,
    worker: JoinHandle<io::Result<()>>,
}
impl Reader {
    pub fn start(input: impl Read + Send + 'static) -> Self {
        // Bound queued compressed data separately. A full pool's worth of
        // ACKs must not prevent reading a cancel for the active batch.
        let (notify, notices) = mpsc::sync_channel(SLOTS + 1);
        let (submit, requests) = mpsc::sync_channel(1);
        let worker = thread::spawn(move || {
            read_commands(
                &mut BufReader::with_capacity(64 * 1024, input),
                notify,
                submit,
            )
        });
        Self {
            notices,
            requests,
            worker,
        }
    }
    pub fn next(&self) -> Option<Action> {
        match self.notices.recv().ok()? {
            Notice::Release(id, i) => Some(Action::Release(id, i)),
            Notice::Render => self.requests.recv().ok().map(Action::Render),
        }
    }
    /// Called after the notice channel closes, never while the reader
    /// could still be blocked waiting on a live parent process.
    pub fn finish(self) -> io::Result<()> {
        self.worker
            .join()
            .map_err(|_| io::Error::other("preview reader panicked"))?
    }
}

fn read_commands(
    r: &mut impl BufRead,
    notify: SyncSender<Notice>,
    submit: SyncSender<Request>,
) -> io::Result<()> {
    let mut pending = Vec::<(u32, Cancel)>::new();
    // Clean EOF ends at a packet boundary. A truncated command is an
    // error, and complete requests already read still get their responses.
    while !r.fill_buf()?.is_empty() {
        let (id, jobs, layers, progressive) = match input::receive(r)? {
            Command::Cancel(id) => {
                if let Some((_, cancel)) = pending.iter().rev().find(|(batch, _)| *batch == id) {
                    cancel.stop();
                }
                continue;
            }
            Command::Release(id, i) => {
                if notify.send(Notice::Release(id, i)).is_err() {
                    break;
                }
                continue;
            }
            Command::Batch(id, jobs) => (id, jobs, None, false),
            Command::Composite(id, jobs, layers, progressive) => {
                (id, jobs, Some(layers), progressive)
            }
        };
        pending.retain(|(_, cancel)| cancel.0.load(Ordering::Acquire) == ACTIVE);
        let cancel = Cancel::default();
        pending.push((id, cancel.clone()));
        // Enqueue the payload before its notice. All releases remain ordered
        // relative to render commands, including ACKs sent during PART.
        if submit
            .send(Request {
                id,
                jobs,
                layers,
                progressive,
                cancel,
            })
            .is_err()
            || notify.send(Notice::Render).is_err()
        {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "protocol_tests.rs"]
mod tests;
