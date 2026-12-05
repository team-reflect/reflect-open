import Foundation
import RecordingShared

#if canImport(AppIntents)
import AppIntents

/// The Live Activity's stop button. A `LiveActivityIntent` performs in the
/// app's process without foregrounding it, so the lock screen can end a memo
/// directly; the recording engine finalizes the file natively (reason
/// `remote`).
///
/// Compiled into both the app target (which runs it) and the widget extension
/// (whose button references the type).
struct StopRecordingLiveActivityIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Stop recording"
  /// Hidden from the Shortcuts app: `StopRecordingSiriIntent` is the
  /// discoverable stop.
  static let isDiscoverable: Bool = false

  @MainActor
  func perform() async throws -> some IntentResult {
    NotificationCenter.default.post(
      name: .recordingStopRequested, object: nil)
    return .result()
  }
}
#endif
