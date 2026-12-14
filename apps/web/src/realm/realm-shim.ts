/**
 * Lets main-realm code drive the DOM of same-origin portal windows (note
 * windows rendered from this heap): `instanceof` across realms, observers
 * created in the target's realm, custom elements from the main registry, and
 * rAF and timers that keep running on a visible window while main is hidden.
 */

type AnyFunction = (...args: never[]) => unknown

/**
 * A window with its globals, as `window` and `Document.defaultView` type it.
 */
type HostWindow = Window & typeof globalThis

const portals = new Set<Window>()

const ordinaryHasInstance = Function.prototype[Symbol.hasInstance]

/**
 * What a fallback of the shim did for a caller.
 */
export type RealmShimHitKind = 'instanceof' | 'observer' | 'schedule' | 'custom-element'

const MAX_TRACKED_CALLERS = 500
const MAX_STACK_SAMPLES = 50

const hits = new Map<string, number>()
const samplesPerKey = new Map<string, number>()

/**
 * The first frame of the current stack outside this module, as `function (file:line)`.
 */
function callerFrame(): string {
  const frames = (new Error('realm shim caller').stack ?? '').split('\n').map((line) => line.trim())
  const frame = frames.find(
    (line, index) => index > 0 && line !== '' && !line.includes('realm-shim'),
  )
  if (frame === undefined) {
    return 'unknown'
  }
  return frame
    .replace(/^at /, '')
    .replaceAll(/\?v=[0-9a-f]+/g, '')
    .replaceAll(/https?:\/\/[^/]+/g, '')
}

function recordHit(kind: RealmShimHitKind, detail: string): void {
  const base = `${kind} ${detail}`
  const sampled = samplesPerKey.get(base) ?? 0
  let key = `${base} @ (unsampled)`
  if (sampled < MAX_STACK_SAMPLES && hits.size < MAX_TRACKED_CALLERS) {
    samplesPerKey.set(base, sampled + 1)
    key = `${base} @ ${callerFrame()}`
  }
  hits.set(key, (hits.get(key) ?? 0) + 1)
}

/**
 * How often each fallback of the shim ran, keyed by kind, detail, and the
 * calling frame. Only the first calls of each kind and detail record their
 * caller; later calls count under `(unsampled)`.
 */
export function getRealmShimStats(): Record<string, number> {
  return Object.fromEntries([...hits].sort((a, b) => b[1] - a[1]))
}

/**
 * How many portal windows are registered.
 */
export function countPortalWindows(): number {
  return portals.size
}

const EXTRA_INTERFACES = new Set([
  'AbstractRange',
  'Blob',
  'CSSStyleDeclaration',
  'DataTransfer',
  'DOMRect',
  'DOMRectReadOnly',
  'File',
  'FileList',
  'HTMLCollection',
  'NodeList',
  'Selection',
  'StyleSheet',
])

function isFunction(value: unknown): value is AnyFunction {
  return typeof value === 'function'
}

function isDomInterface(host: HostWindow, name: string): boolean {
  const value: unknown = Reflect.get(host, name)
  if (!isFunction(value)) {
    return false
  }
  const prototype: unknown = value.prototype
  return (
    prototype === host.EventTarget.prototype ||
    prototype instanceof host.EventTarget ||
    prototype === host.Event.prototype ||
    prototype instanceof host.Event ||
    prototype === host.Error.prototype ||
    prototype instanceof host.Error ||
    EXTRA_INTERFACES.has(name)
  )
}

/**
 * Make `value instanceof Ctor` true for an object of a portal window's realm
 * whose own `Ctor` matches, for every DOM interface and error class of
 * `host`. Subclasses keep the ordinary check.
 */
function patchInstanceof(host: HostWindow): void {
  for (const name of Object.getOwnPropertyNames(host)) {
    // Interface names are capitalized. Reading some other globals logs a
    // deprecation warning (WebKit's `styleMedia`).
    if (!/^[A-Z]/.test(name)) {
      continue
    }
    const ctor: unknown = Reflect.get(host, name)
    if (!isFunction(ctor) || !isDomInterface(host, name)) {
      continue
    }
    Object.defineProperty(ctor, Symbol.hasInstance, {
      configurable: true,
      value(this: AnyFunction, value: unknown): boolean {
        if (ordinaryHasInstance.call(this, value)) {
          return true
        }
        if (this !== ctor || typeof value !== 'object' || value === null) {
          return false
        }
        for (const portal of portals) {
          const own: unknown = Reflect.get(portal, name)
          if (isFunction(own) && ordinaryHasInstance.call(own, value)) {
            recordHit('instanceof', name)
            return true
          }
        }
        return false
      },
    })
  }
}

interface Observer {
  observe(target: Element, options?: ResizeObserverOptions): void
  unobserve(target: Element): void
  disconnect(): void
}

/**
 * One observer per window: the observer of a target is one of the target's
 * own window.
 */
class RealmObservers<O extends Observer> {
  readonly #host: HostWindow
  readonly #name: string
  readonly #create: (realm: HostWindow) => O
  readonly #observers = new Map<Window, O>()

  constructor(host: HostWindow, name: string, create: (realm: HostWindow) => O) {
    this.#host = host
    this.#name = name
    this.#create = create
  }

  for(target: Node): O {
    const realm = target.ownerDocument?.defaultView ?? this.#host
    let observer = this.#observers.get(realm)
    if (observer === undefined) {
      if (realm !== this.#host) {
        recordHit('observer', this.#name)
      }
      observer = this.#create(realm)
      this.#observers.set(realm, observer)
    }
    return observer
  }

  existing(target: Node): O | undefined {
    return this.#observers.get(target.ownerDocument?.defaultView ?? this.#host)
  }

  values(): O[] {
    return [...this.#observers.values()]
  }

  disconnect(): void {
    for (const observer of this.#observers.values()) {
      observer.disconnect()
    }
    this.#observers.clear()
  }
}

function createRoutedResizeObserver(host: HostWindow): typeof ResizeObserver {
  const Native = host.ResizeObserver
  return class RoutedResizeObserver implements ResizeObserver {
    readonly #observers: RealmObservers<ResizeObserver>

    constructor(callback: ResizeObserverCallback) {
      this.#observers = new RealmObservers(host, 'ResizeObserver', (realm) => {
        const RealmObserver = realm === host ? Native : realm.ResizeObserver
        return new RealmObserver((entries) => callback(entries, this))
      })
    }

    observe(target: Element, options?: ResizeObserverOptions): void {
      this.#observers.for(target).observe(target, options)
    }

    unobserve(target: Element): void {
      this.#observers.existing(target)?.unobserve(target)
    }

    disconnect(): void {
      this.#observers.disconnect()
    }
  }
}

function createRoutedIntersectionObserver(host: HostWindow): typeof IntersectionObserver {
  const Native = host.IntersectionObserver
  return class RoutedIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null
    readonly rootMargin: string
    readonly scrollMargin: string
    readonly thresholds: readonly number[]
    readonly #observers: RealmObservers<IntersectionObserver>

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      this.root = options?.root ?? null
      this.rootMargin = options?.rootMargin ?? '0px'
      this.scrollMargin = options?.scrollMargin ?? '0px'
      const threshold = options?.threshold ?? 0
      this.thresholds = typeof threshold === 'number' ? [threshold] : threshold
      this.#observers = new RealmObservers(host, 'IntersectionObserver', (realm) => {
        const RealmObserver = realm === host ? Native : realm.IntersectionObserver
        return new RealmObserver((entries) => callback(entries, this), options)
      })
    }

    observe(target: Element): void {
      this.#observers.for(this.root ?? target).observe(target)
    }

    unobserve(target: Element): void {
      this.#observers.existing(this.root ?? target)?.unobserve(target)
    }

    disconnect(): void {
      this.#observers.disconnect()
    }

    takeRecords(): IntersectionObserverEntry[] {
      return this.#observers.values().flatMap((observer) => observer.takeRecords())
    }
  }
}

type ScheduledKind = 'frame' | 'timeout' | 'interval'

interface Scheduled {
  kind: ScheduledKind
  realm: Window
  nativeId: number
  /**
   * Runs the callback; a frame passes its timestamp.
   */
  run: (time: number) => void
  delay: number
  dueAt: number
}

/**
 * Whether a window's own scheduling runs at full speed.
 */
export type VisibilityPredicate = (realm: Window) => boolean

/**
 * Whether `realm` is open and its document is visible.
 */
export function isDocumentVisible(realm: Window): boolean {
  return !realm.closed && realm.document.visibilityState === 'visible'
}

/**
 * The rAF and timer functions of `host`, scheduled on `host` while it is
 * visible, else on a visible portal window. Ids are this scheduler's own.
 */
export class RealmScheduler {
  readonly #host: Window
  readonly #isVisible: VisibilityPredicate
  readonly #native: {
    requestAnimationFrame: Window['requestAnimationFrame']
    cancelAnimationFrame: Window['cancelAnimationFrame']
    setTimeout: Window['setTimeout']
    clearTimeout: Window['clearTimeout']
    setInterval: Window['setInterval']
    clearInterval: Window['clearInterval']
  }
  readonly #scheduled = new Map<number, Scheduled>()
  #nextId = 1

  constructor(host: Window, isVisible: VisibilityPredicate) {
    this.#host = host
    this.#isVisible = isVisible
    this.#native = {
      requestAnimationFrame: host.requestAnimationFrame.bind(host),
      cancelAnimationFrame: host.cancelAnimationFrame.bind(host),
      setTimeout: host.setTimeout.bind(host),
      clearTimeout: host.clearTimeout.bind(host),
      setInterval: host.setInterval.bind(host),
      clearInterval: host.clearInterval.bind(host),
    }
  }

  readonly requestAnimationFrame = (callback: FrameRequestCallback): number => {
    return this.#schedule('frame', callback, 0)
  }

  readonly cancelAnimationFrame = (id: number): void => {
    this.#cancel(id)
  }

  readonly setTimeout = (handler: TimerHandler, delay = 0, ...args: unknown[]): number => {
    return this.#schedule('timeout', toCallback(handler, args), delay)
  }

  readonly clearTimeout = (id: number | undefined): void => {
    if (id !== undefined) this.#cancel(id)
  }

  readonly setInterval = (handler: TimerHandler, delay = 0, ...args: unknown[]): number => {
    return this.#schedule('interval', toCallback(handler, args), delay)
  }

  readonly clearInterval = (id: number | undefined): void => {
    if (id !== undefined) this.#cancel(id)
  }

  /**
   * Move what is scheduled on `realm` to the window that runs scheduling now.
   * Call it before `realm` closes.
   */
  rearm(realm: Window): void {
    for (const [id, scheduled] of this.#scheduled) {
      if (scheduled.realm === realm) {
        this.#cancelNative(scheduled)
        this.#arm(id, scheduled)
      }
    }
  }

  #target(): Window {
    if (this.#isVisible(this.#host)) {
      return this.#host
    }
    for (const portal of portals) {
      if (this.#isVisible(portal)) {
        return portal
      }
    }
    return this.#host
  }

  #schedule(kind: ScheduledKind, run: (time: number) => void, delay: number): number {
    const id = this.#nextId
    this.#nextId += 1
    const scheduled: Scheduled = {
      kind,
      realm: this.#host,
      nativeId: 0,
      run,
      delay: Math.max(0, delay),
      dueAt: 0,
    }
    scheduled.dueAt = this.#host.performance.now() + scheduled.delay
    this.#arm(id, scheduled)
    return id
  }

  #arm(id: number, scheduled: Scheduled): void {
    const realm = this.#target()
    if (realm !== this.#host) {
      recordHit('schedule', scheduled.kind)
    }
    scheduled.realm = realm
    this.#scheduled.set(id, scheduled)
    const native = realm === this.#host ? this.#native : realm
    if (scheduled.kind === 'frame') {
      const offset = realm.performance.timeOrigin - this.#host.performance.timeOrigin
      scheduled.nativeId = native.requestAnimationFrame((time) => {
        this.#scheduled.delete(id)
        scheduled.run(time + offset)
      })
      return
    }
    const remaining = Math.max(0, scheduled.dueAt - this.#host.performance.now())
    scheduled.nativeId = native.setTimeout(() => {
      if (scheduled.kind === 'interval') {
        scheduled.dueAt = this.#host.performance.now() + scheduled.delay
        this.#arm(id, scheduled)
      } else {
        this.#scheduled.delete(id)
      }
      scheduled.run(0)
    }, remaining)
  }

  #cancel(id: number): void {
    const scheduled = this.#scheduled.get(id)
    if (scheduled !== undefined) {
      this.#scheduled.delete(id)
      this.#cancelNative(scheduled)
    }
  }

  #cancelNative(scheduled: Scheduled): void {
    if (scheduled.realm.closed) {
      return
    }
    const native = scheduled.realm === this.#host ? this.#native : scheduled.realm
    if (scheduled.kind === 'frame') {
      native.cancelAnimationFrame(scheduled.nativeId)
    } else {
      native.clearTimeout(scheduled.nativeId)
    }
  }
}

function toCallback(handler: TimerHandler, args: unknown[]): () => void {
  if (typeof handler === 'string') {
    throw new TypeError('string timer handlers are not supported')
  }
  return () => {
    Reflect.apply(handler, undefined, args)
  }
}

let scheduler: RealmScheduler | null = null

/**
 * Install the shim on `host`, the main window. Call it before any library
 * caches the scheduling functions. Scheduling runs on the first window that
 * `isVisible` accepts: `host`, else a portal window.
 */
export function installRealmShim(host: HostWindow, isVisible: VisibilityPredicate): void {
  patchInstanceof(host)
  const routed = new RealmScheduler(host, isVisible)
  scheduler = routed
  Object.assign(host, {
    ResizeObserver: createRoutedResizeObserver(host),
    IntersectionObserver: createRoutedIntersectionObserver(host),
    requestAnimationFrame: routed.requestAnimationFrame,
    cancelAnimationFrame: routed.cancelAnimationFrame,
    setTimeout: routed.setTimeout,
    clearTimeout: routed.clearTimeout,
    setInterval: routed.setInterval,
    clearInterval: routed.clearInterval,
  })
}

/**
 * Let the shim treat `portal`, a same-origin window whose DOM main-realm
 * code renders into, as part of the app until the returned function runs.
 * Custom elements that `portal`'s document creates come from the main
 * registry.
 */
export function registerPortalWindow(portal: Window, host: Window = window): () => void {
  portals.add(portal)
  const doc = portal.document
  const ownCreateElement = doc.createElement.bind(doc)
  Object.defineProperty(doc, 'createElement', {
    configurable: true,
    value: (tagName: string, options?: ElementCreationOptions): HTMLElement => {
      const name = tagName.toLowerCase()
      if (name.includes('-') && host.customElements.get(name) !== undefined) {
        recordHit('custom-element', name)
        return host.document.createElement(tagName, options)
      }
      return ownCreateElement(tagName, options)
    },
  })
  return () => {
    portals.delete(portal)
    scheduler?.rearm(portal)
    if (!portal.closed) {
      Reflect.deleteProperty(doc, 'createElement')
    }
  }
}
