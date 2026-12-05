const instruction = '选择一个动作修改键位。';

export class KeybindPanel {
  constructor(dialog, keybinds, sync) {
    this.dialog = dialog;
    this.keybinds = keybinds;
    this.sync = sync;
    this.feedback = dialog.querySelector('#keybind-feedback');
    this.buttons = [...dialog.querySelectorAll('[data-bind-action]')];
    this.names = Object.fromEntries(this.buttons.map(button => {
      const action = button.dataset.bindAction;
      return [action, dialog.querySelector(`#bind-${action}`).firstChild.textContent];
    }));

    for (const button of this.buttons) button.addEventListener('click', () => {
      this.listening = button.dataset.bindAction;
      this.render('按下键盘或鼠标左/中/右键完成绑定 · 按 Esc 取消');
    });
    dialog.querySelector('#reset-key-guide').addEventListener('click', () => {
      keybinds.reset();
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
      else this.capture(event.code);
    }, true);
    document.addEventListener('pointerdown', event => {
      this.capturedClick = false;
      if (!dialog.open || !this.listening || event.target.closest('.key-guide-actions')) return;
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
    this.finish(instruction);
    this.dialog.showModal();
    this.dialog.querySelector('#close-key-guide').focus();
  }

  close() {
    this.finish(instruction);
    this.dialog.close();
  }

  capture(code) {
    const action = this.listening;
    const result = this.keybinds.bind(action, code);
    if (!result) {
      this.render('该按键为系统保留键，无法绑定');
      return;
    }
    const { swapped } = result;
    const label = this.keybinds.getLabel(action);
    this.finish(`已将「${this.names[action]}」设为 ${label}${swapped ? `，已与「${this.names[swapped]}」互换键位` : ''}。`);
  }

  finish(message) {
    this.listening = null;
    this.render(message);
    this.sync();
  }

  render(message) {
    this.feedback.textContent = message;
    for (const button of this.buttons) {
      const action = button.dataset.bindAction;
      const listening = action === this.listening;
      button.setAttribute('aria-pressed', String(listening));
      button.textContent = listening ? '请按键...' : this.keybinds.getLongLabel(action);
    }
  }
}
