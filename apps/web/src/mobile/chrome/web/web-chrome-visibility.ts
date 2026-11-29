import type { MobileForm } from '@/mobile/mobile-form.ts'

export interface WebChromeState {
  form: MobileForm
  modal: boolean
  fullscreen: boolean
  hidesTabBar: boolean
  keyboardVisible: boolean
}

/**
 * Which shell bars show, by the iOS shell's rule: a drawer or a fullscreen
 * surface hides both, a screen without a tab bar hides it on a phone, and the
 * keyboard hides the `bar` form's tabs and the `+` in every form.
 * https://github.com/team-reflect/reflect-open/blob/72eb0afec7e05176b4cdfe50848ec07fede21ac8/apps/ios/Sources/UI/ChromeTabController.swift#L409-L437
 */
export function selectWebChromeVisibility(state: WebChromeState): {
  tabBar: boolean
  plus: boolean
} {
  const hidesForState = state.modal || state.fullscreen
  return {
    tabBar: !(
      hidesForState ||
      (state.hidesTabBar && state.form !== 'pad') ||
      (state.keyboardVisible && state.form === 'bar')
    ),
    plus: !(hidesForState || state.keyboardVisible),
  }
}
