import type { Unlisten } from '@reflect/core'
import {
  createNavigationService,
  type NavigateOptions,
  type NavigationPosition,
  type NavigationService,
  type NavigationState,
  type ScrollPosition,
  type SelectionPosition,
} from '../navigation/navigation-service.ts'
import type { Route, Section } from '../navigation/route.ts'

export interface TestNavigationServiceOptions {
  /**
   * The route the history starts on; defaults to today.
   */
  initialRoute?: Route
}

/**

 * One `navigate` call as the caller made it (before route normalization).

 */
export interface TestNavigateCall {
  route: Route
  options: NavigateOptions | undefined
}

export interface TestNavigationService extends NavigationService {
  /**
   * Every `navigate` call, in order.
   */
  navigations(): readonly TestNavigateCall[]
}

class TestNavigationServiceImpl implements TestNavigationService {
  readonly #inner: NavigationService
  readonly #calls: TestNavigateCall[] = []

  constructor(inner: NavigationService) {
    this.#inner = inner
  }

  readonly get = (): NavigationState => this.#inner.get()

  readonly subscribe = (listener: VoidFunction): Unlisten => this.#inner.subscribe(listener)

  navigate(route: Route, navigateOptions?: NavigateOptions): void {
    this.#calls.push({ route, options: navigateOptions })
    this.#inner.navigate(route, navigateOptions)
  }

  selectSection(section: Section, navigateOptions?: NavigateOptions): void {
    this.#inner.selectSection(section, navigateOptions)
  }

  back(): void {
    this.#inner.back()
  }

  forward(): void {
    this.#inner.forward()
  }

  navigationRevision(): number {
    return this.#inner.navigationRevision()
  }

  saveScrollState(position: ScrollPosition, at?: NavigationPosition): void {
    this.#inner.saveScrollState(position, at)
  }

  clearScrollState(at?: NavigationPosition): void {
    this.#inner.clearScrollState(at)
  }

  savedScroll(at?: NavigationPosition): ScrollPosition | null {
    return this.#inner.savedScroll(at)
  }

  saveSelection(selection: SelectionPosition, at?: NavigationPosition): void {
    this.#inner.saveSelection(selection, at)
  }

  savedSelection(at?: NavigationPosition): SelectionPosition | null {
    return this.#inner.savedSelection(at)
  }

  noteMoved(from: string, to: string): void {
    this.#inner.noteMoved(from, to)
  }

  forgetNotes(isGone: (path: string) => boolean): void {
    this.#inner.forgetNotes(isGone)
  }

  reset(initialRoute?: Route, initialSection?: Section): void {
    this.#inner.reset(initialRoute, initialSection)
  }

  setChatSection(section: Section): void {
    this.#inner.setChatSection(section)
  }

  navigations(): readonly TestNavigateCall[] {
    return [...this.#calls]
  }
}

/**

 * The real {@link NavigationService}, recording each `navigate` call.

 */
export function createTestNavigationService(
  options?: TestNavigationServiceOptions,
): TestNavigationService {
  return new TestNavigationServiceImpl(
    createNavigationService({ initialRoute: options?.initialRoute }),
  )
}
