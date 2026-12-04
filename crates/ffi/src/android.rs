//! The JNI bindings of the Android shell's `app.reflect.android.NativeCore`.

use std::path::Path;
use std::ptr;
use std::sync::{Arc, OnceLock};

use jni::errors::{Error, ThrowRuntimeExAndDefault};
use jni::objects::{Global, JByteArray, JClass, JObject, JObjectArray, JString, JValue};
use jni::{Env, EnvUnowned, JavaVM, jni_sig, jni_str};
use reflect_core::{Host, Reply};
use reflect_types::{AppError, AppResult};

use crate::{
    Gate, MainTask, REFLECT_STATUS_BYTES, REFLECT_STATUS_ERROR, REFLECT_STATUS_JSON, ReflectCore,
    error_json, parse_config,
};

type JavaRef = Global<JObject<'static>>;

static CORE: OnceLock<ReflectCore> = OnceLock::new();

fn read_optional_string(env: &Env, string: &JString) -> Result<Option<String>, Error> {
    (!string.is_null())
        .then(|| string.try_to_string(env))
        .transpose()
}

/// Calls `callback` with the thread attached to the JVM. A Java exception or
/// a JNI error goes to the log, since a callback has no caller to return it to.
fn attached(label: &str, callback: impl FnOnce(&mut Env) -> Result<(), Error>) {
    let result = JavaVM::singleton().and_then(|vm| vm.attach_current_thread(callback));
    if let Err(error) = result {
        log::error!("the Android shell failed in {label}: {error}");
    }
}

/// Sends a result to a Kotlin `NativeCore.Reply`.
fn reply_to(reply: JavaRef) -> impl FnOnce(AppResult<Reply>) + Send + 'static {
    move |result| {
        let (status, payload) = match result {
            Ok(Reply::Json(json)) => (REFLECT_STATUS_JSON, json.into_bytes()),
            Ok(Reply::Bytes(bytes)) => (REFLECT_STATUS_BYTES, bytes),
            Err(error) => (REFLECT_STATUS_ERROR, error_json(&error).into_bytes()),
        };
        attached("onReply", |env| {
            let payload = env.byte_array_from_slice(&payload)?;
            env.call_method(
                &reply,
                jni_str!("onReply"),
                jni_sig!("(I[B)V"),
                &[JValue::Int(status), JValue::Object(&payload)],
            )?;
            Ok(())
        });
    }
}

/// The Kotlin `NativeCore` object, which receives the core's events.
struct AndroidHost(JavaRef);

impl Host for AndroidHost {
    fn emit(&self, event: &str, payload: serde_json::Value) {
        attached("emit", |env| {
            let name = env.new_string(event)?;
            let json = env.new_string(payload.to_string())?;
            env.call_method(
                &self.0,
                jni_str!("emit"),
                jni_sig!("(Ljava/lang/String;Ljava/lang/String;)V"),
                &[JValue::Object(&name), JValue::Object(&json)],
            )?;
            Ok(())
        });
    }

    fn run_on_main(&self, _task: MainTask) -> AppResult<()> {
        Err(AppError::io("the host has no main-thread callback"))
    }

    fn open_url(&self, url: &str) -> AppResult<()> {
        Err(AppError::io(format!("this host cannot open {url}")))
    }

    fn reveal_path(&self, path: &Path) -> AppResult<()> {
        Err(AppError::io(format!(
            "this host cannot reveal {}",
            path.display()
        )))
    }
}

/// Starts the core once per process. Throws a `RuntimeException` with the
/// error JSON when the core does not start.
#[unsafe(no_mangle)]
pub extern "system" fn Java_app_reflect_android_NativeCore_create<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    context: JObject<'caller>,
    config: JString<'caller>,
    host: JObject<'caller>,
) {
    unowned_env
        .with_env(|env| -> Result<(), Error> {
            let app_context = env.new_global_ref(&context)?.into_raw();
            // `android-native-keyring-store` reads the VM and context from
            // `ndk-context`.
            // SAFETY: the VM lives as long as the process, and `into_raw`
            // leaks the global reference, so it does too.
            unsafe {
                ndk_context::initialize_android_context(
                    env.get_java_vm()?.get_raw().cast(),
                    app_context.cast(),
                );
            }
            rustls_platform_verifier::android::init_with_env(env, context)?;

            let host = Arc::new(AndroidHost(env.new_global_ref(&host)?));
            let started = parse_config(config.try_to_string(env)?.as_bytes())
                .and_then(|config| ReflectCore::start(config, host, Arc::new(Gate::new())));
            match started {
                Ok(core) => {
                    let _ = CORE.set(core);
                    Ok(())
                }
                Err(error) => env.throw(error_json(&error)),
            }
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
            let core = CORE.get().ok_or(Error::NullPtr("core"))?;
            let command = command.try_to_string(env)?;
            let headers = env.convert_byte_array(&headers)?;
            let body = env.convert_byte_array(&body)?;
            // A call without headers is a JSON command, and its body is the arguments.
            let (args, body) = if headers.is_empty() {
                (body, None)
            } else {
                (Vec::new(), Some(body))
            };
            core.dispatch(
                command,
                args,
                headers,
                body,
                reply_to(env.new_global_ref(&reply)?),
            );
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
            let core = CORE.get().ok_or(Error::NullPtr("core"))?;
            let path = path.try_to_string(env)?;
            let query = read_optional_string(env, &query)?;
            let range = read_optional_string(env, &range)?;
            core.asset_resolve(path, query, range, reply_to(env.new_global_ref(&reply)?));
            Ok(())
        })
        .resolve::<ThrowRuntimeExAndDefault>();
}
