// On-screen number keypad in phone layout (1 2 3 / 4 5 6 / 7 8 9 / ⌫ 0 ✓), for modules where
// the child types the answer instead of choosing it. On a laptop the real keyboard's digits,
// Backspace and Enter work too.
//
// createKeypad(root, { maxDigits, onChange, onSubmit }) fills `root` and returns:
//   reset()   – empty and ready for the next question
//   lock()    – ignore all keys (e.g. while a mistake is shown)
//   dispose() – remove the keyboard listener; call it when the screen is left

import { t } from '../core/i18n.js';
import { esc } from './dom.js';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok'];

export function createKeypad(root, { maxDigits = 3, onChange = () => {}, onSubmit }) {
  let value = '';
  let locked = false;

  root.innerHTML = `<div class="keypad">${KEYS.map((k) => {
    if (k === 'del') return `<button type="button" class="key key-del" data-key="del" aria-label="${esc(t('keypad.del'))}">⌫</button>`;
    if (k === 'ok') return `<button type="button" class="key key-ok" data-key="ok" aria-label="${esc(t('keypad.ok'))}">✓</button>`;
    return `<button type="button" class="key" data-key="${k}">${k}</button>`;
  }).join('')}</div>`;

  const sync = () => {
    root.querySelector('[data-key="ok"]').disabled = locked || value === '';
    root.querySelector('[data-key="del"]').disabled = locked || value === '';
    root.querySelectorAll('.key:not(.key-ok):not(.key-del)').forEach((b) => {
      b.disabled = locked || value.length >= maxDigits;
    });
  };

  const press = (k) => {
    if (locked) return;
    if (k === 'ok') {
      if (value === '') return;   // ✓ does nothing while empty
      locked = true;              // a double tap must not count twice
      sync();
      onSubmit(Number(value));
      return;
    }
    if (k === 'del') value = value.slice(0, -1);
    else if (value.length < maxDigits && !(value === '0')) value += k;
    else if (value === '0') value = k; // no leading zeros
    onChange(value);
    sync();
  };

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-key]');
    if (b && !b.disabled) press(b.dataset.key);
  });

  const onKey = (e) => {
    // While locked, leave keys alone (Enter can then press a focused "Volgende" button).
    if (locked || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
    else if (e.key === 'Enter') press('ok');
    else return;
    // Enter on a focused button would also "click" it, and Backspace may navigate back.
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);

  sync();
  return {
    reset() { value = ''; locked = false; onChange(value); sync(); },
    lock() { locked = true; sync(); },
    dispose() { document.removeEventListener('keydown', onKey); }
  };
}
