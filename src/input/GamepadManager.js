const DEAD_ZONE = .18;
const COMBO_WINDOW = 120;
const mobileViewport = matchMedia('(max-width: 767px), (max-width: 900px) and (max-height: 480px)');

// Face button indices follow the project's specified mapping.
const BUTTON = { a: 2, b: 0, x: 1, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, view: 8, menu: 9, rs: 11, up: 12, down: 13, left: 14, right: 15 };
const FACE = ['A', 'B', 'X', 'Y'];
export const GAMEPAD_LABELS = {
  melee: FACE[BUTTON.a], dash: FACE[BUTTON.b], domain: FACE[BUTTON.x], purple: FACE[BUTTON.y],
  confirm: FACE[BUTTON.a], back: FACE[BUTTON.b], toggleLock: 'RS', blue: 'RB', red: 'RT',
  simpleDomain: 'LB', brainReset: 'LT', rct: '十字键↑', toggleMute: 'View', pause: 'Menu',
};
const PRESETS = {
  heal:     { strongMagnitude: .25, weakMagnitude: .15, duration: 120, priority: 1 },
  parry:    { strongMagnitude: .15, weakMagnitude: .65, duration: 55,  priority: 1 },
  hit:      { strongMagnitude: .30, weakMagnitude: .35, duration: 75,  priority: 1 },
  break:    { strongMagnitude: .60, weakMagnitude: .45, duration: 135, priority: 2 },
  heavy:    { strongMagnitude: .88, weakMagnitude: .60, duration: 210, priority: 3 },
  ultimate: { strongMagnitude: 1,   weakMagnitude: .95, duration: 340, priority: 4 },
};

function stick(x = 0, y = 0) {
  return Math.hypot(x, y) > DEAD_ZONE ? [x, y] : [0, 0];
}

export class GamepadManager {
  constructor(game) {
    this.game = game;
    this.badge = document.getElementById('gamepad-status');
    this.buttons = new Set();
    this.focused = true;
    this.clearInput();
    this.stopHaptics();
    window.addEventListener('gamepadconnected', () => this.update(performance.now(), 0));
    window.addEventListener('gamepaddisconnected', event => {
      if (this.pad?.index === event.gamepad.index) this.disconnect();
    });
    window.addEventListener('blur', () => {
      this.focused = false;
      this.suspend();
    });
    window.addEventListener('focus', () => { this.focused = true; });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.suspend();
    });
  }

  get desktop() { return !this.game.touch.active && !mobileViewport.matches; }

  clearInput() {
    this.moveX = this.moveY = 0;
    this.guardHeld = false;
  }

  suspend() {
    this.clearInput();
    this.stopHaptics();
    this.ignoreFirstPoll = true;
  }

  disconnect() {
    if (this.pad) this.stopHaptics();
    this.pad = null;
    this.active = false;
    this.buttons.clear();
    this.clearInput();
    this.leftStickActive = this.rightStickActive = false;
    this.badge.hidden = true;
    this.game.hud.useGamepad(false);
  }

  update(now, dt) {
    if (!this.desktop) {
      if (this.pad) this.disconnect();
      return;
    }
    if (!this.focused || document.hidden || this.unavailable) return;
    let pad;
    try {
      const connected = Array.from(navigator.getGamepads?.() ?? []).filter(pad => pad?.connected && pad.mapping === 'standard');
      pad = connected.find(pad => pad.index === this.pad?.index) ?? connected[0];
    } catch {
      // Permissions Policy may deny Gamepad access in an opaque-origin iframe.
      this.unavailable = true;
      this.disconnect();
      return;
    }
    if (this.pad && (!pad || this.pad.index !== pad.index)) this.disconnect();
    if (!pad) return;
    this.pad = pad;
    this.badge.hidden = false;

    const previous = this.buttons;
    const pressed = name => {
      const button = pad.buttons[BUTTON[name]];
      if (name === 'lt' || name === 'rt') return button?.value > (name === 'lt' ? .55 : .45);
      return button?.pressed;
    };
    this.buttons = new Set(Object.keys(BUTTON).filter(pressed));
    const edge = name => this.buttons.has(name) && !previous.has(name);
    const [leftX, leftY] = stick(pad.axes[0], pad.axes[1]);
    const [rightX, rightY] = stick(pad.axes[2], pad.axes[3]);
    if (this.ignoreFirstPoll) {
      this.ignoreFirstPoll = false;
      return;
    }
    const leftActive = Boolean(leftX || leftY), rightActive = Boolean(rightX || rightY);
    const newInput = [...this.buttons].some(edge) || leftActive && !this.leftStickActive || rightActive && !this.rightStickActive;
    this.leftStickActive = leftActive;
    this.rightStickActive = rightActive;
    this.active ||= newInput;
    if (!this.active) return;

    const game = this.game;
    if (newInput) game.hud.useGamepad(true);
    if (edge('view')) game.toggleBgm();
    this.clearInput();
    if (game.transitioning) return;
    if (edge('menu')) {
      if (game.state === 'COMBAT') game.openPause();
      else if (game.state === 'PAUSED') void game.resume();
      return;
    }
    if (this.navigate(edge)) return;
    if (game.state !== 'COMBAT' || game.paused || game.finale.cinematic || game.autoBattle.active) return;

    this.moveX = leftX;
    this.moveY = -leftY;
    this.guardHeld = this.buttons.has('lb');
    if (edge('rs')) game.performAction('toggleLock');
    if (!game.camera.locked && !game.domain.reacting && !game.domain.cinematic && (rightX || rightY))
      game.camera.aimWithStick(rightX, rightY, dt);
    for (const [button, action] of [['a', 'melee'], ['b', 'dash'], ['x', 'domain'], ['lt', 'brainReset'], ['up', 'rct']]) {
      if (edge(button)) game.performAction(action, now);
    }
    if (edge('y')) game.performAction('purple', now);
    else {
      if (edge('rb')) game.performAction('blue', now, COMBO_WINDOW);
      if (edge('rt')) game.performAction('red', now, COMBO_WINDOW);
    }
  }

  navigate(edge) {
    const { game } = this;
    const menu = game.keyGuide.open ? game.keyGuide : game.skillGuide.open ? game.skillGuide
      : game.state === 'PAUSED' ? game.pauseMenu : game.state === 'TITLE' ? game.hud.cover
      : game.state === 'GAMEOVER' ? game.hud.gameover : game.state === 'CHAPTER' ? game.hud.chapter : null;
    if (!menu) return false;
    if (edge('b')) {
      if (menu === game.keyGuide) game.keybindPanel.close();
      else if (menu === game.skillGuide) document.getElementById('close-skill-guide').click();
      else if (menu === game.pauseMenu) void game.resume();
      else if (menu === game.hud.chapter && game.finale.victory) game.finish(true);
      else if (menu === game.hud.chapter || menu === game.hud.gameover) game.returnToTitle();
      return true;
    }
    const previous = edge('up') || edge('left');
    const next = edge('down') || edge('right');
    if (!previous && !next && !edge('a')) return true;
    const options = [...menu.querySelectorAll('button:not(:disabled)')].filter(button => button.getClientRects().length);
    if (!options.length) return true;
    const current = options.indexOf(document.activeElement);
    const index = current < 0 ? 0 : (current + Number(next) - Number(previous) + options.length) % options.length;
    const option = options[index];
    option.focus({ preventScroll: true });
    if (edge('a')) option.click();
    return true;
  }

  triggerHaptic(preset) {
    if (!this.active || !this.desktop || !this.focused || document.hidden || this.game.state !== 'COMBAT' || this.game.paused) return;
    const actuator = this.pad?.vibrationActuator;
    if (!actuator?.playEffect) return;
    const { priority, ...effect } = PRESETS[preset];
    const now = performance.now();
    if (now < this.hapticUntil && priority < this.hapticPriority) return;
    try {
      Promise.resolve(actuator.playEffect('dual-rumble', effect)).catch(() => {});
      this.hapticPriority = priority;
      this.hapticUntil = now + effect.duration;
    } catch { /* The controller can disconnect during an effect. */ }
  }

  stopHaptics() {
    this.hapticPriority = this.hapticUntil = 0;
    try {
      Promise.resolve(this.pad?.vibrationActuator?.reset?.()).catch(() => {});
    } catch { /* The controller can disconnect during reset. */ }
  }
}
