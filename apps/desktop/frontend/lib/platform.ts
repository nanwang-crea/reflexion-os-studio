/** 平台判定：快捷键与提示文案按 macOS / 其他平台显式分支。 */
export const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** iPadOS can report MacIntel; desktop window decorations must exclude touch iPads. */
export const IS_MAC_DESKTOP =
  typeof navigator !== 'undefined' &&
  /Mac/.test(navigator.platform) &&
  !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const IS_WINDOWS =
  typeof navigator !== 'undefined' && /^Win/i.test(navigator.platform)
