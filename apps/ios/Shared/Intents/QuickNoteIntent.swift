import CaptureShared
import Foundation
import TypesShared

#if canImport(AppIntents)
import AppIntents

/// Siri, Shortcuts, and Action-button quick capture: spools the text into the
/// App Group capture inbox as an `ios-intent` envelope. The app drains the
/// inbox into the capture-day daily note on its next launch or foreground, so
/// the dialog says "Saved", never "added". The note nests under the parent
/// bullet set in Settings (`QuickNoteDefaults`).
///
/// `perform()` touches only Foundation and the App Group container, so it
/// runs with the app launched in the background. It is not `@MainActor`, so
/// the file write does not queue behind app-boot main-thread work.
struct QuickNoteIntent: AppIntent {
  static let title: LocalizedStringResource = "Add quick note"
  static let description = IntentDescription(
    "Append a one-line note to today's daily note in Reflect, under the bullet set in Settings.")
  static let openAppWhenRun = false

  /// Apple's default is `.alwaysAllowed` (runs on a locked device), and
  /// `.requiresAuthentication` still allows a locked iPhone driven from an
  /// unlocked paired Watch. Until the App Group container's file
  /// protection is verified for locked writes, the device performing the
  /// write must itself be unlocked; Face ID satisfies this invisibly from
  /// the lock screen.
  static let authenticationPolicy: IntentAuthenticationPolicy =
    .requiresLocalDeviceAuthentication

  @Parameter(title: "Note", requestValueDialog: "What do you want to note down?")
  var text: String

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let parent = QuickNoteDefaults.parent()
    // `spoolText` folds whitespace to one line and returns false when
    // nothing printable remains — reprompt instead of claiming "Saved".
    guard try CaptureInbox.spoolText(text, source: .iosIntent, parent: parent) else {
      throw $text.needsValueError("What do you want to note down?")
    }
    return .result(dialog: Self.savedDialog(parent: parent))
  }

  /// "Saved to <parent>" when the note nests under a parent bullet, else "Saved".
  static func savedDialog(parent: String?) -> IntentDialog {
    guard let parent else {
      return "Saved"
    }
    let label =
      parent
      .replacingOccurrences(of: "[[", with: "")
      .replacingOccurrences(of: "]]", with: "")
    return "Saved to \(label)"
  }
}
#endif
