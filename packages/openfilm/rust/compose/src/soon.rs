//! Something made ready on a thread of its own before it is asked for.
use crate::list::Result;
use std::{
    sync::mpsc::{Receiver, sync_channel},
    thread,
};

pub struct Soon<T> {
    coming: Receiver<Result<T>>,
    here: Option<T>,
}

impl<T: Send + 'static> Soon<T> {
    pub fn new(make: impl FnOnce() -> Result<T> + Send + 'static) -> Self {
        let (out, coming) = sync_channel(1);
        thread::spawn(move || drop(out.send(make())));
        Self { coming, here: None }
    }

    pub fn get(&mut self) -> Result<&T> {
        let thing = match self.here.take() {
            Some(thing) => thing,
            None => self.coming.recv().map_err(|_| "a picture could not be read".to_string())??,
        };
        Ok(self.here.insert(thing))
    }
}
