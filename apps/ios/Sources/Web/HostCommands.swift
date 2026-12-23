import Foundation
import TypesShared
import UIKit
import WebHostKit
import os

/// The `host.` commands: services of the shell itself.
@MainActor
enum HostCommands {
  private static let webLogger = Logger(
    subsystem: Bundle.main.bundleIdentifier ?? "app.reflect.ios", category: "web")
  /// Keeps the file writes of `host.log` in order and off the main thread.
  private static let logQueue = DispatchQueue(label: "app.reflect.host-log", qos: .utility)

  /// `openURL` hands a URL to the system and returns whether an app opened it.
  /// `logsDirectory` holds the log files. `presenter` returns the view
  /// controller that presents the share sheet.
  static func all(
    openURL: @escaping @MainActor (URL) async -> Bool,
    logsDirectory: URL?,
    presenter: @escaping @MainActor () -> UIViewController?
  ) -> [ShellCommands.Tag: ShellCommand] {
    [
      .hostLog: log,
      .hostOpenUrl: { request in await open(request, with: openURL) },
      .hostShareLogs: { _ in shareLogs(in: logsDirectory, from: presenter()) },
    ]
  }

  /// `host.log {level, message}`: writes a line of the web app to the system
  /// log and to the core's log file.
  private static func log(_ request: ShellRequest) async -> CoreReply {
    guard let args = request.decodeArgs(ShellCommands.HostLog.self) else {
      return .error(.parse(.init(message: "host.log takes {level, message}")))
    }
    switch args.level {
    case .error: webLogger.error("\(args.message, privacy: .public)")
    case .warn: webLogger.warning("\(args.message, privacy: .public)")
    case .info: webLogger.info("\(args.message, privacy: .public)")
    }
    logQueue.async {
      ReflectCore.log(args.level, args.message)
    }
    return .null
  }

  /// `host.open_url {url}`: opens a URL with the system handler.
  private static func open(
    _ request: ShellRequest, with openURL: @MainActor (URL) async -> Bool
  ) async -> CoreReply {
    guard let args = request.decodeArgs(ShellCommands.HostOpenUrl.self),
      let url = URL(string: args.url), url.scheme != nil
    else {
      return .error(.parse(.init(message: "host.open_url takes {url} with an absolute URL")))
    }
    guard await openURL(url) else {
      return .error(.io(.init(message: "no app opens \(args.url)")))
    }
    return .null
  }

  /// `host.share_logs`: opens the share sheet with every `.log` file in `directory`.
  private static func shareLogs(in directory: URL?, from root: UIViewController?) -> CoreReply {
    guard var top = root else {
      return .error(.io(.init(message: "no window presents the share sheet")))
    }
    while let presented = top.presentedViewController {
      top = presented
    }
    let files =
      directory.flatMap {
        try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil)
      }?.filter { $0.pathExtension == "log" } ?? []
    guard !files.isEmpty else {
      return .error(.notFound(.init(message: "No log files to share.")))
    }
    let sheet = UIActivityViewController(activityItems: files, applicationActivities: nil)
    // An iPad shows the sheet as a popover, which needs an anchor.
    sheet.popoverPresentationController?.sourceView = top.view
    sheet.popoverPresentationController?.sourceRect = CGRect(
      x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
    sheet.popoverPresentationController?.permittedArrowDirections = []
    top.present(sheet, animated: true)
    return .null
  }
}
