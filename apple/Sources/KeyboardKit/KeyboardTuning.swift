#if canImport(UIKit)
import ObjectiveC
public import UIKit
public import WebKit

/// Reflect's keyboard tuning of a web view.
///
/// By default the system nudges the web view's scroll view around when the
/// keyboard animates in, occluding whatever the caret is in. The tuning pins
/// the web view instead: scroll-view auto-adjustment is disabled, and the
/// scroll offset is held at zero. With the page pinned, keyboard avoidance
/// lives entirely on the web side, driven by `visualViewport`; no keyboard
/// state crosses the bridge.
@MainActor
public enum KeyboardTuning {
  /// Returns the view above the keyboard for the focused web content view,
  /// or `nil` for no view. Without a provider no view shows.
  public static var accessoryProvider: ((UIView) -> UIView?)?

  /// Applies the tuning to `webView`. The scroll offset stays pinned while
  /// the caller keeps the returned observation. The two changes to WebKit's
  /// content view apply to every web view of the process.
  public static func apply(to webView: WKWebView) -> NSKeyValueObservation {
    // The system's automatic inset adjustment is the source of the jump:
    // page layout owns keyboard avoidance instead.
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    _ = suppressInputAccessoryBar
    _ = allowProgrammaticFocus
    // On focus WebKit scrolls the native scroll view to reveal the caret,
    // which shoves the whole app upward. The page is always exactly
    // viewport-sized (inner elements own all scrolling), so any native
    // offset is that nudge: pin it back to zero.
    return webView.scrollView.observe(\.contentOffset, options: [.new]) { scrollView, _ in
      MainActor.assumeIsolated {
        guard scrollView.contentOffset != .zero else { return }
        scrollView.setContentOffset(.zero, animated: false)
      }
    }
  }

  /// `WKContentView` (the web view's private first responder) returns the
  /// keyboard's form-assistant bar from `inputAccessoryView`. This replaces
  /// that getter at the class level with one returning the view of
  /// ``accessoryProvider``, so it applies to content views created later.
  /// The class lookup guards it: after a WebKit rename the system bar stays.
  /// iPad's separate `inputAssistantItem` shortcut bar is left as is.
  private static let suppressInputAccessoryBar: Void = {
    guard let contentClass = NSClassFromString("WKContentView") else { return }
    let selector = NSSelectorFromString("inputAccessoryView")
    let block: @convention(block) (AnyObject) -> UIView? = { contentView in
      MainActor.assumeIsolated {
        guard let view = contentView as? UIView else { return nil }
        return accessoryProvider?(view)
      }
    }
    let implementation = imp_implementationWithBlock(block)
    if let method = class_getInstanceMethod(contentClass, selector) {
      class_replaceMethod(contentClass, selector, implementation, method_getTypeEncoding(method))
    } else {
      class_replaceMethod(contentClass, selector, implementation, "@@:")
    }
  }()

  /// WebKit gates keyboard presentation on `userIsInteracting`: a `focus()`
  /// outside a user gesture's event loop moves DOM focus but leaves the
  /// keyboard down. Reflect focuses programmatically only after explicit write
  /// gestures whose target exists after an async hop, so this rewrites
  /// `WKContentView`'s focus notification to always report user interaction
  /// (the swizzle Capacitor and Cordova ship as
  /// `keyboardDisplayRequiresUserAction = false`). The selector lookup guards
  /// it: after a WebKit rename the keyboard stays down.
  private static let allowProgrammaticFocus: Void = {
    guard let contentClass = NSClassFromString("WKContentView") else { return }
    let selector = NSSelectorFromString(
      "_elementDidFocus:userIsInteracting:blurPreviousNode:activityStateChanges:userObject:")
    guard let method = class_getInstanceMethod(contentClass, selector) else { return }
    typealias ElementDidFocus =
      @convention(c) (AnyObject, Selector, UnsafeRawPointer, Bool, Bool, UInt, AnyObject?) -> Void
    let original = unsafeBitCast(method_getImplementation(method), to: ElementDidFocus.self)
    let replacement:
      @convention(block) (AnyObject, UnsafeRawPointer, Bool, Bool, UInt, AnyObject?) -> Void = {
        view, element, _, blurPreviousNode, activityStateChanges, userObject in
        original(view, selector, element, true, blurPreviousNode, activityStateChanges, userObject)
      }
    method_setImplementation(method, imp_implementationWithBlock(replacement))
  }()
}
#endif
