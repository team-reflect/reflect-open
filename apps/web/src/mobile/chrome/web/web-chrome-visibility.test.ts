import { describe, expect, it } from 'vitest'
import {
  selectWebChromeVisibility,
  type WebChromeState,
} from '@/mobile/chrome/web/web-chrome-visibility.ts'

const BASE: WebChromeState = {
  form: 'bar',
  modal: false,
  fullscreen: false,
  hidesTabBar: false,
  keyboardVisible: false,
}

describe('selectWebChromeVisibility', () => {
  it('shows the tab bar and the plus by default', () => {
    expect(selectWebChromeVisibility(BASE)).toEqual({ tabBar: true, plus: true })
  })

  it('hides both while a drawer is open', () => {
    expect(selectWebChromeVisibility({ ...BASE, form: 'pad', modal: true })).toEqual({
      tabBar: false,
      plus: false,
    })
  })

  it('hides both while a surface covers the screen', () => {
    expect(selectWebChromeVisibility({ ...BASE, form: 'rail', fullscreen: true })).toEqual({
      tabBar: false,
      plus: false,
    })
  })

  it('hides the tab bar of a screen without one on a phone, and keeps the plus', () => {
    expect(selectWebChromeVisibility({ ...BASE, hidesTabBar: true })).toEqual({
      tabBar: false,
      plus: true,
    })
    expect(selectWebChromeVisibility({ ...BASE, form: 'rail', hidesTabBar: true })).toEqual({
      tabBar: false,
      plus: true,
    })
  })

  it('keeps the pad tab bar on a screen without one', () => {
    expect(selectWebChromeVisibility({ ...BASE, form: 'pad', hidesTabBar: true })).toEqual({
      tabBar: true,
      plus: true,
    })
  })

  it('hides the bar tabs and the plus under the keyboard', () => {
    expect(selectWebChromeVisibility({ ...BASE, keyboardVisible: true })).toEqual({
      tabBar: false,
      plus: false,
    })
  })

  it('keeps the rail and pad tabs under the keyboard, and hides the plus', () => {
    expect(selectWebChromeVisibility({ ...BASE, form: 'rail', keyboardVisible: true })).toEqual({
      tabBar: true,
      plus: false,
    })
    expect(selectWebChromeVisibility({ ...BASE, form: 'pad', keyboardVisible: true })).toEqual({
      tabBar: true,
      plus: false,
    })
  })
})
