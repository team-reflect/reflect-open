//! Native alerts and open panels attached to a given window.

use reflect_types::DialogFilter;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons, MessageDialogKind};
use tokio::sync::oneshot;

use crate::windows::MAIN_WINDOW_LABEL;

/// The window labeled `window_label` (the main window when absent), when it is
/// visible. A dialog without a parent is a free-standing window.
fn parent_window(app: &AppHandle, window_label: Option<String>) -> Option<WebviewWindow> {
    let label = window_label.unwrap_or_else(|| MAIN_WINDOW_LABEL.to_owned());
    let window = app.get_webview_window(&label)?;
    window.is_visible().unwrap_or(false).then_some(window)
}

fn path_string(path: FilePath) -> Option<String> {
    path.simplified()
        .into_path()
        .ok()
        .map(|path| path.to_string_lossy().into_owned())
}

/// Ask a question with two buttons. Resolves whether the user chose `ok_label`.
#[tauri::command]
pub async fn dialog_ask(
    app: AppHandle,
    window_label: Option<String>,
    title: String,
    message: String,
    ok_label: String,
    cancel_label: String,
    destructive: bool,
) -> bool {
    let mut builder = app
        .dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(ok_label, cancel_label))
        .kind(if destructive {
            MessageDialogKind::Warning
        } else {
            MessageDialogKind::Info
        });
    if let Some(parent) = parent_window(&app, window_label) {
        builder = builder.parent(&parent);
    }
    let (sender, receiver) = oneshot::channel();
    builder.show(move |confirmed| {
        let _ = sender.send(confirmed);
    });
    receiver.await.unwrap_or(false)
}

/// Absolute paths of the picked files, or `None` when the user cancels.
#[tauri::command]
pub async fn dialog_pick_files(
    app: AppHandle,
    window_label: Option<String>,
    title: String,
    multiple: bool,
    filters: Vec<DialogFilter>,
) -> Option<Vec<String>> {
    let mut builder = app.dialog().file().set_title(title);
    for filter in &filters {
        let extensions: Vec<&str> = filter.extensions.iter().map(String::as_str).collect();
        builder = builder.add_filter(&filter.name, &extensions);
    }
    if let Some(parent) = parent_window(&app, window_label) {
        builder = builder.set_parent(&parent);
    }
    let (sender, receiver) = oneshot::channel();
    if multiple {
        builder.pick_files(move |paths| {
            let _ = sender.send(paths);
        });
    } else {
        builder.pick_file(move |path| {
            let _ = sender.send(path.map(|path| vec![path]));
        });
    }
    let paths = receiver.await.ok().flatten()?;
    paths.into_iter().map(path_string).collect()
}

/// The absolute path of the picked folder, or `None` when the user cancels.
#[tauri::command]
pub async fn dialog_pick_folder(
    app: AppHandle,
    window_label: Option<String>,
    title: String,
    default_path: Option<String>,
) -> Option<String> {
    let mut builder = app.dialog().file().set_title(title);
    if let Some(default_path) = default_path {
        builder = builder.set_directory(default_path);
    }
    if let Some(parent) = parent_window(&app, window_label) {
        builder = builder.set_parent(&parent);
    }
    let (sender, receiver) = oneshot::channel();
    builder.pick_folder(move |path| {
        let _ = sender.send(path);
    });
    path_string(receiver.await.ok().flatten()?)
}
