const BACK_MS = 1800;
const waiting = new WeakMap<HTMLElement, { label: string; timer: number }>();

/** Shows a short answer on a button ("copied"), then puts its own label back.
 *  Pressing again while it shows only restarts the wait. */
export function answerOn(el: HTMLElement, text: string): void {
  const before = waiting.get(el);
  if (before) window.clearTimeout(before.timer);
  const label = before?.label ?? el.textContent ?? '';
  // Hold the width, so the button does not jump when the words change.
  el.style.minWidth = `${el.offsetWidth}px`;
  el.textContent = text;
  const timer = window.setTimeout(() => {
    el.textContent = label;
    el.style.minWidth = '';
    waiting.delete(el);
  }, BACK_MS);
  waiting.set(el, { label, timer });
}
