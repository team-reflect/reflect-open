import type { NavigationEntry, NavigationState } from './navigation-service.ts'
import { ROUTE_META, routeMeta, routesEqual, type Route, type Section } from './route.ts'

/**
 * `parked` is the tab layer while a card sits on another card: mounted, not shown.
 */
export type StackLayerRole = 'parked' | 'below' | 'current' | 'exiting'

/**
 * One mounted screen of a {@link StackLayer}.
 */
export interface StackScreen {
  readonly key: string
  /**
   * The history entry the screen shows.
   */
  readonly entry: NavigationEntry
  /**
   * False for the tab roots that stay mounted behind the shown one.
   */
  readonly shown: boolean
  /**
   * Whether the screen is the one on top.
   */
  readonly focused: boolean
}

export interface StackLayer {
  readonly key: string
  readonly role: StackLayerRole
  /**
   * True for a card, false for the tab layer.
   */
  readonly stacked: boolean
  /**
   * A card holds one screen. The tab layer holds the root screen of every
   * visited section.
   */
  readonly screens: readonly StackScreen[]
}

export type StackTransition =
  | { readonly kind: 'none' }
  | { readonly kind: 'push' }
  | { readonly kind: 'pop'; readonly exiting: NavigationEntry }

/**
 * The screens a shell that stacks cards over tab roots keeps mounted for one
 * navigation state, as layers from bottom to top.
 */
export interface ScreenStack {
  readonly state: NavigationState
  /**
   * The route Back reveals: the entry below, or the parent route at the
   * bottom of the history.
   */
  readonly below: Route
  readonly transition: StackTransition
  /**
   * The tab layer first, then the card below, the current card, and the
   * exiting card.
   */
  readonly layers: readonly StackLayer[]
  /**
   * The entry each visited section's root screen showed last.
   */
  readonly roots: Readonly<Partial<Record<Section, NavigationEntry>>>
  /**
   * True from a completed back-swipe until the entry it lands on arrives.
   */
  readonly poppedByGesture: boolean
}

const TABS_KEY = 'tabs'
const NO_TRANSITION: StackTransition = { kind: 'none' }

/**
 * Whether a route renders as a card pushed over a tab root: every route that
 * is not the root of its entry's section. Notes and the settings screens
 * have no section, and Chat is a card over All where Chat is no section.
 */
function isStacked(route: Route, section: Section): boolean {
  return ROUTE_META[route.kind].section !== section
}

/**
 * The mounted identity of a stacked route's screen: one screen per note path,
 * one Chat, one screen per settings page.
 */
function cardKey(route: Route): string {
  switch (route.kind) {
    case 'note':
      return `note:${route.path}`
    case 'chat':
      return 'chat'
    case 'settings':
      return `settings:${route.page}`
    case 'allNotes':
      return 'all'
    default:
      return 'daily'
  }
}

function layerKey(route: Route, section: Section): string {
  return isStacked(route, section) ? cardKey(route) : TABS_KEY
}

function findBelow(state: NavigationState): Route {
  return state.back?.route ?? routeMeta(state.route).parent(state.route)
}

/**
 * The animation an arrival deserves, V1 semantics: entering the note stack
 * slides in, leaving it slides out, moving within it follows history order,
 * and root-to-root moves (tab switches, date links) stay instant. Only a card
 * pushed onto the screen being left slides in; one that lands over any other
 * screen (the All tab returning to its open Chat or note, with All's list put
 * beneath it, or Back from another tab into a card) is a tab switch too, so
 * it appears in place. Likewise a card slides out only on the way back (a
 * history pop, or a move to the screen beneath it); a tab tap that leaves a
 * card for another tab's root is instant.
 */
function chooseTransition(from: ScreenStack, to: NavigationState): StackTransition {
  const left = from.state
  const below = findBelow(to)
  const fromStacked = isStacked(left.route, left.section)
  const toStacked = isStacked(to.route, to.section)
  const pop: StackTransition = { kind: 'pop', exiting: left }
  if (toStacked && !fromStacked) {
    return routesEqual(below, left.route) ? { kind: 'push' } : NO_TRANSITION
  }
  if (!toStacked && fromStacked) {
    return to.entryId < left.entryId || routesEqual(to.route, from.below) ? pop : NO_TRANSITION
  }
  if (toStacked && fromStacked) {
    // Note to note: entry ids grow monotonically, so a smaller id means the
    // arrival walked back down the history stack.
    return to.entryId > left.entryId ? { kind: 'push' } : pop
  }
  return NO_TRANSITION
}

/**
 * The entry of the screen under a card at the bottom of the history. No
 * history entry lies there, so it shares no id and no arrival with one.
 */
function createParentEntry(route: Route, section: Section): NavigationEntry {
  return {
    route,
    entryId: -1,
    arrivalSeq: -1,
    arrivalFocusEditor: false,
    arrivalReanchor: false,
    canBack: false,
    section,
  }
}

function buildCard(key: string, entry: NavigationEntry, role: StackLayerRole): StackLayer {
  const screen: StackScreen = { key, entry, shown: true, focused: role === 'current' }
  return { key, role, stacked: true, screens: [screen] }
}

function buildStack(
  state: NavigationState,
  transition: StackTransition,
  visited: ScreenStack['roots'],
): ScreenStack {
  const { route, section } = state
  const below = findBelow(state)
  const currentKey = layerKey(route, section)
  const belowKey = currentKey === TABS_KEY ? null : layerKey(below, section)
  const belowEntry = state.back ?? createParentEntry(below, section)

  const tabsRole: StackLayerRole =
    currentKey === TABS_KEY ? 'current' : belowKey === TABS_KEY ? 'below' : 'parked'
  const tabsEntry = tabsRole === 'current' ? state : tabsRole === 'below' ? belowEntry : null
  const roots = tabsEntry === null ? visited : { ...visited, [section]: tabsEntry }
  const tabs: StackLayer = {
    key: TABS_KEY,
    role: tabsRole,
    stacked: false,
    screens: Object.entries(roots).map(([key, entry]) => {
      const shown = tabsEntry !== null && key === section
      return { key, entry, shown, focused: shown && tabsRole === 'current' }
    }),
  }

  const layers = [tabs]
  if (belowKey !== null && belowKey !== TABS_KEY && belowKey !== currentKey) {
    layers.push(buildCard(belowKey, belowEntry, 'below'))
  }
  if (currentKey !== TABS_KEY) {
    layers.push(buildCard(currentKey, state, 'current'))
  }
  if (transition.kind === 'pop') {
    const key = cardKey(transition.exiting.route)
    if (key !== currentKey && key !== belowKey) {
      layers.push(buildCard(key, transition.exiting, 'exiting'))
    }
  }
  return { state, below, transition, layers, roots, poppedByGesture: false }
}

/**
 * The stack for the first navigation state a shell shows.
 */
export function startScreenStack(state: NavigationState): ScreenStack {
  return buildStack(state, NO_TRANSITION, {})
}

/**
 * The stack after the navigation state changed to `state`. A move to another
 * history entry starts the transition it deserves, unless a back-swipe
 * already moved the card off the screen. A change on the same entry keeps
 * the running transition.
 */
export function advanceScreenStack(stack: ScreenStack, state: NavigationState): ScreenStack {
  if (state.entryId === stack.state.entryId) {
    const { transition, roots, poppedByGesture } = stack
    return { ...buildStack(state, transition, roots), poppedByGesture }
  }
  const transition = stack.poppedByGesture ? NO_TRANSITION : chooseTransition(stack, state)
  return buildStack(state, transition, stack.roots)
}

/**
 * The stack after its transition finished: the exiting card is gone.
 */
export function settleScreenStack(stack: ScreenStack): ScreenStack {
  if (stack.transition.kind === 'none') {
    return stack
  }
  const { state, roots, poppedByGesture } = stack
  return { ...buildStack(state, NO_TRANSITION, roots), poppedByGesture }
}

/**
 * The stack after a back-swipe carried the current card off the screen: the
 * move to the next history entry does not animate.
 */
export function popScreenStackByGesture(stack: ScreenStack): ScreenStack {
  return { ...stack, poppedByGesture: true }
}
