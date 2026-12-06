// Loads a URL in an offscreen system WKWebView, prints document.title every 2 s, and exits when it is "done".
import AppKit
import WebKit

let url = URL(string: CommandLine.arguments[1])!
let app = NSApplication.shared
let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 600))
let window = NSWindow(contentRect: webView.frame, styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = webView
webView.load(URLRequest(url: url))
Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
  webView.evaluateJavaScript("document.title") { result, _ in
    let title = result as? String ?? ""
    print("title=\(title)")
    fflush(stdout)
    if title == "done" { exit(0) }
  }
}
app.run()
