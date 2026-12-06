const STORAGE_KEY = 'shinjuku_gamepad_bindings_v1';
const BUTTON_LABELS = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS',
  '十字键↑', '十字键↓', '十字键←', '十字键→'];
export const MENU_BUTTONS = Object.freeze({ confirm: 2, back: 0, up: 12, down: 13, left: 14, right: 15 });
const DEFAULTS = Object.freeze({
  melee: 2, dash: 0, domain: 1, purple: 3, toggleLock: 11, blue: 5, red: 7,
  simpleDomain: 4, brainReset: 6, rct: 12, toggleMute: 8, pause: 9,
});
const actions = Object.keys(DEFAULTS);
const isButton = index => Number.isInteger(index) && index >= 0 && index < BUTTON_LABELS.length;

export class GamepadBindings {
  constructor() {
    this.bindings = { ...DEFAULTS };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
      const indices = actions.map(action => saved?.[action]);
      if (indices.every(isButton) && new Set(indices).size === actions.length) {
        this.bindings = Object.fromEntries(actions.map((action, i) => [action, indices[i]]));
      }
    } catch { /* Storage may be disabled. */ }
  }

  getCode(action) { return this.bindings[action]; }

  getLabel(action) {
    return BUTTON_LABELS[MENU_BUTTONS[action] ?? this.getCode(action)];
  }

  bind(action, index) {
    if (!Object.hasOwn(DEFAULTS, action) || !isButton(index)) return null;
    const swapped = actions.find(other => other !== action && this.bindings[other] === index);
    if (swapped) this.bindings[swapped] = this.bindings[action];
    this.bindings[action] = index;
    this.save();
    return { swapped };
  }

  reset() {
    this.bindings = { ...DEFAULTS };
    this.save();
  }

  save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(this.bindings)); }
    catch { /* Keep the current session bindings. */ }
  }
}
