import { describe, expect, it } from 'vitest'
import { createNavigationService, type NavigationService } from './navigation-service.ts'
import type { Route } from './route.ts'
import {
  advanceScreenStack,
  popScreenStackByGesture,
  settleScreenStack,
  startScreenStack,
  type ScreenStack,
} from './screen-stack.ts'

const NOTE_A: Route = { kind: 'note', path: 'notes/a.md' }
const NOTE_B: Route = { kind: 'note', path: 'notes/b.md' }

function setup(initialRoute: Route = { kind: 'today' }) {
  const navigation = createNavigationService({ initialRoute })
  const stack = startScreenStack(navigation.get())
  return { navigation, stack }
}

function advance(stack: ScreenStack, navigation: NavigationService): ScreenStack {
  return advanceScreenStack(stack, navigation.get())
}

/**
 * Each layer as `key:role`, with its screens as `key:entryId`, `+` when shown
 * and `*` when focused.
 */
function describeLayers(stack: ScreenStack): string[] {
  return stack.layers.map((layer) => {
    const screens = layer.screens.map((screen) => {
      const marks = `${screen.shown ? '+' : ''}${screen.focused ? '*' : ''}`
      return `${screen.key}:${screen.entry.entryId}${marks}`
    })
    return `${layer.key}:${layer.role} [${screens.join(' ')}]`
  })
}

describe('startScreenStack', () => {
  it('shows a tab root on the tab layer', () => {
    const { stack } = setup()
    expect(describeLayers(stack)).toEqual(['tabs:current [daily:0+*]'])
    expect(stack.transition).toEqual({ kind: 'none' })
    expect(stack.layers[0]!.stacked).toBe(false)
  })

  it('puts the parent route under a card at the bottom of the history', () => {
    const { stack } = setup(NOTE_A)
    expect(describeLayers(stack)).toEqual([
      'tabs:below [daily:-1+]',
      'note:notes/a.md:current [note:notes/a.md:0+*]',
    ])
    expect(stack.below).toEqual({ kind: 'today' })
    expect(stack.layers[1]!.stacked).toBe(true)
  })
})

describe('advanceScreenStack', () => {
  it('slides a card in over the tab root it was pushed from', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const pushed = advance(stack, navigation)
    expect(pushed.transition).toEqual({ kind: 'push' })
    expect(describeLayers(pushed)).toEqual([
      'tabs:below [daily:0+]',
      'note:notes/a.md:current [note:notes/a.md:1+*]',
    ])
  })

  it('parks the tab layer under a card on a card', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const first = advance(stack, navigation)
    navigation.navigate(NOTE_B)
    const second = advance(first, navigation)
    expect(second.transition).toEqual({ kind: 'push' })
    expect(describeLayers(second)).toEqual([
      'tabs:parked [daily:0]',
      'note:notes/a.md:below [note:notes/a.md:1+]',
      'note:notes/b.md:current [note:notes/b.md:2+*]',
    ])
  })

  it('slides the left card out on Back and drops it once settled', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const first = advance(stack, navigation)
    navigation.navigate(NOTE_B)
    const second = advance(first, navigation)
    navigation.back()
    const popped = advance(second, navigation)
    expect(popped.transition.kind).toBe('pop')
    expect(describeLayers(popped)).toEqual([
      'tabs:below [daily:0+]',
      'note:notes/a.md:current [note:notes/a.md:1+*]',
      'note:notes/b.md:exiting [note:notes/b.md:2+]',
    ])
    const settled = settleScreenStack(popped)
    expect(settled.transition).toEqual({ kind: 'none' })
    expect(describeLayers(settled)).toEqual([
      'tabs:below [daily:0+]',
      'note:notes/a.md:current [note:notes/a.md:1+*]',
    ])
    expect(settleScreenStack(settled)).toBe(settled)
  })

  it('slides the card out when its own tab closes it', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const pushed = advance(stack, navigation)
    navigation.selectSection('daily')
    const closed = advance(pushed, navigation)
    expect(closed.transition.kind).toBe('pop')
    expect(describeLayers(closed)).toEqual([
      'tabs:current [daily:2+*]',
      'note:notes/a.md:exiting [note:notes/a.md:1+]',
    ])
  })

  it('switches tabs in place and keeps the hidden root on its entry', () => {
    const { navigation, stack } = setup()
    navigation.selectSection('tasks')
    const tasks = advance(stack, navigation)
    expect(tasks.transition).toEqual({ kind: 'none' })
    expect(describeLayers(tasks)).toEqual(['tabs:current [daily:0 tasks:1+*]'])
    expect(tasks.layers[0]!.screens[0]!.entry).toBe(stack.layers[0]!.screens[0]!.entry)
  })

  it('leaves a card for another tab in place', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const pushed = advance(stack, navigation)
    navigation.selectSection('tasks')
    const tasks = advance(pushed, navigation)
    expect(tasks.transition).toEqual({ kind: 'none' })
    expect(describeLayers(tasks)).toEqual(['tabs:current [daily:0 tasks:2+*]'])
  })

  it('returns to a section on its open card in place, over the section root', () => {
    const { navigation, stack } = setup()
    navigation.selectSection('all')
    const all = advance(stack, navigation)
    navigation.navigate(NOTE_A)
    const note = advance(all, navigation)
    navigation.selectSection('daily')
    const daily = advance(note, navigation)
    navigation.selectSection('all')
    const returned = advance(daily, navigation)
    expect(returned.transition).toEqual({ kind: 'none' })
    expect(describeLayers(returned)).toEqual([
      'tabs:below [daily:3 all:4+]',
      'note:notes/a.md:current [note:notes/a.md:5+*]',
    ])
  })

  it('does not animate the move a back-swipe committed', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const pushed = settleScreenStack(advance(stack, navigation))
    const swiped = popScreenStackByGesture(pushed)
    navigation.back()
    const popped = advance(swiped, navigation)
    expect(popped.transition).toEqual({ kind: 'none' })
    expect(describeLayers(popped)).toEqual(['tabs:current [daily:0+*]'])
    navigation.navigate(NOTE_A)
    expect(advance(popped, navigation).transition).toEqual({ kind: 'push' })
  })

  it('keeps the running transition when the same entry takes a new arrival', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const pushed = advance(stack, navigation)
    navigation.navigate(NOTE_A, { focusEditor: true })
    const arrived = advance(pushed, navigation)
    expect(arrived.transition).toBe(pushed.transition)
    expect(arrived.layers[1]!.screens[0]!.entry).toBe(navigation.get())
  })

  it('keeps an arrival at the bottom card away from the parent screen under it', () => {
    const { navigation, stack } = setup(NOTE_A)
    navigation.navigate(NOTE_A, { focusEditor: true })
    const arrived = advance(stack, navigation)
    expect(arrived.layers[1]!.screens[0]!.entry.arrivalFocusEditor).toBe(true)
    expect(arrived.layers[0]!.screens[0]!.entry).toEqual(stack.layers[0]!.screens[0]!.entry)
    expect(arrived.layers[0]!.screens[0]!.entry.arrivalFocusEditor).toBe(false)
  })

  it('shows the moved note on the exiting card', () => {
    const { navigation, stack } = setup()
    navigation.navigate(NOTE_A)
    const pushed = advance(stack, navigation)
    navigation.noteMoved('notes/a.md', 'notes/b.md')
    const moved = advance(pushed, navigation)
    navigation.back()
    const popped = advance(moved, navigation)
    expect(describeLayers(popped)).toEqual([
      'tabs:current [daily:0+*]',
      'note:notes/b.md:exiting [note:notes/b.md:1+]',
    ])
  })
})
