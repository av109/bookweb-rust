use super::*;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

#[derive(Default)]
pub struct Monitor {
    dirty: Arc<AtomicBool>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}
impl Monitor {
    pub fn pending(&self) -> bool {
        self.dirty.swap(false, Ordering::AcqRel)
    }
    pub fn arm(&self, db: &Connection) -> Result<()> {
        let flag = self.dirty.clone();
        let mut watcher =
            notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                let changed = match event {
                    Err(_) => true,
                    Ok(e) => {
                        e.need_rescan()
                            || match e.kind {
                                EventKind::Access(_) => false,
                                EventKind::Modify(notify::event::ModifyKind::Name(_)) => true,
                                EventKind::Modify(_) => e.paths.iter().any(|p| eligible(p)),
                                _ => true,
                            }
                    }
                };
                if changed {
                    flag.store(true, Ordering::Release)
                }
            })
            .map_err(err)?;
        let mut roots = db.prepare("SELECT path FROM roots").map_err(err)?;
        for root in roots
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(err)?
            .flatten()
        {
            let path = Path::new(&root);
            // Individual books are checked on the periodic scan. Never watch their parent.
            if safe(path) && path.is_dir() {
                let _ = watcher.watch(path, RecursiveMode::Recursive);
            }
        }
        *self.watcher.lock().map_err(err)? = Some(watcher);
        Ok(())
    }
}
