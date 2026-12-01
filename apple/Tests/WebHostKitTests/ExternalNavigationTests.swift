import WebKit
import XCTest

@testable import WebHostKit

@MainActor
final class ExternalNavigationTests: XCTestCase {
  private func isExternal(_ url: String, start: String = AppSchemeHandler.indexURL) -> Bool {
    guard let url = URL(string: url), let start = URL(string: start) else { return true }
    return ExternalNavigation.isExternal(url, startURL: start)
  }

  func testTheWebAppStaysInTheWebView() {
    XCTAssertFalse(isExternal("reflect-app://localhost/index.html"))
    XCTAssertFalse(isExternal("reflect-app://localhost/assets/index.js"))
    XCTAssertFalse(isExternal("about:blank"))
    XCTAssertFalse(isExternal("blob:reflect-app://localhost/1"))
    XCTAssertFalse(isExternal("http://localhost:1420/src/x", start: "http://localhost:1420"))
    XCTAssertFalse(isExternal("http://localhost:80/x", start: "http://localhost"))
  }

  func testOtherPagesOpenWithTheSystem() {
    XCTAssertTrue(isExternal("https://reflect.app/"))
    XCTAssertTrue(isExternal("http://localhost:1420/"))
    XCTAssertTrue(isExternal("mailto:a@example.com"))
    XCTAssertTrue(isExternal("http://localhost:3000/", start: "http://localhost:1420"))
    XCTAssertTrue(isExternal("https://localhost:1420/", start: "http://localhost:1420"))
  }

  /// WebKit's content view takes the keyboard focus only when its UI delegate
  /// answers `_webViewCanBecomeFocused:` with `true`.
  func testLetsThePageTakeTheKeyboardFocus() throws {
    let start = try XCTUnwrap(URL(string: AppSchemeHandler.indexURL))
    let navigation = ExternalNavigation(startURL: start, openURL: { _ in }, warn: { _ in })
    let selector = NSSelectorFromString("_webViewCanBecomeFocused:")
    let method = try XCTUnwrap(class_getInstanceMethod(ExternalNavigation.self, selector))
    typealias CanBecomeFocused = @convention(c) (AnyObject, Selector, WKWebView) -> Bool
    let canBecomeFocused = unsafeBitCast(
      method_getImplementation(method), to: CanBecomeFocused.self)
    XCTAssertTrue(canBecomeFocused(navigation, selector, WKWebView()))
  }
}
