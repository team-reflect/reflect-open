//! The JNI bindings of the Android shell's `app.reflect.android.NativeCore`.

use std::ffi::{CStr, CString, c_char, c_void};
use std::ptr;
use std::sync::atomic::{AtomicPtr, Ordering};

use jni::errors::{Error, ThrowRuntimeExAndDefault};
use jni::objects::{Global, JByteArray, JClass, JObject, JObjectArray, JString, JValue};
use jni::strings::JNIString;
use jni::{Env, EnvUnowned, JavaVM, jni_sig, jni_str};

use crate::{ReflectCore, reflect_core_asset_resolve, reflect_core_dispatch, reflect_core_new};

type JavaRef = Global<JObject<'static>>;

static CORE: AtomicPtr<ReflectCore> = AtomicPtr::new(ptr::null_mut());

fn optional_c_string(env: &mut Env, string: &JString) -> Result<Option<CString>, Error> {
    if string.is_null() {
        return Ok(None);
    }
    Ok(Some(c_string(env, string)?))
}

fn c_string(env: &mut Env, string: &JString) -> Result<CString, Error> {
    CString::new(string.try_to_string(env)?).map_err(|error| Error::ParseFailed(error.to_string()))
}

/// Calls `callback` with the thread attached to the JVM. A Java exception or
/// a JNI error goes to the log, since a callback has no caller to return it to.
fn with_env(label: &str, callback: impl FnOnce(&mut Env) -> Result<(), Error>) {
    let result = JavaVM::singleton().and_then(|vm| vm.attach_current_thread(callback));
    if let Err(error) = result {
        log::error!("the Android shell failed in {label}: {error}");
    }
}

unsafe extern "C" fn on_reply(
    ctx: *mut c_void,
    status: i32,
    json: *const u8,
    json_len: usize,
    bytes: *const u8,
    bytes_len: usize,
) {
    // SAFETY: `ctx` is the boxed `Reply` of one dispatch, and the C ABI calls
    // `reply` exactly once. A reply carries JSON or bytes, each valid for the call.
    let (reply, payload) = unsafe {
        (
            Box::from_raw(ctx.cast::<JavaRef>()),
            if json.is_null() {
                crate::bytes(bytes, bytes_len)
            } else {
                crate::bytes(json, json_len)
            },
        )
    };
    with_env("onReply", |env| {
        let payload = env.byte_array_from_slice(payload)?;
        env.call_method(
            reply.as_ref(),
            jni_str!("onReply"),
            jni_sig!("(I[B)V"),
            &[JValue::Int(status), JValue::Object(&payload)],
        )?;
        Ok(())
    });
}

unsafe extern "C" fn on_event(
    ctx: *mut c_void,
    name: *const c_char,
    json: *const u8,
    json_len: usize,
) {
    // SAFETY: `ctx` is the leaked `NativeCore` reference from `create`. `name`
    // is a C string and `json` has `json_len` bytes for the call.
    let (callbacks, name, json) = unsafe {
        (
            &*ctx.cast::<JavaRef>(),
            CStr::from_ptr(name).to_string_lossy(),
            String::from_utf8_lossy(std::slice::from_raw_parts(json, json_len)),
        )
    };
    with_env("emit", |env| {
        let name = env.new_string(name.as_ref())?;
        let json = env.new_string(json.as_ref())?;
        env.call_method(
            callbacks.as_ref(),
            jni_str!("emit"),
            jni_sig!("(Ljava/lang/String;Ljava/lang/String;)V"),
            &[JValue::Object(&name), JValue::Object(&json)],
        )?;
        Ok(())
    });
}

/// Starts the core once per process. Throws a `RuntimeException` with the
/// error JSON when the core does not start.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_NativeCore_create<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    context: JObject<'caller>,
    config: JString<'caller>,
    callbacks: JObject<'caller>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            let app_context: &JavaRef = Box::leak(Box::new(env.new_global_ref(&context)?));
            let vm = env.get_java_vm()?;
            // SAFETY: the VM and the leaked global reference live as long as
            // the process, and the shell starts the core once per process.
            unsafe {
                ndk_context::initialize_android_context(
                    vm.get_raw().cast(),
                    app_context.as_raw().cast(),
                );
            }
            rustls_platform_verifier::android::init_with_env(env, context)?;

            let config = c_string(env, &config)?;
            let callbacks = Box::into_raw(Box::new(env.new_global_ref(&callbacks)?));
            let mut error: *mut c_char = ptr::null_mut();
            // SAFETY: `config` is a C string, `error` is writable, and
            // `callbacks` stays alive for the life of the process.
            let core = unsafe {
                reflect_core_new(
                    config.as_ptr(),
                    Some(on_event),
                    None,
                    None,
                    callbacks.cast(),
                    &mut error,
                )
            };
            if !core.is_null() {
                CORE.store(core, Ordering::Release);
                return Ok(());
            }
            // SAFETY: on failure `reflect_core_new` stores an error C string
            // in `error`.
            let message = unsafe { CStr::from_ptr(error) }
                .to_string_lossy()
                .into_owned();
            env.throw_new(
                jni_str!("java/lang/RuntimeException"),
                JNIString::from(message),
            )
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}

/// Adds DER CA certificates to the trust store of libgit2's OpenSSL, which
/// has none on Android.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_NativeCore_addCertificates<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    certificates: JObjectArray<'caller, JByteArray<'caller>>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            libgit2_sys::init();
            let mut refused = 0;
            for index in 0..certificates.len(env)? {
                let der = certificates.get_element(env, index)?;
                let der = env.convert_byte_array(&der)?;
                let mut cursor = der.as_ptr();
                // SAFETY: `cursor` points at `der.len()` readable bytes.
                // `GIT_OPT_ADD_SSL_X509_CERT` calls `X509_STORE_add_cert` on
                // the store of libgit2's SSL context. The store takes its own
                // lock and its own reference, so a concurrent Git operation is
                // safe and `X509_free` drops only this reference.
                unsafe {
                    let x509 = openssl_sys::d2i_X509(ptr::null_mut(), &mut cursor, der.len() as _);
                    if x509.is_null() {
                        refused += 1;
                        continue;
                    }
                    let status = libgit2_sys::git_libgit2_opts(
                        libgit2_sys::GIT_OPT_ADD_SSL_X509_CERT as _,
                        x509,
                    );
                    openssl_sys::X509_free(x509);
                    if status < 0 {
                        refused += 1;
                    }
                }
            }
            if refused > 0 {
                log::warn!("Git over HTTPS does not trust {refused} system CA certificates");
            }
            Ok(())
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_NativeCore_dispatch<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    command: JString<'caller>,
    headers: JByteArray<'caller>,
    body: JByteArray<'caller>,
    reply: JObject<'caller>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            let command = c_string(env, &command)?;
            let headers = env.convert_byte_array(&headers)?;
            let body = env.convert_byte_array(&body)?;
            // A call without headers is a JSON command, and its body is the arguments.
            let (args, body) = if headers.is_empty() {
                (body, None)
            } else {
                (Vec::new(), Some(body))
            };
            let reply = Box::into_raw(Box::new(env.new_global_ref(&reply)?));
            // SAFETY: `CORE` is the started core or NULL. Each buffer outlives the call,
            // and `on_reply` frees `reply` once.
            unsafe {
                reflect_core_dispatch(
                    CORE.load(Ordering::Acquire),
                    command.as_ptr(),
                    args.as_ptr(),
                    args.len(),
                    headers.as_ptr(),
                    headers.len(),
                    body.as_ref().map_or(ptr::null(), |body| body.as_ptr()),
                    body.as_ref().map_or(0, Vec::len),
                    Some(on_reply),
                    reply.cast(),
                );
            }
            Ok(())
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_NativeCore_assetResolve<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    path: JString<'caller>,
    query: JString<'caller>,
    range: JString<'caller>,
    reply: JObject<'caller>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            let path = c_string(env, &path)?;
            let query = optional_c_string(env, &query)?;
            let range = optional_c_string(env, &range)?;
            let reply = Box::into_raw(Box::new(env.new_global_ref(&reply)?));
            // SAFETY: `CORE` is the started core or NULL. Each string outlives the call,
            // and `on_reply` frees `reply` once.
            unsafe {
                reflect_core_asset_resolve(
                    CORE.load(Ordering::Acquire),
                    path.as_ptr(),
                    query.as_ref().map_or(ptr::null(), |query| query.as_ptr()),
                    range.as_ref().map_or(ptr::null(), |range| range.as_ptr()),
                    Some(on_reply),
                    reply.cast(),
                );
            }
            Ok(())
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}
