// Work-safe mode (on by default; a local preference, nothing is synced): weapons become foam blasters that
// burst into confetti, people who are knocked out get back up dizzy and wander off instead of dying, and the
// words on screen lose the killing and stealing. Mission logic and the online mode are the same in both modes.
const KEY = 'rtw-safe';
let on = true;
try { on = localStorage.getItem(KEY) !== '0'; } catch { /* storage unavailable */ }
const listeners = [];

export const isSafe = () => on;
// pick the work-safe or the original wording
export const sw = (safe, orig) => (on ? safe : orig);

export function setSafe(v) {
  on = !!v;
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* storage unavailable */ }
  for (const f of listeners) f(on);
}
export function onSafeChange(f) { listeners.push(f); f(on); }

// Static page text: an element with data-safe="..." shows that HTML in work-safe mode and its original otherwise.
export function applySafeText(root = document) {
  for (const el of root.querySelectorAll('[data-safe]')) {
    if (el.dataset.orig === undefined) el.dataset.orig = el.innerHTML;
    el.innerHTML = on ? el.dataset.safe : el.dataset.orig;
  }
}
