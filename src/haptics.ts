// Haptic feedback on phones.
// Android: the Vibration API. iOS Safari has no Vibration API, but toggling an
// <input type="checkbox" switch> through its label plays the system haptic (Safari 17.4+).

let label: HTMLLabelElement | null = null;

function iosTick() {
  if (!label) {
    label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;overflow:hidden';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
  }
  label.click();
}

const canVibrate = () => typeof navigator !== 'undefined' && 'vibrate' in navigator;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** light: a tap. success: something saved. warning: something went wrong. */
export function haptic(kind: 'light' | 'success' | 'warning' = 'light') {
  if (reduced()) return;
  if (canVibrate()) {
    navigator.vibrate(kind === 'light' ? 10 : kind === 'success' ? [12, 60, 18] : [30, 50, 30]);
    return;
  }
  iosTick();
  if (kind !== 'light') setTimeout(iosTick, 90);
}
