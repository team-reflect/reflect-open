use std::ffi::{CStr, CString, c_char, c_int};
use std::ptr;

use git2::{Error, ObjectFormat, Repository};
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
    let path = repo.path().join("index");
    let path = CString::new(path.as_os_str().as_encoded_bytes()).map_err(Error::from)?;
    let options = raw::git_index_options {
        version: raw::GIT_INDEX_OPTIONS_VERSION,
        oid_type: match repo.object_format() {
            ObjectFormat::Sha256 => raw::GIT_OID_SHA256,
            _ => raw::GIT_OID_SHA1,
        },
    };
    let mut index = ptr::null_mut();
    // SAFETY: `path` and the signatures are NUL-terminated, and `index` is
    // valid from a successful open to the free.
    let code = unsafe {
        let mut code = raw::git_index_open_ext(&mut index, path.as_ptr(), &options);
        if code == 0 {
            let mut removed = false;
            for signature in CACHE_EXTENSIONS {
                removed |= git_index_extension_remove(index, signature.as_ptr()) == 0;
            }
            if removed {
                code = raw::git_index_write(index);
            }
            raw::git_index_free(index);
        }
        code
    };
    if code < 0 {
        return Err(Error::last_error(code).into());
    }
    Ok(())
}
