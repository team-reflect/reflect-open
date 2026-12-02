import TypesShared
import UIKit
import WebHostKit

/// The `host.share_logs` command: the system share sheet with the app's log
/// files, so a user can send them to support.
@MainActor
final class LogsCapability {
  private let directory: URL?
  private let presenter: @MainActor () -> UIViewController?

  /// `directory` holds the log files. `presenter` returns the view controller
  /// that presents the share sheet.
  init(directory: URL?, presenter: @escaping @MainActor () -> UIViewController?) {
    self.directory = directory
    self.presenter = presenter
  }

  var commands: [ShellCommandName: ShellCommand] {
    [.hostShareLogs: { [self] _ in await share() }]
  }

  /// Every `.log` file in `directory`, sorted by name.
  nonisolated static func logFiles(in directory: URL, fileManager: FileManager = .default)
    -> [URL]
  {
    let contents =
      (try? fileManager.contentsOfDirectory(
        at: directory, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
    return contents.filter { $0.pathExtension == "log" }
      .sorted { $0.lastPathComponent < $1.lastPathComponent }
  }

  /// `share_logs`: presents the share sheet and resolves once it is on screen.
  private func share() async -> CoreReply {
    let files = directory.map { Self.logFiles(in: $0) } ?? []
    guard !files.isEmpty else {
      return .error(.notFound(.init(message: "no log files to share")))
    }
    guard var top = presenter() else {
      return .error(.io(.init(message: "no window presents the share sheet")))
    }
    while let presented = top.presentedViewController {
      top = presented
    }
    let sheet = UIActivityViewController(activityItems: files, applicationActivities: nil)
    // An iPad shows the sheet as a popover, which needs an anchor.
    if let popover = sheet.popoverPresentationController {
      popover.sourceView = top.view
      popover.sourceRect = CGRect(
        x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
      popover.permittedArrowDirections = []
    }
    await withCheckedContinuation { continuation in
      top.present(sheet, animated: true) { continuation.resume() }
    }
    return .null
  }
}
