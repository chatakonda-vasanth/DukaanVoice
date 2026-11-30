/**
 * Haptics, best effort. Android Chrome vibrates; iOS Safari ignores it. Never
 * throws, and never asks for a permission.
 */
function vibrate(pattern) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern)
    }
  } catch {
    // Vibration blocked or unsupported: silence is fine.
  }
}

/** A keypad press: the lightest possible tick. */
export function hapticTap() {
  vibrate(12)
}

/** A saved entry: one short, confident tap. */
export function hapticSave() {
  vibrate(35)
}

/** An error or a refused action: two short taps. */
export function hapticError() {
  vibrate([45, 60, 45])
}
