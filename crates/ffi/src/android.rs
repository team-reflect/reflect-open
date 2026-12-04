//! The JNI bindings of the Android shell's `app.reflect.android.core.NativeCore`.
//! Each native method calls the C ABI function of the same purpose.

use std::ffi::{CStr, CString, c_char, c_void};
use std::ptr;

use jni::errors::{Error, ThrowRuntimeExAndDefault};
use jni::objects::{Global, JByteArray, JClass, JObject, JObjectArray, JString, JValue};
use jni::strings::JNIString;
use jni::sys::{jint, jlong};
use jni::{Env, EnvUnowned, JavaVM, jni_sig, jni_str};

use crate::{
    ReflectCore, reflect_core_asset_resolve, reflect_core_dispatch, reflect_core_log,
    reflect_core_new, reflect_core_run_task, reflect_core_string_free,
};

type JavaRef = Global<JObject<'static>>;

fn optional_bytes(env: &mut Env, array: &JByteArray) -> Result<Option<Vec<u8>>, Error> {
    if array.is_null() {
        return Ok(None);
    }
    env.convert_byte_array(array).map(Some)
}

fn optional_c_string(env: &mut Env, string: &JString) -> Result<Option<CString>, Error> {
    if string.is_null() {
        return Ok(None);
    }
    Ok(Some(c_string(env, string)?))
}

fn c_string(env: &mut Env, string: &JString) -> Result<CString, Error> {
    Ok(CString::new(string.try_to_string(env)?).unwrap_or_default())
}

fn java_bytes<'local>(
    env: &mut Env<'local>,
    data: *const u8,
    len: usize,
) -> Result<JObject<'local>, Error> {
    if data.is_null() {
        return Ok(JObject::null());
    }
    // SAFETY: the C ABI passes `len` readable bytes at `data` for the call.
    let slice = unsafe { std::slice::from_raw_parts(data, len) };
    Ok(env.byte_array_from_slice(slice)?.into())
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
    // `reply` exactly once.
    let reply = unsafe { Box::from_raw(ctx.cast::<JavaRef>()) };
    with_env("onReply", |env| {
        let json = java_bytes(env, json, json_len)?;
        let bytes = java_bytes(env, bytes, bytes_len)?;
        env.call_method(
            reply.as_ref(),
            jni_str!("onReply"),
            jni_sig!("(I[B[B)V"),
            &[
                JValue::Int(status),
                JValue::Object(&json),
                JValue::Object(&bytes),
            ],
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
    // SAFETY: `ctx` is the leaked `Callbacks` reference from `start`. `name`
    // is a C string and `json` has `json_len` bytes for the call.
    let (callbacks, name, json) = unsafe {
        (
            &*ctx.cast::<JavaRef>(),
            CStr::from_ptr(name).to_string_lossy(),
            String::from_utf8_lossy(std::slice::from_raw_parts(json, json_len)),
        )
    };
    with_env("onEvent", |env| {
        let name = env.new_string(name.as_ref())?;
        let json = env.new_string(json.as_ref())?;
        env.call_method(
            callbacks.as_ref(),
            jni_str!("onEvent"),
            jni_sig!("(Ljava/lang/String;Ljava/lang/String;)V"),
            &[JValue::Object(&name), JValue::Object(&json)],
        )?;
        Ok(())
    });
}

unsafe extern "C" fn on_main(ctx: *mut c_void, task: *mut c_void) {
    // SAFETY: `ctx` is the leaked `Callbacks` reference from `start`.
    let callbacks = unsafe { &*ctx.cast::<JavaRef>() };
    with_env("onMain", |env| {
        env.call_method(
            callbacks.as_ref(),
            jni_str!("onMain"),
            jni_sig!("(J)V"),
            &[JValue::Long(task as jlong)],
        )?;
        Ok(())
    });
}

unsafe extern "C" fn on_open_url(ctx: *mut c_void, url: *const c_char) -> bool {
    // SAFETY: `ctx` is the leaked `Callbacks` reference from `start`, and
    // `url` is a C string for the call.
    let (callbacks, url) = unsafe {
        (
            &*ctx.cast::<JavaRef>(),
            CStr::from_ptr(url).to_string_lossy(),
        )
    };
    let mut accepted = false;
    with_env("onOpenUrl", |env| {
        let url = env.new_string(url.as_ref())?;
        accepted = env
            .call_method(
                callbacks.as_ref(),
                jni_str!("onOpenUrl"),
                jni_sig!("(Ljava/lang/String;)Z"),
                &[JValue::Object(&url)],
            )?
            .z()?;
        Ok(())
    });
    accepted
}

/// `NativeCore.start(context, configJson, callbacks): Long`. Throws a
/// `RuntimeException` with the error JSON when the core does not start.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_core_NativeCore_start<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    context: JObject<'caller>,
    config: JString<'caller>,
    callbacks: JObject<'caller>,
) -> jlong {
    unowned_env
        .with_env(|env| -> Result<jlong, Error> {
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
            // `callbacks` stays alive for the life of the core.
            let core = unsafe {
                reflect_core_new(
                    config.as_ptr(),
                    Some(on_event),
                    Some(on_main),
                    Some(on_open_url),
                    callbacks.cast(),
                    &mut error,
                )
            };
            if !core.is_null() {
                return Ok(core as jlong);
            }
            // SAFETY: on failure `reflect_core_new` stores an error C string
            // in `error`, and nothing else owns `callbacks`.
            let message = unsafe {
                drop(Box::from_raw(callbacks));
                let message = CStr::from_ptr(error).to_string_lossy().into_owned();
                reflect_core_string_free(error);
                message
            };
            env.throw_new(
                jni_str!("java/lang/RuntimeException"),
                JNIString::from(message),
            )?;
            Ok(0)
        })
        .resolve::<ThrowRuntimeExAndDefault>()
}

/// `NativeCore.addCertificates(certificates)`: adds DER CA certificates to
/// the trust store of libgit2's OpenSSL, which has none on Android.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_core_NativeCore_addCertificates<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    certificates: JObjectArray<'caller, JByteArray<'caller>>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            libgit2_sys::init();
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
                        continue;
                    }
                    libgit2_sys::git_libgit2_opts(
                        libgit2_sys::GIT_OPT_ADD_SSL_X509_CERT as _,
                        x509,
                    );
                    openssl_sys::X509_free(x509);
                }
            }
            Ok(())
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}

/// `NativeCore.dispatch(core, command, args, headers, body, reply)`.
#[unsafe(no_mangle)]
#[allow(clippy::too_many_arguments)]
pub extern "system" fn Java_app_reflect_android_core_NativeCore_dispatch<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    core: jlong,
    command: JString<'caller>,
    args: JByteArray<'caller>,
    headers: JByteArray<'caller>,
    body: JByteArray<'caller>,
    reply: JObject<'caller>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            let command = c_string(env, &command)?;
            let args = optional_bytes(env, &args)?.unwrap_or_default();
            let headers = optional_bytes(env, &headers)?.unwrap_or_default();
            let body = optional_bytes(env, &body)?;
            let reply = Box::into_raw(Box::new(env.new_global_ref(&reply)?));
            // SAFETY: `core` comes from `start`. Each buffer outlives the call,
            // and `on_reply` frees `reply` once.
            unsafe {
                reflect_core_dispatch(
                    core as *const ReflectCore,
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

/// `NativeCore.assetResolve(core, path, query, range, reply)`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_core_NativeCore_assetResolve<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    core: jlong,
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
            // SAFETY: `core` comes from `start`. Each string outlives the call,
            // and `on_reply` frees `reply` once.
            unsafe {
                reflect_core_asset_resolve(
                    core as *const ReflectCore,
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

/// `NativeCore.log(level, message)`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_core_NativeCore_log<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    level: jint,
    message: JString<'caller>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            let message = c_string(env, &message)?;
            // SAFETY: `message` is a C string that outlives the call.
            unsafe { reflect_core_log(level, message.as_ptr()) };
            Ok(())
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}

/// `NativeCore.runTask(task)`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_core_NativeCore_runTask<'caller>(
    _unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    task: jlong,
) {
    // SAFETY: `task` comes from `onMain` and runs once.
    unsafe { reflect_core_run_task(task as *mut c_void) };
}
