//! The main window and the note windows it opens with `window.open`.

use std::sync::{Arc, Once};
use std::time::Duration;

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

use crate::error::AppResult;
use crate::quit::QuitState;

/// The main window's label (Tauri's default for the config-declared window).
pub const MAIN_WINDOW_LABEL: &str = "main";

/// The label prefix of a note window.
pub const NOTE_WINDOW_PREFIX: &str = "note-";

/// The path the main webview opens a note window on.
const PORTAL_PATH: &str = "/portal.html";

/// Window properties that survive a desktop restart.
///
/// Visibility is intentionally absent. The main window starts hidden while
/// geometry restores, and shutdown or updater relaunches can otherwise persist
/// that temporary state and leave every subsequent launch hidden.
pub(crate) fn restorable_window_state_flags() -> tauri_plugin_window_state::StateFlags {
    use tauri_plugin_window_state::StateFlags;

    StateFlags::SIZE
        | StateFlags::POSITION
        | StateFlags::MAXIMIZED
        | StateFlags::DECORATIONS
        | StateFlags::FULLSCREEN
}

/// `--surface-app` in the `:root` scope of
/// `design-system/tokens/colors.css`.
const SURFACE_APP_LIGHT: tauri::webview::Color = tauri::webview::Color(248, 250, 250, 255);

/// `--surface-app` in the `.dark` scope of
/// `design-system/tokens/colors.css`.
const SURFACE_APP_DARK: tauri::webview::Color = tauri::webview::Color(10, 15, 30, 255);

/// Resolve the OS-preferred theme background for `window`. Values mirror
/// `--surface-app` so the native layer matches the first webview paint;
/// `native_background_matches_the_surface_app_token` keeps them from drifting
/// out of step with the stylesheet.
fn theme_background_color<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> tauri::webview::Color {
    use tauri::Theme;

    match window.theme() {
        Ok(Theme::Dark) => SURFACE_APP_DARK,
        _ => SURFACE_APP_LIGHT,
    }
}

/// Paint the native window in the OS-preferred theme color before its first
/// reveal. Without this, the webview layer paints white for the frames between
/// `show()` and the frontend applying the design-system's `.dark` scope, so a
/// dark-mode user sees a white-to-dark flash. macOS's webview layer ignores
/// `set_background_color` — the paired theme script
/// (`apps/web/public/theme-init.js`, loaded from `index.html`) handles
/// that side.
fn apply_theme_background<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    if let Err(err) = window.set_background_color(Some(theme_background_color(window))) {
        tracing::warn!(error = %err, label = window.label(), "failed to set window background color");
    }
}

/// How long a window waits for its first reveal before revealing itself anyway.
pub(crate) const REVEAL_FALLBACK_DELAY: Duration = Duration::from_secs(5);

/// How long the main window waits, after its page loads, for the frontend to
/// report its first screen before revealing itself anyway.
pub(crate) const FIRST_SCREEN_FALLBACK_DELAY: Duration = Duration::from_secs(1);

/// The one-time reveal of the main window at launch.
///
/// The window stays hidden until the frontend reports its first screen (the
/// open graph or the graph chooser) through [`reveal_main_window`], so a fast
/// launch never shows a loading screen. Two fallbacks reveal it anyway:
/// [`FIRST_SCREEN_FALLBACK_DELAY`] after the page loads, for a slow graph open, and
/// [`REVEAL_FALLBACK_DELAY`] after `RunEvent::Ready`, for a page that never
/// loads.
#[derive(Default)]
pub(crate) struct MainWindowReveal(Arc<Once>);

impl MainWindowReveal {
    pub(crate) fn reveal<R: tauri::Runtime>(&self, app: &tauri::AppHandle<R>) {
        self.0.call_once(|| surface_hidden_main_window(app));
    }

    pub(crate) fn arm_fallback<R: tauri::Runtime>(
        &self,
        app: &tauri::AppHandle<R>,
        delay: Duration,
    ) {
        let app = app.clone();
        let gate = Arc::clone(&self.0);
        std::thread::spawn(move || {
            std::thread::sleep(delay);
            gate.call_once(|| {
                tracing::warn!("main window not revealed in time; revealing it anyway");
                surface_hidden_main_window(&app);
            });
        });
    }
}

/// Surface the main window unless it is already on screen: a Dock click may
/// have shown it before the launch reveal, which must not steal focus back.
fn surface_hidden_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        return;
    }
    surface_window(&window);
}

/// Reveal the main window once the frontend shows its first screen.
///
/// Async so it runs off the main thread: a fallback inside the gate waits on
/// the main thread for `is_visible`, so blocking the main thread on the same
/// gate would deadlock.
#[tauri::command(async)]
pub fn reveal_main_window(app: tauri::AppHandle, reveal: State<MainWindowReveal>) -> AppResult<()> {
    reveal.reveal(&app);
    Ok(())
}

/// Show, unminimize, and focus the main window.
#[tauri::command(async)]
pub fn focus_main_window(app: tauri::AppHandle) -> AppResult<()> {
    if !surface_main_window(&app) {
        tracing::warn!("focus_main_window skipped: main window does not exist");
    }
    Ok(())
}

/// Show and focus a note window that is still hidden after
/// [`REVEAL_FALLBACK_DELAY`].
fn arm_note_window_reveal_fallback<R: tauri::Runtime>(app: &tauri::AppHandle<R>, label: &str) {
    let app = app.clone();
    let label = label.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(REVEAL_FALLBACK_DELAY);
        let Some(window) = app.get_webview_window(&label) else {
            return;
        };
        if window.is_visible().unwrap_or(true) {
            return;
        }
        tracing::warn!(label = %label, "note window not revealed in time; revealing it anyway");
        if let Err(err) = window.show() {
            tracing::warn!(error = %err, label = %label, "failed to show note window");
        }
        if let Err(err) = window.set_focus() {
            tracing::warn!(error = %err, label = %label, "failed to focus note window");
        }
    });
}

fn surface_window<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    if !window.is_visible().unwrap_or(false) {
        apply_theme_background(window);
    }
    if window.is_minimized().unwrap_or(false)
        && let Err(err) = window.unminimize()
    {
        tracing::warn!(error = %err, label = window.label(), "failed to unminimize window");
    }
    if let Err(err) = window.show() {
        tracing::warn!(error = %err, label = window.label(), "failed to show window");
    }
    if let Err(err) = window.set_focus() {
        tracing::warn!(error = %err, label = window.label(), "failed to focus window");
    }
}

/// Show, unminimize, and focus the existing main window.
///
/// Returns whether the window exists, so macOS Dock reopen handling can create
/// a replacement after the user has closed the original window.
pub(crate) fn surface_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return false;
    };
    surface_window(&window);
    true
}

/// Recover the main window when macOS asks an app with no visible windows to
/// reopen (normally a Dock click).
#[cfg(target_os = "macos")]
pub(crate) fn reopen_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if app.state::<QuitState>().armed() {
        return;
    }
    if surface_main_window(app) {
        return;
    }

    match build_main_window(app) {
        Ok(window) => surface_window(&window),
        Err(err) => tracing::warn!(error = %err, "failed to recreate main window"),
    }
}

/// Build the main window from its config entry, which is `create: false`.
pub(crate) fn build_main_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<tauri::WebviewWindow<R>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|config| config.label == MAIN_WINDOW_LABEL)
        .cloned()
        .ok_or(tauri::Error::WindowNotFound)?;
    WebviewWindowBuilder::from_config(app, &config)?
        .on_new_window(open_new_window_from_main(app))
        .build()
}

/// The main webview's `window.open` handler: a same-origin
/// `/portal.html?label=note-...` request creates that note window, any other
/// same-origin request is denied, and an `http`/`https` URL opens in the
/// default browser.
fn open_new_window_from_main<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> impl Fn(tauri::Url, NewWindowFeatures) -> NewWindowResponse<R> + Send + 'static + use<R> {
    let app = app.clone();
    move |url, features| {
        let main_url = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .and_then(|main| main.url().ok());
        if !main_url.is_some_and(|main_url| same_origin(&url, &main_url)) {
            open_in_browser(&app, &url);
            return NewWindowResponse::Deny;
        }
        let Some(label) = requested_note_window_label(&url) else {
            return NewWindowResponse::Deny;
        };
        if app.get_webview_window(&label).is_some() {
            tracing::warn!(label = %label, "note window label is already taken");
            return NewWindowResponse::Deny;
        }
        match build_note_window(&app, &label, features) {
            Ok(window) => NewWindowResponse::Create { window },
            Err(err) => {
                tracing::warn!(error = %err, label = %label, "failed to build note window");
                NewWindowResponse::Deny
            }
        }
    }
}

fn same_origin(a: &tauri::Url, b: &tauri::Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str() == b.host_str()
        && a.port_or_known_default() == b.port_or_known_default()
}

/// The `label` query parameter of a [`PORTAL_PATH`] URL, when it is a valid
/// note window label: [`NOTE_WINDOW_PREFIX`] followed by `[a-z0-9-]+`.
fn requested_note_window_label(url: &tauri::Url) -> Option<String> {
    if url.path() != PORTAL_PATH {
        return None;
    }
    let (_, label) = url.query_pairs().find(|(key, _)| key == "label")?;
    let suffix = label.strip_prefix(NOTE_WINDOW_PREFIX)?;
    let valid = !suffix.is_empty()
        && suffix
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    valid.then(|| label.into_owned())
}

/// Build a hidden note window for a `window.open` request. The webview starts
/// at `about:blank` and loads the requested URL itself.
fn build_note_window<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
    features: NewWindowFeatures,
) -> tauri::Result<tauri::WebviewWindow<R>> {
    let background = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .map_or(SURFACE_APP_LIGHT, |main| theme_background_color(&main));
    let blank = WebviewUrl::External("about:blank".parse().expect("valid URL"));
    let mut builder = WebviewWindowBuilder::new(app, label, blank)
        .title("Reflect")
        .inner_size(1000.0, 650.0)
        .window_features(features)
        .background_color(background)
        .visible(false)
        .disable_drag_drop_handler()
        .on_new_window(open_new_window_in_browser(app));
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true);
    }
    let window = builder.build()?;
    arm_note_window_reveal_fallback(app, label);
    Ok(window)
}

/// A note window asking for a new window gets its URL in the default browser
/// instead.
fn open_new_window_in_browser<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
) -> impl Fn(tauri::Url, NewWindowFeatures) -> NewWindowResponse<R> + Send + 'static + use<R> {
    let app = app.clone();
    move |url, _features| {
        open_in_browser(&app, &url);
        NewWindowResponse::Deny
    }
}

fn open_in_browser<R: tauri::Runtime>(app: &tauri::AppHandle<R>, url: &tauri::Url) {
    if matches!(url.scheme(), "http" | "https")
        && let Err(err) = app.opener().open_url(url.as_str(), None::<&str>)
    {
        tracing::warn!(error = %err, "failed to open a new-window URL in the browser");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Read `--surface-app` out of one scope of the design-system token sheet.
    ///
    /// Stops at the scope's closing brace so `.reflect-space` — which declares
    /// the same custom property — can't be misread as `.dark`, and trims the
    /// value so both the aligned and the `oxfmt`-collapsed spellings parse.
    fn surface_app_token(css: &str, scope: &str) -> tauri::webview::Color {
        let block = css
            .split_once(&format!("{scope} {{"))
            .unwrap_or_else(|| panic!("`{scope}` scope missing from colors.css"))
            .1
            .split_once('}')
            .unwrap_or_else(|| panic!("`{scope}` scope is unterminated"))
            .0;
        let value = block
            .split_once("--surface-app:")
            .unwrap_or_else(|| panic!("`--surface-app` missing from the `{scope}` scope"))
            .1
            .split(';')
            .next()
            .expect("split yields at least one element")
            .trim();
        let hex = value.strip_prefix('#').unwrap_or_else(|| {
            panic!("`--surface-app` in `{scope}` is not a hex literal: {value}")
        });
        assert_eq!(
            hex.len(),
            6,
            "`--surface-app` in `{scope}` is not a 6-digit hex literal: {value}"
        );
        let rgb = u32::from_str_radix(hex, 16)
            .unwrap_or_else(|err| panic!("`--surface-app` in `{scope}` is not hex: {err}"));
        tauri::webview::Color((rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8, 255)
    }

    /// The native window background is seeded before the webview paints, so a
    /// value that drifts from `--surface-app` reintroduces exactly the flash
    /// this seeding exists to prevent — one shade briefly showing through
    /// before the frontend's own background lands. The constants can't be
    /// derived from the stylesheet at build time, so assert they agree.
    #[test]
    fn native_background_matches_the_surface_app_token() {
        let css = include_str!("../../../design-system/tokens/colors.css");
        assert_eq!(surface_app_token(css, ":root"), SURFACE_APP_LIGHT);
        assert_eq!(surface_app_token(css, ".dark"), SURFACE_APP_DARK);
    }

    #[test]
    fn restart_state_restores_geometry_but_never_visibility() {
        use tauri_plugin_window_state::StateFlags;

        let flags = restorable_window_state_flags();
        for geometry_flag in [
            StateFlags::SIZE,
            StateFlags::POSITION,
            StateFlags::MAXIMIZED,
            StateFlags::DECORATIONS,
            StateFlags::FULLSCREEN,
        ] {
            assert!(flags.contains(geometry_flag));
        }
        assert!(!flags.contains(StateFlags::VISIBLE));
    }

    #[test]
    fn surfacing_main_window_distinguishes_missing_and_existing_windows() {
        let app = tauri::test::mock_builder()
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .expect("mock app");
        assert!(!surface_main_window(app.handle()));

        let _main = WebviewWindowBuilder::new(&app, MAIN_WINDOW_LABEL, WebviewUrl::default())
            .visible(false)
            .build()
            .expect("main window");
        assert!(surface_main_window(app.handle()));
    }

    #[test]
    fn note_window_requests_are_same_origin_portal_urls_with_a_note_label() {
        let url = |s: &str| tauri::Url::parse(s).expect("valid URL");
        let app = url("tauri://localhost/");
        let request = url("tauri://localhost/portal.html?label=note-1");
        assert!(same_origin(&request, &app));
        assert_eq!(
            requested_note_window_label(&request).as_deref(),
            Some("note-1")
        );
        assert!(same_origin(
            &url("http://localhost:1420/portal.html"),
            &url("http://localhost:1420/")
        ));
        assert!(!same_origin(
            &url("http://localhost:1421/portal.html"),
            &url("http://localhost:1420/")
        ));
        assert!(!same_origin(&url("https://localhost/portal.html"), &app));
        for rejected in [
            "tauri://localhost/index.html?label=note-1",
            "tauri://localhost/portal.html",
            "tauri://localhost/portal.html?label=main",
            "tauri://localhost/portal.html?label=note-",
            "tauri://localhost/portal.html?label=note-A",
            "tauri://localhost/portal.html?label=note-1/2",
        ] {
            assert_eq!(
                requested_note_window_label(&url(rejected)),
                None,
                "{rejected}"
            );
        }
    }
}
