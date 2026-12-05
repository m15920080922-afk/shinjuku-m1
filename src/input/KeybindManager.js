const STORAGE_KEY = 'shinjuku_keybinds_v1';

export const DEFAULT_KEYBINDS = Object.freeze({
  moveForward: 'KeyW', moveBackward: 'KeyS', moveLeft: 'KeyA', moveRight: 'KeyD', toggleLock: 'Tab',
  melee: 'Mouse0', dash: 'Space', blue: 'KeyQ', red: 'KeyE',
  domain: 'KeyG', simpleDomain: 'KeyF', brainReset: 'KeyR', toggleMute: 'KeyM', rct: 'KeyC',
});

const actions = Object.keys(DEFAULT_KEYBINDS);
const allowed = /^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Up|Down|Left|Right)|Space|Tab|(?:Shift|Control|Alt)(?:Left|Right)|Backquote|Minus|Equal|BracketLeft|BracketRight|Backslash|IntlBackslash|Semicolon|Quote|Comma|Period|Slash|Enter|Backspace|Insert|Delete|Home|End|PageUp|PageDown|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal|Comma|Equal|Enter)|Mouse[0-2])$/;
const mouseLabels = { Mouse0: '左键', Mouse1: '中键', Mouse2: '右键' };
const labels = {
  ...mouseLabels, Space: 'SPACE', Tab: 'TAB',
  ShiftLeft: '左SHIFT', ShiftRight: '右SHIFT', ControlLeft: '左CTRL', ControlRight: '右CTRL',
  AltLeft: '左ALT', AltRight: '右ALT', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Enter: 'ENTER', Backspace: '退格', Insert: 'INS', Delete: 'DEL', Home: 'HOME', End: 'END',
  PageUp: 'PGUP', PageDown: 'PGDN', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', IntlBackslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  NumpadAdd: '小键盘+', NumpadSubtract: '小键盘−', NumpadMultiply: '小键盘×', NumpadDivide: '小键盘÷',
  NumpadDecimal: '小键盘.', NumpadComma: '小键盘,', NumpadEqual: '小键盘=', NumpadEnter: '小键盘回车',
};

export class KeybindManager {
  constructor() {
    this.bindings = { ...DEFAULT_KEYBINDS };
    let raw;
    try { raw = localStorage.getItem(STORAGE_KEY); }
    catch { /* Storage may be disabled. */ }
    try {
      const saved = JSON.parse(raw ?? globalThis.shinjukuKeybinds?.load() ?? 'null');
      if (!saved || typeof saved !== 'object') return;
      const used = new Set();
      const valid = new Map();
      for (const action of actions) {
        const code = saved[action];
        if (!this.allows(code) || used.has(code)) continue;
        valid.set(action, code);
        used.add(code);
      }
      // Reserve a missing action's default, including when another saved action took it.
      for (const action of actions.filter(action => !valid.has(action))) {
        let fallback = action;
        while (fallback) {
          const code = DEFAULT_KEYBINDS[fallback];
          const displaced = [...valid].find(([, current]) => current === code)?.[0];
          valid.set(fallback, code);
          fallback = displaced;
        }
      }
      this.bindings = Object.fromEntries(valid);
    } catch { /* Storage may be disabled. */ }
  }

  allows(code) { return typeof code === 'string' && allowed.test(code); }
  getCode(action) { return this.bindings[action]; }
  actionFor(code) { return actions.find(action => this.bindings[action] === code); }

  getLabel(action) {
    const code = this.getCode(action);
    return labels[code] ?? code.replace(/^(?:Key|Digit)/, '').replace(/^Numpad/, '小键盘');
  }

  getLongLabel(action) {
    const code = this.getCode(action);
    return mouseLabels[code] ? `鼠标${mouseLabels[code]}` : this.getLabel(action);
  }

  bind(action, code) {
    if (!Object.hasOwn(DEFAULT_KEYBINDS, action) || !this.allows(code)) return null;
    const previous = this.getCode(action);
    const swapped = this.actionFor(code);
    if (swapped && swapped !== action) this.bindings[swapped] = previous;
    this.bindings[action] = code;
    this.save();
    return { swapped: swapped === action ? undefined : swapped };
  }

  reset() {
    this.bindings = { ...DEFAULT_KEYBINDS };
    this.save();
  }

  save() {
    const json = JSON.stringify(this.bindings);
    try { localStorage.setItem(STORAGE_KEY, json); }
    catch { /* Keep the current session bindings. */ }
    try { globalThis.shinjukuKeybinds?.save(json); }
    catch { /* The browser copy remains available. */ }
  }
}
