/**
 * The shape of a web element that stands in for a native control of the iOS
 * shell: square and outlined with a thick dash, so a screenshot of the web
 * chrome never passes for the app. The outline takes no layout space. The
 * element keeps the colors of the native control.
 */
export const WEB_STAND_IN =
  'rounded-none outline-4 -outline-offset-4 outline-dashed outline-gray-300 dark:outline-gray-600'

/**
 * The fill of a stand-in for a native glass control.
 */
export const WEB_GLASS = 'bg-surface/90 backdrop-blur-md'
