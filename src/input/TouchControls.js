const primaryTouch = matchMedia('(pointer: coarse)');
const anyTouch = matchMedia('(any-pointer: coarse)');
const noHover = matchMedia('(hover: none)');

export const usesTouchControls = () => navigator.maxTouchPoints > 0 &&
  (primaryTouch.matches || (anyTouch.matches && noHover.matches && Math.min(screen.width, screen.height) <= 600));

export const touchLabels = {
  dash: '苍', blue: '滞空苍', red: '赫', domain: '领域', simpleDomain: '简易领域', brainReset: '烧脑', rct: '反转',
};

export class TouchControls {
  constructor(game) {
    this.game = game;
    this.root = document.getElementById('touch-controls');
    this.skills = document.getElementById('touch-skills');
    this.stick = document.getElementById('touch-stick');
    this.guide = document.getElementById('rotate-guide');
    this.held = new Map();
    this.moveX = this.moveY = 0;

    const chips = { dash: 'dash', blue: 'blue', red: 'red', purple: 'purple', domain: 'domain', simpleDomain: 'simple', brainReset: 'repair', rct: 'rct' };
    this.buttons = Object.entries(chips).map(([action, chip]) => {
      const button = this.skills.querySelector(`[data-touch-action="${action}"]`);
      const element = document.getElementById(`${chip}-chip`);
      return { action, button, element, value: element.querySelector('output'), caption: button.querySelector('output') };
    });

    this.root.addEventListener('pointerdown', event => this.press(event));
    this.root.addEventListener('pointermove', event => {
      if (event.pointerId === this.stickPointer) this.move(event);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.root.addEventListener(type, event => this.release(event.pointerId));
    }
    this.root.addEventListener('contextmenu', event => event.preventDefault());
    document.getElementById('touch-pause').addEventListener('click', () => game.openPause());
    for (const query of [primaryTouch, anyTouch, noHover]) query.addEventListener('change', () => this.updateViewport());
    this.updateViewport();
  }

  updateViewport() {
    const active = usesTouchControls();
    const portrait = active && innerHeight > innerWidth;
    if (this.active !== active || this.portrait !== portrait) {
      this.reset();
      this.game.keys.clear();
      this.game.player.pendingCombo = null;
      this.game.lastFrame = undefined;
    }
    this.active = active;
    this.portrait = portrait;
    this.game.world.touch = active;
    document.body.dataset.touch = active;
    document.body.dataset.portrait = portrait;
    this.guide.hidden = !portrait;
    const combat = this.game.state === 'COMBAT';
    const suspend = portrait && combat;
    if (this.orientationPaused !== suspend) {
      this.orientationPaused = suspend;
      if (combat && (suspend || !this.game.paused || !this.game.finale.hasStorm)) this.game.audio.pausePlayback(suspend);
    }
  }

  get enabled() {
    const { game } = this;
    return this.active && !this.portrait && game.playable === 'gojo'
      && game.state === 'COMBAT' && !game.transitioning && !game.paused && !game.finale.cinematic;
  }

  press(event) {
    if (!this.enabled || event.pointerType === 'mouse') return;
    const button = event.target.closest('[data-touch-action]');
    const stick = event.target.closest('#touch-stick');
    if ((!button && !stick) || (stick && this.stickPointer !== undefined)) return;
    event.preventDefault();
    const element = button || stick;
    element.setPointerCapture(event.pointerId);
    const action = button?.dataset.touchAction;
    this.held.set(event.pointerId, { element, action });
    if (button) {
      button.dataset.pressed = 'true';
      this.game.performAction(action, event.timeStamp);
    } else {
      this.stickPointer = event.pointerId;
      this.move(event);
    }
  }

  move(event) {
    const rect = this.stick.getBoundingClientRect();
    const radius = rect.width * .37;
    const x = (event.clientX - rect.left - rect.width / 2) / radius;
    const y = (event.clientY - rect.top - rect.height / 2) / radius;
    const length = Math.hypot(x, y);
    const divisor = Math.max(1, length);
    this.stick.style.setProperty('--stick-x', `${x * radius / divisor}px`);
    this.stick.style.setProperty('--stick-y', `${y * radius / divisor}px`);
    this.moveX = length > .17 ? x / divisor : 0;
    this.moveY = length > .17 ? -y / divisor : 0;
  }

  release(id) {
    const pointer = this.held.get(id);
    if (!pointer) return;
    this.held.delete(id);
    if (pointer.element.hasPointerCapture(id)) pointer.element.releasePointerCapture(id);
    if (pointer.action && !this.isHeld(pointer.action)) delete pointer.element.dataset.pressed;
    if (id === this.stickPointer) {
      this.stickPointer = undefined;
      this.moveX = this.moveY = 0;
      this.stick.style.removeProperty('--stick-x');
      this.stick.style.removeProperty('--stick-y');
    }
  }

  reset() { for (const id of this.held.keys()) this.release(id); }

  isHeld(action) {
    for (const pointer of this.held.values()) if (pointer.action === action) return true;
    return false;
  }

  update() {
    if (!this.active && this.root.hidden) return;
    this.root.hidden = !this.active || this.portrait || this.game.playable !== 'gojo'
      || this.game.state !== 'COMBAT' || this.game.transitioning;
    this.stick.hidden = this.skills.hidden = !this.enabled;
    if (!this.enabled) { this.reset(); return; }
    const { domain, finale, player, difficulty } = this.game;
    const rctMax = difficulty.rct.maxCharges;
    for (const { action, button, element, value, caption } of this.buttons) {
      const guide = (action === 'domain' && domain.reacting)
        || (action === 'red' && finale.canDetonate) || (action === 'blue' && finale.wantsSkyBlue);
      const cooling = element.dataset.cooling === 'true';
      const locked = element.dataset.locked === 'true';
      button.dataset.guide = guide;
      button.dataset.cooling = cooling && !guide;
      button.dataset.locked = locked && !guide;
      if (action === 'rct') {
        button.dataset.active = element.dataset.active;
        button.style.setProperty('--progress', `${player.rctChargeProgress * 100}%`);
      }
      const status = action === 'rct'
        ? (player.rctCharges === 0 ? `${Math.ceil(player.rctRecharge)}s` : `${player.rctCharges}/${rctMax}`)
        : !guide && (cooling || action === 'dash' || action === 'simpleDomain' && !locked)
          ? value.textContent : '';
      if (caption.textContent !== status) caption.textContent = status;
    }
  }
}
