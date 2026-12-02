import XCTest

@testable import Reflect

final class LogsCapabilityTests: XCTestCase {
  func testLogFilesListsEveryLogFile() throws {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("LogsCapabilityTests-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
    for name in [
      "reflect.log", "reflect_2026-12-01.log", "other.log", "notes.md", "reflect.log.tmp",
    ] {
      try Data("line\n".utf8).write(to: directory.appendingPathComponent(name))
    }

    let names = LogsCapability.logFiles(in: directory).map(\.lastPathComponent)

    XCTAssertEqual(names, ["other.log", "reflect.log", "reflect_2026-12-01.log"])
  }

  func testLogFilesIsEmptyWithoutTheDirectory() {
    let missing = FileManager.default.temporaryDirectory
      .appendingPathComponent("LogsCapabilityTests-missing-\(UUID().uuidString)")

    XCTAssertEqual(LogsCapability.logFiles(in: missing), [])
  }
}
