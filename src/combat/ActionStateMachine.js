export const STEP = 1 / 60;

export class ActionStateMachine {
  constructor(definitions) {
    this.definitions = definitions;
    this.clear();
  }

  clear() {
    this.action = 'IDLE';
    this.frame = 0;
    this.hit = false;
    this.phase = 'IDLE';
    this.cancelPhase = null;
    this.queue = [];
  }

  buffer(input, time) {
    const command = { input, time };
    this.queue.push(command);
    return command;
  }

  consume(time, resolve) {
    while (this.queue.length && time - this.queue[0].time > 0.15000001) this.queue.shift();
    // Dash can take precedence over an earlier buffered attack or cast.
    const dash = this.queue.findIndex(command => command.input === 'dash');
    const index = dash >= 0 && resolve('dash') ? dash : this.queue.findIndex(command => resolve(command.input));
    if (index < 0) return null;
    const [command] = this.queue.splice(index, 1);
    return { action: resolve(command.input), command };
  }

  start(action) {
    this.action = action;
    this.frame = 0;
    this.hit = false;
    this.refreshPhase();
  }

  refreshPhase() {
    const definition = this.definitions[this.action];
    this.cancelPhase = definition && this.frame >= (definition.cancel ?? Infinity) ? 'CANCEL_WINDOW' : null;
    if (!definition) this.phase = 'IDLE';
    else if (this.frame < definition.startup) this.phase = 'STARTUP';
    else if (this.frame < definition.startup + definition.active) this.phase = 'ACTIVE';
    else this.phase = 'RECOVERY';
  }

  advance(frames, visit) {
    const definition = this.definitions[this.action];
    if (!definition) return;
    const previous = this.frame;
    const activeEnd = definition.startup + definition.active;
    const end = activeEnd + definition.recovery;
    this.frame = Math.min(previous + frames, end);
    const activeFrames = Math.max(0, Math.min(this.frame, activeEnd) - Math.max(previous, definition.startup));
    if (activeFrames > 0) visit(definition, activeFrames, previous <= definition.startup);
    if (this.frame >= end) this.start('IDLE');
    else this.refreshPhase();
  }
}
