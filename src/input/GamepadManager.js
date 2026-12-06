import { MENU_BUTTONS } from './GamepadBindings.js';

const DEAD_ZONE = .18;
const COMBO_WINDOW = 120;
const mobileViewport = matchMedia('(max-width: 767px), (max-width: 900px) and (max-height: 480px)');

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
    this.game.keybindPanel.detectGamepad(false);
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
    if (!this.pad) this.game.keybindPanel.detectGamepad(true);
    this.pad = pad;
    this.badge.hidden = false;

    const previous = this.buttons;
    const pressed = index => {
      const button = pad.buttons[index];
      if (index === 6 || index === 7) return button?.value > (index === 6 ? .55 : .45);
      return button?.pressed;
    };
    this.buttons = new Set(Array.from({ length: 16 }, (_, i) => i).filter(pressed));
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
    this.clearInput();
    if (game.keybindPanel.captureGamepad([...this.buttons].find(edge))) return;
    const actionEdge = action => edge(game.gamepadBindings.getCode(action));
    const inMenu = game.keyGuide.open || game.skillGuide.open || game.state !== 'COMBAT';
    const isMenuButton = action => Object.values(MENU_BUTTONS).includes(game.gamepadBindings.getCode(action));
    if (actionEdge('toggleMute') && !(inMenu && isMenuButton('toggleMute'))) game.toggleBgm();
    if (game.transitioning) return;
    if (!game.keyGuide.open && !game.skillGuide.open && actionEdge('pause') && !(inMenu && isMenuButton('pause'))) {
      if (game.state === 'COMBAT') game.openPause();
      else if (game.state === 'PAUSED') void game.resume();
      return;
    }
    if (this.navigate(edge)) return;
    if (game.state !== 'COMBAT' || game.paused || game.finale.cinematic || game.autoBattle.active) return;

    this.moveX = leftX;
    this.moveY = -leftY;
    this.guardHeld = this.buttons.has(game.gamepadBindings.getCode('simpleDomain'));
    if (actionEdge('toggleLock')) game.performAction('toggleLock');
    if (!game.camera.locked && !game.domain.reacting && !game.domain.cinematic && (rightX || rightY))
      game.camera.aimWithStick(rightX, rightY, dt);
    for (const action of ['melee', 'dash', 'domain', 'brainReset', 'rct']) {
      if (actionEdge(action)) game.performAction(action, now);
    }
    if (actionEdge('purple')) game.performAction('purple', now);
    else {
      if (actionEdge('blue')) game.performAction('blue', now, COMBO_WINDOW);
      if (actionEdge('red')) game.performAction('red', now, COMBO_WINDOW);
    }
  }

  navigate(edge) {
    const { game } = this;
    const menu = game.keyGuide.open ? game.keyGuide : game.skillGuide.open ? game.skillGuide
      : game.state === 'PAUSED' ? game.pauseMenu : game.state === 'TITLE' ? game.hud.cover
      : game.state === 'GAMEOVER' ? game.hud.gameover : game.state === 'CHAPTER' ? game.hud.chapter : null;
    if (!menu) return false;
    if (edge(MENU_BUTTONS.back)) {
      if (menu === game.keyGuide) game.keybindPanel.close();
      else if (menu === game.skillGuide) document.getElementById('close-skill-guide').click();
      else if (menu === game.pauseMenu) void game.resume();
      else if (menu === game.hud.chapter && game.finale.victory) game.finish(true);
      else if (menu === game.hud.chapter || menu === game.hud.gameover) game.returnToTitle();
      return true;
    }
    const previous = edge(MENU_BUTTONS.up) || edge(MENU_BUTTONS.left);
    const next = edge(MENU_BUTTONS.down) || edge(MENU_BUTTONS.right);
    if (!previous && !next && !edge(MENU_BUTTONS.confirm)) return true;
    const options = [...menu.querySelectorAll('button:not(:disabled)')].filter(button => button.getClientRects().length);
    if (!options.length) return true;
    const current = options.indexOf(document.activeElement);
    const index = current < 0 ? 0 : (current + Number(next) - Number(previous) + options.length) % options.length;
    const option = options[index];
    option.focus({ preventScroll: menu !== game.keyGuide });
    if (edge(MENU_BUTTONS.confirm)) option.click();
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
