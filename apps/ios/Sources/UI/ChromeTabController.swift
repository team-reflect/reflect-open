import ChromeKit
import TypesShared
import UIKit
import WebKit

/// The native tab bar. Each tab holds an empty placeholder; one stage (a
/// navigation controller whose bar shows the page's top bar, and whose root
/// page holds the web view) sits over the selected placeholder, under the
/// tab bar and the sidebar. A tab tap only
/// moves the selection and sends a `tab` intent: the web view never moves,
/// and the page draws the new tab in place. The selection follows the tab of
/// each state.
@MainActor
final class ChromeTabController: UITabBarController, UITabBarControllerDelegate {
  /// The narrowest window whose sidebar tiles beside the content and starts
  /// open. A landscape window this wide still leaves the page about 720 pt.
  /// A narrower window, such as an 11-inch iPad in portrait, shows only the
  /// tab bar until the toggle lays the sidebar over the content.
  private static let sidebarMinWidth: CGFloat = 1000

  /// Sends an intent to the page.
  var send: (ChromeIntent) -> Void = { _ in }
  /// Called when the window controls' reach into the page's top row changes.
  var onWindowControlsWidth: (CGFloat) -> Void = { _ in }
  /// Called when the iPad sidebar shows (`true`) or hides (`false`), and
  /// with `nil` when the window has no sidebar.
  var onSidebarVisible: (Bool?) -> Void = { _ in }

  private let webView: WKWebView
  /// The one page: it holds the web view for every tab.
  private let page = WebPageController()
  /// The navigation controller of the page. It stays in place for every tab.
  private let stage: UINavigationController
  /// The navigation controller whose bar shows the page's top bar.
  var navigation: UINavigationController { stage }
  /// The last value sent to `onWindowControlsWidth`.
  private var windowControlsWidth: CGFloat = 0
  /// The placeholder of every tab, by tab identifier.
  var placeholders: [String: TabPlaceholder] = [:]
  private var stagePins: [NSLayoutConstraint] = []
  private weak var pinnedTo: UIView?
  /// Set while the selection follows a state, so it sends no intent.
  private var following = false
  /// The tab to select, with a tap that waits for the page (at most 2 s).
  private var tabFollow = TabFollow()
  /// Counts taps, so the timeout of an earlier tap does nothing.
  private var taps = 0
  /// The last state's reasons to hide the tab bar.
  private var hidesForState = false
  private var hidesForKeyboard = false
  /// The screen shows no tab bar (Settings). A phone hides its bar or rail;
  /// the iPad keeps its sidebar and top tab bar.
  private var hidesForScreen = false
  /// Whether the page shows its shell, so a tap on a tab moves to it. The
  /// iPad sidebar stays tappable while the tab bar is hidden.
  private var showsShell = false
  /// Set until the first shell state. The bars hold their space from the
  /// start, so the page loads with the safe area of the shell; the bottom
  /// capsule stays transparent meanwhile.
  private var launching = true
  /// The form of the bottom chrome, resolved on every layout.
  private var form: BottomForm = .bar
  /// The tab bar of the `bar` form. The system tab bar shows in the others.
  private lazy var standalone = StandaloneTabBar { [weak self] tab in
    self?.selectFromStandalone(tab)
  }
  private let plus = PlusChrome()
  /// The iPad sidebar's group of pinned notes. Each child's identifier is
  /// `pinned:` and the note's path.
  lazy var pinnedGroup = UITabGroup(
    title: "Pinned notes", image: nil, identifier: SidebarRow.pinnedGroup, children: []
  ) { [pinnedPlaceholder] _ in pinnedPlaceholder }
  /// The placeholder on screen while a pinned row is selected: the tab bar
  /// controller shows the group's view controller, not the row's.
  let pinnedPlaceholder = TabPlaceholder()
  let footer = SidebarFooter()
  /// What the last state's sidebar shows.
  var sidebarState: SidebarState?
  /// Set once the user shows or hides the sidebar: the default for the
  /// window width no longer applies.
  var userToggledSidebar = false
  /// Set while the shell itself shows or hides the sidebar.
  var settingSidebar = false
  /// Whether the sidebar shows, as last reported.
  var reportedSidebarVisible: Bool?
  /// The history entry of the last state, which `plus` intents echo.
  private var entryId: Int?
  /// Where the history of the last state can move.
  private var history: HistoryState?

  init(webView: WKWebView) {
    self.webView = webView
    stage = UINavigationController(rootViewController: page)
    super.init(nibName: nil, bundle: nil)
    delegate = self
    sidebar.delegate = self
    sidebar.bottomBarView = footer
    let main = ChromeTab.allCases.map {
      let tab = makeTab(identifier: $0.rawValue, title: $0.title, image: $0.image)
      // A fixed tab leaves the sidebar without an Edit button.
      tab.preferredPlacement = .fixed
      return tab
    }
    // A phone has no sidebar. The iPhone Duo's rail shows every tab, hidden
    // or not, so a phone gets the three tabs alone.
    tabs = UIDevice.current.userInterfaceIdiom == .pad ? makeSidebarTabs { main } : main
    view.tintColor = Self.accent
    stage.view.tintColor = Self.accent
    // The page scrolls inside its own elements, so the edge effect of the web
    // view's scroll view would only draw a band at the top.
    if #available(iOS 26, *) {
      webView.scrollView.topEdgeEffect.isHidden = true
    }
    // The launch look is the shell's: the iPad tab bar shows at once. A phone
    // shows the standalone capsule instead.
    isTabBarHidden = UIDevice.current.userInterfaceIdiom != .pad
    page.attach(webView)
    plus.send = { [weak self] command in self?.sendPlus(command) }
    standalone.bar.isHidden = true
    standalone.bar.alpha = 0
    registerForTraitChanges([UITraitHorizontalSizeClass.self]) {
      (self: Self, _: UITraitCollection) in
      self.updateTabBarHidden()
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    addChild(stage)
    stage.view.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stage.view)
    stage.didMove(toParent: self)
  }

  override func viewWillTransition(
    to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator
  ) {
    super.viewWillTransition(to: size, with: coordinator)
    updateMode(width: size.width)
  }

  override func viewWillLayoutSubviews() {
    updateMode(width: view.bounds.width)
    super.viewWillLayoutSubviews()
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    // The system lays its tab bar out as a vertical rail on an iPhone Duo, and
    // keeps that frame while the bar is hidden.
    let next: BottomForm =
      traitCollection.userInterfaceIdiom == .pad && traitCollection.horizontalSizeClass == .regular
      ? .pad : tabBar.frame.height > tabBar.frame.width ? .rail : .bar
    if next != form {
      form = next
      updateTabBarHidden()
    }
    layoutBottomChrome()
    placeStage()
    let width = measureWindowControls()
    if width != windowControlsWidth {
      windowControlsWidth = width
      onWindowControlsWidth(width)
    }
  }

  /// How far a window's controls reach past the leading safe area of the
  /// page. The safe area leaves the controls out. A window as large as the
  /// screen has no controls; its corner insets come from the display's round
  /// corners.
  private func measureWindowControls() -> CGFloat {
    guard #available(iOS 26, *), let window = view.window,
      window.bounds.size != window.screen.bounds.size
    else { return 0 }
    let page: UIView = stage.view
    let controls = window.edgeInsets(for: .safeArea(cornerAdaptation: .horizontal)).left
    let start = page.convert(CGPoint.zero, to: window).x + page.safeAreaInsets.left
    return max(0, controls - start)
  }

  /// Places the standalone tab bar and the `+` for the form, and gives the
  /// placeholders the standalone bar's height as a bottom inset.
  private func layoutBottomChrome() {
    let bounds = view.bounds
    let safe = view.safeAreaInsets
    var inset: CGFloat = 0
    switch form {
    case .bar:
      if standalone.bar.superview !== view {
        view.addSubview(standalone.bar)
      }
      view.bringSubviewToFront(standalone.bar)
      var capsule = standalone.layout(in: view, maxWidth: .infinity)
      // The `+` mirrors the capsule: as tall, on its center line, as far from the edge.
      let gap = bounds.maxY - capsule.maxY
      let plusMinX = bounds.maxX - safe.right - gap - capsule.height
      // The capsule shrinks when its natural width leaves no room for the `+`.
      let room = plusMinX - Self.capsulePlusGap - capsule.minX
      if capsule.width > room {
        capsule = standalone.layout(in: view, maxWidth: room)
      }
      if !standalone.bar.isHidden {
        inset = max(0, bounds.maxY - standalone.bar.frame.minY - safe.bottom)
      }
      plus.layout(
        in: view, center: CGPoint(x: plusMinX + capsule.height / 2, y: capsule.midY),
        size: capsule.height)
    case .rail:
      // The `+` sits above the rail's capsule, as wide as it.
      if let capsule = railCapsule() {
        plus.layout(
          in: view, center: CGPoint(x: capsule.midX, y: capsule.minY - 12 - capsule.width / 2),
          size: capsule.width)
      }
    case .pad:
      // Equal gaps to the right and bottom edges, clear of the safe area.
      let size: CGFloat = 56
      let margin = max(safe.right, safe.bottom) + 24
      plus.layout(
        in: view,
        center: CGPoint(x: bounds.maxX - margin - size / 2, y: bounds.maxY - margin - size / 2),
        size: size)
    }
    for placeholder in placeholders.values
    where placeholder.additionalSafeAreaInsets.bottom != inset {
      placeholder.additionalSafeAreaInsets.bottom = inset
    }
  }

  /// The smallest gap between the bottom capsule and the `+`.
  private static let capsulePlusGap: CGFloat = 12

  /// The system rail's glass capsule, which reaches 2pt past its tabs.
  private func railCapsule() -> CGRect? {
    let items = tabs.compactMap { $0.frame(in: view) }.reduce(CGRect.null) { $0.union($1) }
    return items.isNull ? nil : items.insetBy(dx: -2, dy: -2)
  }

  /// The app's purple.
  static let accent = UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 0x63 / 255, green: 0x66 / 255, blue: 0xF1 / 255, alpha: 1)
      : UIColor(red: 0x4F / 255, green: 0x46 / 255, blue: 0xE5 / 255, alpha: 1)
  }

  /// Gives a regular iPad window the sidebar. It shows beside the content
  /// in a window of at least `sidebarMinWidth`, and over it, hidden until
  /// the toggle shows it, in a narrower one. A user's toggle wins over that
  /// default for the rest of the window's life.
  private func updateMode(width: CGFloat) {
    let regularPad =
      traitCollection.userInterfaceIdiom == .pad && traitCollection.horizontalSizeClass == .regular
    let next: UITabBarController.Mode = regularPad ? .tabSidebar : .tabBar
    if mode != next {
      mode = next
    }
    let wide = width >= Self.sidebarMinWidth
    let layout: UITabBarController.Sidebar.Layout = wide ? .tile : .overlap
    if sidebar.preferredLayout != layout {
      sidebar.preferredLayout = layout
    }
    if regularPad, !userToggledSidebar, sidebar.isHidden == wide {
      settingSidebar = true
      sidebar.isHidden = !wide
      settingSidebar = false
    }
    reportSidebarVisible()
  }

  /// The tab the last state shows.
  var shownTab: ChromeTab? { tabFollow.stateTab }

  override var keyCommands: [UIKeyCommand]? {
    guard mode == .tabSidebar else { return nil }
    let command = { (title: String, input: String, flags: UIKeyModifierFlags, id: String) in
      UIKeyCommand(
        title: title, action: #selector(self.runKeyCommand(_:)), input: input,
        modifierFlags: flags, propertyList: id)
    }
    return [
      command("Daily Notes", "d", .command, ChromeTab.daily.rawValue),
      command("All Notes", "a", [.command, .shift], ChromeTab.all.rawValue),
      command("Tasks", "t", .command, ChromeTab.tasks.rawValue),
      command("Chat", "j", .command, SidebarRow.chat),
      command("Search", "k", .command, "search"),
      command("Settings", ",", .command, "settings"),
      command("Toggle Sidebar", "\\", .command, "sidebar"),
      command("Back", "[", .command, "back"),
      command("Forward", "]", .command, "forward"),
    ]
  }

  @objc private func runKeyCommand(_ command: UIKeyCommand) {
    guard let id = command.propertyList as? String else { return }
    switch id {
    case "settings":
      send(.sidebar(.init(command: .settings)))
    case "search":
      send(.sidebar(.init(command: .search)))
    case SidebarRow.chat:
      send(.sidebar(.init(command: .chat)))
    case "back", "forward":
      guard let entryId, let history,
        id == "back" ? history.back : history.forward
      else { return }
      send(.history(.init(entryId: entryId, direction: id == "forward" ? .forward : .back)))
    case "sidebar":
      userToggledSidebar = true
      sidebar.isHidden.toggle()
    default:
      if let tab = tab(for: id), tabBarController(self, shouldSelectTab: tab) {
        selectedTab = tab
        placeStage()
      }
    }
  }

  private var selectedPlaceholder: TabPlaceholder? {
    selectedTab?.parent === pinnedGroup
      ? pinnedPlaceholder : selectedTab?.viewController as? TabPlaceholder
  }

  /// Puts the stage right above the view that holds the selected
  /// placeholder (so under the tab bar and the sidebar), over the
  /// placeholder's frame, with the placeholder's safe area.
  func placeStage() {
    guard let placeholder = selectedPlaceholder, placeholder.isViewLoaded,
      placeholder.view.window != nil
    else { return }
    var holder: UIView = placeholder.view
    while let parent = holder.superview, parent !== view {
      holder = parent
    }
    guard holder.superview === view else { return }
    if let stageIndex = view.subviews.firstIndex(of: stage.view),
      let holderIndex = view.subviews.firstIndex(of: holder), stageIndex != holderIndex + 1
    {
      view.insertSubview(stage.view, aboveSubview: holder)
    }
    if pinnedTo !== placeholder.view || !stagePins.allSatisfy(\.isActive) {
      NSLayoutConstraint.deactivate(stagePins)
      stagePins = [
        stage.view.leadingAnchor.constraint(equalTo: placeholder.view.leadingAnchor),
        stage.view.trailingAnchor.constraint(equalTo: placeholder.view.trailingAnchor),
        stage.view.topAnchor.constraint(equalTo: placeholder.view.topAnchor),
        stage.view.bottomAnchor.constraint(equalTo: placeholder.view.bottomAnchor),
      ]
      NSLayoutConstraint.activate(stagePins)
      pinnedTo = placeholder.view
    }
    syncSafeArea(with: placeholder)
  }

  /// Gives the stage the safe area of the placeholder: the tab bar and the
  /// sidebar inset the placeholder, but not a sibling view of it.
  private func syncSafeArea(with placeholder: TabPlaceholder) {
    guard placeholder === selectedPlaceholder, let parent = stage.view.superview else { return }
    // The insets the stage gets from its parent alone.
    let safe = parent.bounds.inset(by: parent.safeAreaInsets)
    let frame = stage.view.frame
    let natural = UIEdgeInsets(
      top: max(0, safe.minY - frame.minY), left: max(0, safe.minX - frame.minX),
      bottom: max(0, frame.maxY - safe.maxY), right: max(0, frame.maxX - safe.maxX))
    let want = placeholder.view.safeAreaInsets
    let extra = UIEdgeInsets(
      top: max(0, want.top - natural.top), left: max(0, want.left - natural.left),
      bottom: max(0, want.bottom - natural.bottom), right: max(0, want.right - natural.right))
    if extra != stage.additionalSafeAreaInsets {
      stage.additionalSafeAreaInsets = extra
      // The page keeps its old top inset after a sidebar toggle unless it
      // lays out again on the next run loop.
      DispatchQueue.main.async { [weak self] in
        self?.page.view.setNeedsLayout()
        self?.page.view.layoutIfNeeded()
      }
    }
  }

  /// A tab whose content is an empty placeholder, which the stage covers
  /// while the tab is selected.
  func makeTab(identifier: String, title: String, image: UIImage?) -> UITab {
    let placeholder = placeholders[identifier] ?? TabPlaceholder()
    placeholder.onLayout = { [weak self, weak placeholder] in
      guard let self, let placeholder, placeholder === self.selectedPlaceholder else { return }
      self.placeStage()
    }
    placeholders[identifier] = placeholder
    return UITab(title: title, image: image, identifier: identifier) { _ in
      placeholder
    }
  }

  /// Follows a state: selects its tab, holds the web view in its page, shows
  /// its `+`, and hides the bars while a web drawer is up, or while the
  /// keyboard is up and the bar sits at the bottom.
  func apply(_ state: ChromeState) {
    updateSidebar(state.sidebar)
    if let tab = tabFollow.state(state.tab) {
      follow(tab)
    }
    showsShell = state.chrome != .none
    if launching, showsShell {
      launching = false
      UIView.animate(withDuration: 0.2) { self.standalone.bar.alpha = 1 }
    }
    hidesForState = !showsShell || state.modal || state.fullscreen
    hidesForKeyboard = state.keyboardVisible
    hidesForScreen = state.hidesTabBar
    plus.update(state.plus)
    entryId = state.entryId
    history = state.history
    updateTabBarHidden()
  }

  /// Only the `bar` form sits where the keyboard rises: the rail stands beside
  /// it, and the iPad bar sits at the top. The `+` hides with the keyboard in
  /// every form.
  private func updateTabBarHidden() {
    let hidden =
      hidesForState || (hidesForScreen && form != .pad) || (hidesForKeyboard && form == .bar)
    let systemHidden = hidden || form == .bar
    if systemHidden != isTabBarHidden {
      // The rail's tabs reach their place only when the animation ends.
      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak self] in self?.view.setNeedsLayout() }
      setTabBarHidden(systemHidden, animated: true)
      CATransaction.commit()
    }
    let standaloneHidden = hidden || form != .bar
    if standaloneHidden != standalone.bar.isHidden {
      standalone.bar.isHidden = standaloneHidden
      view.setNeedsLayout()
    }
    plus.setHidden(hidesForState || hidesForKeyboard)
  }

  private func sendPlus(_ command: PlusCommand) {
    guard let entryId else { return }
    send(.plus(.init(entryId: entryId, command: command)))
  }

  /// Selects the tab the page shows, or, while the sidebar shows, the
  /// sidebar row of its state. Chat is in the top tab bar too, so its row
  /// is selected whenever the tab bar is on top.
  func follow(_ chromeTab: ChromeTab) {
    standalone.select(chromeTab)
    let selection = sidebarState?.selection
    let row =
      sidebarVisible || (mode == .tabSidebar && selection == SidebarRow.chat)
      ? selection ?? chromeTab.rawValue : chromeTab.rawValue
    if let tab = tab(for: row) ?? tab(for: chromeTab.rawValue), selectedTab !== tab {
      following = true
      selectedTab = tab
      following = false
      placeStage()
    }
  }

  /// A new document: back to the launch look.
  func reset() {
    tabFollow = TabFollow()
    hidesForState = false
    hidesForKeyboard = false
    hidesForScreen = false
    showsShell = false
    entryId = nil
    history = nil
    launching = true
    standalone.bar.alpha = 0
    updateTabBarHidden()
    plus.update(nil)
    updateSidebar(nil)
  }

  /// A tap on the standalone tab bar runs like a tap on the system one.
  private func selectFromStandalone(_ chromeTab: ChromeTab) {
    guard let tab = tabs.first(where: { $0.identifier == chromeTab.rawValue }) else { return }
    if tabBarController(self, shouldSelectTab: tab) {
      selectedTab = tab
      placeStage()
    } else if let shown = (selectedTab?.identifier).flatMap(ChromeTab.init(rawValue:)) {
      standalone.select(shown)
    }
  }

  func tabBarController(_ tabBarController: UITabBarController, shouldSelectTab tab: UITab) -> Bool
  {
    guard !following else { return true }
    guard showsShell else { return false }
    guard let next = ChromeTab(rawValue: tab.identifier) else {
      // The page opens the row's screen; its state selects the row.
      if let intent = SidebarRow.intent(for: tab) {
        send(.sidebar(.init(command: intent)))
        closeOverlappingSidebar()
      }
      return false
    }
    send(.tab(.init(tab: next)))
    if tab !== selectedTab {
      tabFollow.tap(next)
      taps += 1
      let tap = taps
      // The page did not show the tapped tab in 2 s: follow the tab it shows.
      DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
        guard let self, self.taps == tap, let tab = self.tabFollow.timeOut(next) else { return }
        self.follow(tab)
      }
    }
    return true
  }

  func tabBarController(
    _ tabBarController: UITabBarController, didSelectTab selectedTab: UITab, previousTab: UITab?
  ) {
    placeStage()
  }
}

/// The empty content of one tab. Its frame and safe area tell where the
/// stage goes.
@MainActor
final class TabPlaceholder: UIViewController {
  /// Called when the frame or the safe area changes.
  var onLayout: () -> Void = {}

  override func loadView() {
    let view = UIView()
    view.backgroundColor = .clear
    self.view = view
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    onLayout()
  }

  override func viewSafeAreaInsetsDidChange() {
    super.viewSafeAreaInsetsDidChange()
    onLayout()
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    onLayout()
  }
}

/// Where the shell draws the tab capsule and the `+`.
private enum BottomForm {
  /// The iPhone: the standalone capsule at the bottom-leading edge, the `+` on
  /// its row at the trailing edge.
  case bar
  /// The iPhone Duo: the system's vertical tab rail at the trailing edge, the
  /// `+` above it.
  case rail
  /// The iPad: the system's tab bar at the top, the `+` in the bottom-right
  /// corner.
  case pad
}

extension ChromeTab {
  var title: String {
    switch self {
    case .daily: "Daily"
    case .all: "All"
    case .tasks: "Tasks"
    }
  }

  var image: UIImage? {
    switch self {
    case .daily: UIImage(systemName: "square.and.pencil")
    case .all: UIImage(systemName: "doc.on.doc")
    case .tasks: Self.outlineSymbol("checkmark.circle")
    }
  }

  /// A template image of a symbol at the tab bar's 23 pt symbol size. The tab
  /// bar shows a symbol's `.fill` variant, but shows a bitmap as it is.
  private static func outlineSymbol(_ name: String) -> UIImage? {
    let configuration = UIImage.SymbolConfiguration(pointSize: 23)
    guard
      let symbol = UIImage(systemName: name, variableValue: 1, configuration: configuration)
    else { return nil }
    let bitmap = UIGraphicsImageRenderer(size: symbol.size).image { _ in
      symbol.draw(at: .zero)
    }
    return bitmap.withRenderingMode(.alwaysTemplate)
  }
}
