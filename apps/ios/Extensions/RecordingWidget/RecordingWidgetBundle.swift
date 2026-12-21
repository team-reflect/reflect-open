import SwiftUI
import WidgetKit

/// The widget extension's entry point: the "record" widget and the recording
/// Live Activity. Swift only, with no Rust and no webview: both hand off to the
/// main app (the widget through `reflect://record-audio`, the activity's stop
/// button through an in-process `LiveActivityIntent`).
@main
struct ReflectWidgetBundle: WidgetBundle {
  var body: some Widget {
    RecordAudioWidget()
    RecordingActivityWidget()
  }
}
