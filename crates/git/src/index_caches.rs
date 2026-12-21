use std::ffi::{CStr, CString, c_char, c_int};
use std::ptr;

use git2::{Error, Repository};
use libgit2_sys as raw;
use reflect_types::AppResult;

/// The index extensions in which the Git CLI caches positions and paths of
/// entries. libgit2 writes them back unchanged after it adds or removes
/// entries, and `git status` aborts on an outdated `FSMN`.
const CACHE_EXTENSIONS: [&CStr; 4] = [c"FSMN", c"UNTR", c"EOIE", c"IEOT"];

// In `git2/index.h`. `libgit2-sys` does not declare it.
unsafe extern "C" {
    fn git_index_extension_remove(index: *mut raw::git_index, signature: *const c_char) -> c_int;
}

/// Removes the caches of the Git CLI from the index file. The CLI builds them
/// again.
// TODO: remove this file when libgit2 stops writing outdated extensions back.
// It is a regression of libgit2 2.0: https://github.com/libgit2/libgit2/pull/7176
pub(super) fn remove_index_caches(repo: &Repository) -> AppResult<()> {
    let path = CString::new(repo.path().as_os_str().as_encoded_bytes()).map_err(Error::from)?;
    let mut repo = ptr::null_mut();
    let mut index = ptr::null_mut();
    // SAFETY: `path` and the signatures are NUL-terminated. `repo` and `index`
    // are valid after a successful open, and freeing null does nothing.
    let code = unsafe {
        let mut code = raw::git_repository_open(&mut repo, path.as_ptr());
        if code == 0 {
            code = raw::git_repository_index(&mut index, repo);
        }
        if code == 0
            && CACHE_EXTENSIONS
                .map(|signature| git_index_extension_remove(index, signature.as_ptr()))
                .contains(&0)
        {
            code = raw::git_index_write(index);
        }
        raw::git_index_free(index);
        raw::git_repository_free(repo);
        code
    };
    if code < 0 {
        return Err(Error::last_error(code).into());
    }
    Ok(())
}
