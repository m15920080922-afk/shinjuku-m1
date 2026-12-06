const instruction = '选择一个动作修改键位。';

export class KeybindPanel {
  constructor(dialog, keybinds, gamepadBindings, sync) {
    this.dialog = dialog;
    this.bindings = { keyboard: keybinds, gamepad: gamepadBindings };
    this.sync = sync;
    this.feedback = dialog.querySelector('#keybind-feedback');
    this.devices = [...dialog.querySelectorAll('[data-key-device]')];
    this.pages = [...dialog.querySelectorAll('[data-key-device-page]')];
    this.buttons = {
      keyboard: [...dialog.querySelectorAll('[data-bind-action]')],
      gamepad: [...dialog.querySelectorAll('[data-pad-action]')],
    };
    this.names = {};
    this.device = 'keyboard';
    for (const [device, buttons] of Object.entries(this.buttons)) {
      for (const button of buttons) {
        const action = button.dataset.bindAction ?? button.dataset.padAction;
        const name = button.getAttribute('aria-labelledby').split(' ')[0];
        this.names[action] = dialog.querySelector(`#${name}`).firstChild.textContent;
        button.addEventListener('click', () => {
          this.listening = action;
          this.render(device === 'gamepad' ? '按下手柄按钮完成绑定 · 按 Esc 取消' : '按下键盘或鼠标左/中/右键完成绑定 · 按 Esc 取消');
        });
      }
    }
    for (const button of this.devices) button.addEventListener('click', () => {
      this.manualDevice = true;
      this.selectDevice(button.dataset.keyDevice);
    });
    dialog.querySelector('#reset-key-guide').addEventListener('click', () => {
      this.bindings[this.device].reset();
      this.finish('已恢复默认键位。');
    });
    dialog.querySelector('#close-key-guide').addEventListener('click', () => this.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) this.close(); });
    dialog.addEventListener('cancel', event => { event.preventDefault(); this.close(); });
    document.addEventListener('keydown', event => {
      if (!dialog.open || !this.listening) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.repeat) return;
      if (event.code === 'Escape') this.finish('已取消本次改键。');
      else if (this.device === 'keyboard') this.capture(event.code);
    }, true);
    document.addEventListener('pointerdown', event => {
      this.capturedClick = false;
      if (!dialog.open || !this.listening || this.device !== 'keyboard'
        || event.target.closest('.key-guide-actions, #keybind-devices')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this.capturedClick = true;
      this.capture(`Mouse${event.button}`);
    }, true);
    for (const type of ['click', 'auxclick']) document.addEventListener(type, event => {
      if (!this.capturedClick || !event.detail) return;
      this.capturedClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
  }

  open() {
    this.manualDevice = false;
    this.selectDevice(this.gamepadConnected ? 'gamepad' : 'keyboard');
    this.dialog.showModal();
    this.dialog.querySelector('#close-key-guide').focus();
  }

  detectGamepad(connected) {
    this.gamepadConnected = connected;
    if (connected && this.dialog.open && !this.manualDevice && !this.listening) this.selectDevice('gamepad');
    if (!connected && this.dialog.open && this.device === 'gamepad' && this.listening) {
      this.finish('手柄已断开，本次改键已取消。');
    }
  }

  selectDevice(device) {
    this.device = device;
    for (const button of this.devices) button.setAttribute('aria-pressed', String(button.dataset.keyDevice === device));
    for (const page of this.pages) page.hidden = page.dataset.keyDevicePage !== device;
    this.finish(instruction);
  }

  captureGamepad(index) {
    if (!this.dialog.open || !this.listening) return false;
    if (this.device === 'gamepad' && index !== undefined) this.capture(index);
    return true;
  }

  close() {
    this.finish(instruction);
    this.dialog.close();
  }

  capture(code) {
    const action = this.listening;
    const bindings = this.bindings[this.device];
    const result = bindings.bind(action, code);
    if (!result) {
      this.render('该按键为系统保留键，无法绑定');
      return;
    }
    const { swapped } = result;
    const label = bindings.getLabel(action);
    this.finish(`已将「${this.names[action]}」设为 ${label}${swapped ? `，已与「${this.names[swapped]}」互换键位` : ''}。`);
  }

  finish(message) {
    this.listening = null;
    this.render(message);
    this.sync();
  }

  render(message) {
    this.feedback.textContent = message;
    const bindings = this.bindings[this.device];
    for (const button of this.buttons[this.device]) {
      const action = button.dataset.bindAction ?? button.dataset.padAction;
      const listening = action === this.listening;
      button.setAttribute('aria-pressed', String(listening));
      button.textContent = listening ? '请按键...' : bindings.getLongLabel?.(action) ?? bindings.getLabel(action);
    }
  }
}
