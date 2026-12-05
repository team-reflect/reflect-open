//! Test-only fault injection for the git primitives.
//!
//! Faults are thread-local and one-shot: a test arms a point on the thread
//! that will run the git command, and the first `trip` of that point
//! consumes it. Parallel tests never see each other's faults.

use std::cell::RefCell;
use std::collections::HashMap;

use reflect_types::{AppError, AppResult};

/// Where a git command can be interrupted.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum FaultPoint {
    /// Fast-forward: before the branch ref is moved.
    BeforeFastForwardRefMove,
    /// Fast-forward: before the working tree is written.
    BeforeFastForwardCheckout,
    /// Merge: after the merge result is staged, before the merge commit is written.
    BeforeMergeCommit,
    /// Merge: after the merge commit is written, before the working tree is checked out.
    AfterMergeCommitBeforeCheckout,
    /// Merge: after the working tree is written, before the branch ref moves to the merge commit.
    BeforeMergeRefMove,
    /// Commit: on entry, before the graph lock is taken.
    BeforeCommit,
    /// Repack: after the new pack is written, before the old files are removed.
    BeforeRepackRemove,
}

/// What happens when an armed point is reached.
pub(super) enum Fault {
    /// Return an error from the command, as a failed syscall would.
    Fail,
    /// Unwind, standing in for the process being killed mid-command.
    Panic,
    /// Run a closure once (block on a channel to let another thread race
    /// in). Faults run on the thread that armed them, so no `Send`/`Sync`.
    Hook(Box<dyn FnOnce()>),
}

impl Fault {
    pub(super) fn hook(f: impl FnOnce() + 'static) -> Fault {
        Fault::Hook(Box::new(f))
    }
}

thread_local! {
    static ARMED: RefCell<HashMap<FaultPoint, Fault>> = RefCell::new(HashMap::new());
}

/// Arm `fault` at `point` for the current thread (one-shot).
pub(super) fn arm(point: FaultPoint, fault: Fault) {
    ARMED.with(|armed| {
        armed.borrow_mut().insert(point, fault);
    });
}

/// Applies the fault armed at `point` on the current thread. A no-op unless
/// the current thread armed that point.
pub(super) fn trip(point: FaultPoint) -> AppResult<()> {
    let fault = ARMED.with(|armed| armed.borrow_mut().remove(&point));
    match fault {
        None => Ok(()),
        Some(Fault::Fail) => Err(AppError::io(format!("injected failure at {point:?}"))),
        Some(Fault::Panic) => panic!("injected crash at {point:?}"),
        Some(Fault::Hook(hook)) => {
            hook();
            Ok(())
        }
    }
}
