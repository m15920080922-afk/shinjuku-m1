import './styles/main.css';
import './styles/domain.css';
import './styles/finale.css';
import './styles/touch.css';
import { MathUtils } from 'three';
import { SceneManager } from './engine/SceneManager.js';
import { CameraRig } from './engine/CameraRig.js';
import { DomainPortraits } from './engine/DomainPortraits.js';
import { loadActors, loadShrineAsset } from './engine/AssetLoader.js';
import { loadAudioPack, loadCharacterPack, loadScenePack } from './assets/EmbeddedAssets.js';
import { AudioManager } from './audio/AudioManager.js';
import { GojoController } from './combat/GojoController.js';
import { SukunaAI } from './combat/SukunaAI.js';
import { SukunaController } from './combat/SukunaController.js';
import { SukunaBattleFlow } from './combat/SukunaBattleFlow.js';
import { GojoAI } from './combat/GojoAI.js';
import { DomainManager } from './combat/DomainManager.js';
import { Finale } from './combat/Finale.js';
import { AutoBattle } from './combat/AutoBattle.js';
import { DIFFICULTY_PRESETS } from './combat/Difficulty.js';
import { STEP } from './combat/ActionStateMachine.js';
import { VFXManager } from './vfx/VFXManager.js';
import { CursedFlames } from './vfx/CursedFlames.js';
import { HUD } from './ui/HUD.js';
import { KeybindManager } from './input/KeybindManager.js';
import { KeybindPanel } from './ui/KeybindPanel.js';
import { TouchControls, usesTouchControls } from './input/TouchControls.js';
import { GamepadManager } from './input/GamepadManager.js';
import { GamepadBindings } from './input/GamepadBindings.js';

const bufferedActions = { melee: 'attack', dash: 'dash', blue: 'blue', red: 'red' };

const SUKUNA_UNLOCK_KEY = 'shinjuku_sukuna_unlocked_v1';

function readSukunaUnlock() {
  try { return localStorage.getItem(SUKUNA_UNLOCK_KEY) === '1'; }
  catch { return false; }
}

function saveSukunaUnlock() {
  try { localStorage.setItem(SUKUNA_UNLOCK_KEY, '1'); }
  catch { /* The current game keeps the unlock when sandbox storage is unavailable. */ }
}

class Shinjuku {
  constructor(world, actors) {
    this.world = world;
    this.camera = new CameraRig(world.camera);
    this.audio = new AudioManager();
    this.effects = new VFXManager(world);
    this.keybinds = new KeybindManager();
    this.gamepadBindings = new GamepadBindings();
    this.hud = new HUD(this.keybinds, this.gamepadBindings);
    this.difficulty = DIFFICULTY_PRESETS.normal;
    this.debugEnabled = false;
    this.debugNoCooldown = false;
    this.debugInvincible = false;
    this.actors = actors;
    this.playable = document.body.dataset.playable = 'gojo';
    this.sukunaUnlocked = readSukunaUnlock();
    this.justUnlockedSukuna = false;
    this.hud.setSukunaEntry(this.sukunaUnlocked, this.debugEnabled);
    this.gojoPlayer = this.player = new GojoController(this, actors.gojo);
    this.sukunaBoss = this.boss = new SukunaAI(this, actors.sukuna, actors.wheel);
    this.sukunaPlayer = new SukunaController(this, actors.sukuna, actors.wheel);
    this.gojoBoss = new GojoAI(this, actors.gojo);
    this.sukunaFlameFighters = [this.gojoBoss, this.sukunaPlayer];
    world.domain.setShrine(actors.shrine);
    this.portraits = new DomainPortraits(world.renderer);
    this.domain = new DomainManager(this);
    this.finale = new Finale(this);
    this.sukunaFlow = new SukunaBattleFlow(this);
    this.autoBattle = new AutoBattle(this);
    this.flames = new CursedFlames(world.scene,this.player,this.boss);
    this.player.position.z = 1.55;
    this.boss.position.z = -1.62;
    this.keys = new Set();
    this.state = 'TITLE';
    this.pauseMenu = document.getElementById('pause-menu');
    this.keyGuide = document.getElementById('key-guide');
    this.skillGuide = document.getElementById('skill-guide');
    this.keybindPanel = new KeybindPanel(this.keyGuide, this.keybinds, this.gamepadBindings, () => {
      this.keys.clear();
      this.player.pendingCombo = null;
      this.hud.updateKeyLabels();
    });
    this.pointerLocked = Boolean(document.pointerLockElement);
    this.pointerExitPauseAt = -Infinity;
    this.time = this.accumulator = this.fighterBalance = 0;
    this.world.scene.add(actors.gojo.object, actors.sukuna.object);
    this.touch = new TouchControls(this);
    this.gamepad = new GamepadManager(this);
    this.bindInputs();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  get frozen() { return this.paused || this.state === 'PAUSED' || this.touch.portrait; }
  isHeld(action) {
    if (this.autoBattle.active) return this.autoBattle.isHeld(action);
    return this.keys.has(this.keybinds.getCode(action)) || this.touch.isHeld(action)
      || action === 'simpleDomain' && this.gamepad.guardHeld;
  }

  triggerHaptic(preset) { this.gamepad.triggerHaptic(preset); }

  announce(line, event) {
    const current=this.hud.narration.dataset.event;
    if (!event.startsWith('domain-') && current?.startsWith('domain-') && this.time < this.lineUntil) return;
    if (event.startsWith('domain-')) this.lineUntil=this.time+1.12;
    this.hud.announce(line, event);
  }

  selectPlayable(playable) {
    if (playable === this.playable) return;
    if (this.playable === 'gojo') {
      this.domain.reset();
      this.finale.reset();
      this.world.prepareFinale(this.finale);
    } else {
      this.sukunaPlayer.clearMoves();
      this.gojoBoss.clearMoves();
      this.sukunaFlow.reset();
    }
    const sukuna = playable === 'sukuna';
    this.playable = document.body.dataset.playable = playable;
    this.player = sukuna ? this.sukunaPlayer : this.gojoPlayer;
    this.boss = sukuna ? this.gojoBoss : this.sukunaBoss;
    this.hud.setPlayable(playable);
  }

  start(practice=false, playable=this.playable, autoBattle=false) {
    if (this.transitioning) return;
    if (this.touch.active) playable = 'gojo';
    this.setDebugAutoBattle(false);
    this.gamepad.clearInput();
    this.gamepad.stopHaptics();
    this.boss.cancelGuardCounter();
    this.transitioning = true;
    this.closeMenus();
    this.audio.resetPlayback();
    const unlock = this.audio.unlock();
    const context = this.audio.context;
    void unlock.then(() => {
      if(this.audio.context!==context)return;
      this.audio.play('cut');
      void this.audio.startBgm();
    }).catch(error => console.warn('Web Audio unavailable', error));
    const slash = document.getElementById('cut');
    slash.classList.add('slashing');
    window.setTimeout(() => {
      this.selectPlayable(this.touch.active ? 'gojo' : playable);
      this.resetBattle();
      this.practice=practice;
      this.state = 'COMBAT';
      this.hud.state(this.state);
      this.touch.updateViewport();
      document.getElementById('debug-auto-battle').hidden = practice || this.playable === 'sukuna';
      if (autoBattle) this.setDebugAutoBattle(true);
      this.announce(this.playable === 'sukuna' ? '诅咒之王，迎战五条悟。' : '最强与最强，在新宿的废墟之间相遇。', 'start');
    }, 238);
    slash.addEventListener('animationend', () => {
      slash.classList.remove('slashing');
      this.transitioning = false;
      this.touch.updateViewport();
    }, { once: true });
  }

  resetBattle() {
    this.setDebugAutoBattle(false);
    if (this.playable === 'sukuna') this.sukunaPlayer.clearMoves();
    this.effects.reset();
    this.world.arena.reset();
    this.player.reset();
    this.boss.reset();
    this.player.actor.update(.12, 'idle');
    this.boss.actor.update(.12, 'idle');
    if (this.playable === 'gojo') {
      this.domain.reset();
      this.finale.reset();
    } else this.sukunaFlow.reset();
    this.justUnlockedSukuna = false;
    this.camera.reset();
    this.camera.dragging = false;
    this.keys.clear();
    this.touch.reset();
    this.time = this.accumulator = this.fighterBalance = this.lineUntil = this.epilogue = 0;
    this.paused = this.victoryRendered = false;
    this.debugBossAttack = false;
    this.drawFrozen = true;
    this.lastFrame = undefined;
  }

  returnToTitle() {
    this.closeMenus();
    this.audio.resetPlayback();
    this.selectPlayable('gojo');
    this.resetBattle();
    this.practice = false;
    this.player.position.z = 1.55;
    this.boss.position.z = -1.62;
    this.state = 'TITLE';
    this.hud.state(this.state);
    this.hud.announce('', 'title');
    document.getElementById('start').focus();
  }

  closeMenus() {
    if (this.keyGuide.open) this.keybindPanel.close();
    if (this.skillGuide.open) this.skillGuide.close();
    this.pauseMenu.close();
  }

  openPause() {
    if(this.state!=='COMBAT'||this.transitioning)return;
    this.gamepad.clearInput();
    this.gamepad.stopHaptics();
    if (this.boss.cancelGuardCounter()) this.drawFrozen = true;
    this.state = 'PAUSED';
    this.paused = this.camera.dragging = false;
    this.keys.clear();
    this.player.pendingCombo = null;
    this.touch.reset();
    this.audio.pausePlayback(true);
    this.hud.state(this.state);
    document.getElementById('pause-difficulty').textContent = '当前难度：' + this.difficulty.label;
    this.pauseMenu.showModal();
    if(document.pointerLockElement)document.exitPointerLock();
  }

  async resume() {
    if(this.state!=='PAUSED'||this.transitioning||this.touch.portrait)return;
    await this.audio.pausePlayback(false);
    if(this.state!=='PAUSED'||this.transitioning||this.touch.portrait)return;
    this.closeMenus();
    this.camera.orbit = this.camera.lift = 0;
    this.lastFrame = undefined;
    this.state = 'COMBAT';
    this.hud.state(this.state);
  }

  bindDifficulty() {
    const options = document.getElementById('difficulty-options');
    const description = document.getElementById('difficulty-description');
    const existing = [...options.querySelectorAll('button')];
    const entries = Object.entries(DIFFICULTY_PRESETS);
    const buttons = entries.map(([key, preset], index) => {
      const button = existing[index] ?? document.createElement('button');
      button.type = 'button';
      button.textContent = preset.label;
      button.disabled = false;
      if (!existing[index]) options.append(button);
      return { button, key, preset };
    });
    const select = (key, preset) => {
      this.difficulty = preset;
      options.dataset.selected = key;
      description.textContent = preset.desc;
      for (const option of buttons) option.button.setAttribute('aria-pressed', String(option.key === key));
    };
    for (const {button,key,preset} of buttons) button.addEventListener('click', () => {
      if (this.state === 'TITLE' && !this.transitioning) select(key, preset);
    });
    select('normal', this.difficulty);
  }

  setFrameFreeze(paused) {
    if (paused) this.boss.cancelGuardCounter();
    if (paused) this.gamepad.stopHaptics();
    this.paused = paused;
    if (this.finale.hasStorm || (this.playable === 'sukuna' && this.sukunaFlow.cinematic)) this.audio.pausePlayback(paused);
    this.keys.clear();
    this.player.pendingCombo = null;
    this.drawFrozen = true;
    if (!paused) {
      this.camera.orbit = this.camera.lift = 0;
      this.camera.dragging = false;
    }
  }

  toggleDebug() {
    this.debugEnabled = !this.debugEnabled;
    this.hud.setDebug(this.debugEnabled);
    this.hud.setSukunaEntry(this.sukunaUnlocked, this.debugEnabled);
    document.getElementById('practice').hidden = !this.debugEnabled;
    document.getElementById('start-auto-battle').hidden = !this.debugEnabled;
    if (!this.debugEnabled) {
      this.setDebugAutoBattle(false);
      this.setDebugNoCooldown(false);
      this.setDebugInvincible(false);
      if (this.paused) this.setFrameFreeze(false);
    }
  }

  setDebugNoCooldown(enabled) {
    if (enabled) this.setDebugAutoBattle(false);
    this.debugNoCooldown = enabled;
    document.getElementById('debug-no-cooldown').textContent = enabled ? '无 CD ON' : '无 CD OFF';
    if (enabled) {
      for (const key of Object.keys(this.player.cooldowns)) this.player.cooldowns[key] = 0;
      this.player.charges = 2;
      this.player.recharge = 0;
      this.player.rctCharges = this.difficulty.rct.maxCharges;
      this.player.rctRecharge = 0;
      this.player.rctCooldown = 0;
    }
  }

  setDebugInvincible(enabled) {
    if (enabled) this.setDebugAutoBattle(false);
    this.debugInvincible = enabled;
    document.getElementById('debug-invincible').textContent = enabled ? '双方无敌 ON' : '双方无敌 OFF';
  }

  setDebugAutoBattle(enabled) {
    if (enabled === this.autoBattle.active) return;
    if (enabled) {
      if (this.playable !== 'gojo' || !this.debugEnabled || this.practice || this.state !== 'COMBAT' || this.touch.active) return;
      this.setDebugNoCooldown(false);
      this.setDebugInvincible(false);
      this.camera.locked = true;
      this.autoBattle.start();
    } else {
      this.autoBattle.stop();
    }
    this.keys.clear();
    this.player.machine.queue.length = 0;
    this.player.pendingCombo = null;
    this.player.pendingSkyBlue = false;
    const button = document.getElementById('debug-auto-battle');
    button.setAttribute('aria-pressed', String(enabled));
    button.textContent = enabled ? '自动战斗 ON' : '自动战斗 OFF';
  }

  startDebugBossAttack(state) {
    this.boss.start(state, true);
    this.debugBossAttack = this.practice;
  }

  openChapter() {
    this.setDebugAutoBattle(false);
    this.keys.clear();
    this.paused = this.camera.dragging = false;
    if (this.finale.victory) this.audio.stopCombatAudio();
    else this.audio.resetPlayback();
    this.state = 'CHAPTER';
    this.hud.state(this.state);
    document.getElementById('return-to-fight').focus({ preventScroll: true });
  }

  bindInputs() {
    const canvas = this.world.renderer.domElement;
    this.bindDifficulty();
    this.bgmControls = [...document.querySelectorAll('[data-bgm-toggle]')];
    for (const button of this.bgmControls) button.addEventListener('click', () => this.toggleBgm());
    document.getElementById('hud-bgm').addEventListener('pointerdown', event => event.preventDefault());
    this.updateBgmControls();
    const qualityControls = [...document.querySelectorAll('[data-render-quality]')];
    for (const select of qualityControls) select.value = this.world.quality;
    for (const control of qualityControls) control.addEventListener('change', () => {
      this.world.setQuality(control.value);
      for (const select of qualityControls) select.value = control.value;
      this.drawFrozen = true;
    });
    document.getElementById('start').addEventListener('click', () => this.start(false, 'gojo'));
    for (const id of ['start-sukuna', 'play-sukuna-mode']) {
      const button = document.getElementById(id);
      button.addEventListener('click', () => {
        if (!this.touch.active && !button.hidden && (this.sukunaUnlocked || this.debugEnabled)) this.start(false, 'sukuna');
      });
    }
    document.getElementById('practice').addEventListener('click', () => { if(this.debugEnabled)this.start(true, 'gojo'); });
    document.getElementById('start-auto-battle').addEventListener('click', () => {
      if (this.debugEnabled && this.state === 'TITLE' && !this.touch.active) this.start(false, 'gojo', true);
    });
    document.getElementById('debug-auto-battle').addEventListener('click', () => {
      if (!this.transitioning) this.setDebugAutoBattle(!this.autoBattle.active);
    });
    document.getElementById('restart').addEventListener('click', () => this.start(this.practice));
    document.getElementById('result-title').addEventListener('click', () => this.returnToTitle());
    document.getElementById('return-to-fight').addEventListener('click', () => this.start(this.practice));
    for(const id of ['title-controls','pause-controls']){
      document.getElementById(id).addEventListener('click', () => this.keybindPanel.open());
    }
    const titleSkills = document.getElementById('title-skills');
    const closeSkillGuide = () => {
      if (!this.skillGuide.open) return;
      this.skillGuide.close();
      if (this.state === 'TITLE') titleSkills.focus();
    };
    titleSkills.addEventListener('click', () => {
      if (this.state !== 'TITLE' || this.transitioning) return;
      this.skillGuide.showModal();
      document.getElementById('close-skill-guide').focus();
    });
    document.getElementById('close-skill-guide').addEventListener('click', closeSkillGuide);
    this.skillGuide.addEventListener('click', event => { if (event.target === this.skillGuide) closeSkillGuide(); });
    this.skillGuide.addEventListener('cancel', event => { event.preventDefault(); closeSkillGuide(); });
    this.pauseMenu.addEventListener('cancel', event => { event.preventDefault();this.resume(); });
    document.getElementById('resume-fight').addEventListener('click', () => this.resume());
    document.getElementById('reset-fight').addEventListener('click', () => this.start(this.practice));
    document.getElementById('return-to-title').addEventListener('click', () => this.returnToTitle());
    document.getElementById('continue-story').addEventListener('click', () => {
      if(!this.finale.victory||this.transitioning)return;
      this.openChapter();
    });
    let resizePending=false;
    const resize=()=>{
      if(resizePending)return;
      resizePending=true;
      requestAnimationFrame(()=>{
        resizePending=false;
        this.touch.updateViewport();
        this.world.resize();
        this.drawFrozen=true;
      });
    };
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', resize);
    this.resizeObserver = new ResizeObserver(resize);
    this.resizeObserver.observe(document.getElementById('viewport-clip'));
    window.addEventListener('blur', () => {
      this.keys.clear();
      this.player.pendingCombo = null;
      this.touch.reset();
    });
    document.addEventListener('contextmenu', event => {
      if (this.touch.active || this.keyGuide.open || this.state === 'COMBAT' || this.keybinds.actionFor('Mouse2')) event.preventDefault();
    });
    document.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse') this.hud.useGamepad(false);
    });
    document.addEventListener('keydown', event => this.keydown(event));
    document.addEventListener('keyup', event => this.keys.delete(event.code));
    window.addEventListener('pointerup', event => this.keys.delete(`Mouse${event.button}`));
    window.addEventListener('pointercancel', () => this.keys.clear());
    document.addEventListener('pointerlockchange', () => {
      const locked = Boolean(document.pointerLockElement);
      if(this.pointerLocked&&!locked&&this.state==='COMBAT'&&!this.transitioning){
        this.pointerExitPauseAt = performance.now();
        this.openPause();
      }
      this.pointerLocked = locked;
    });
    canvas.addEventListener('pointerdown', event => {
      if (this.touch.active && event.pointerType !== 'mouse') { event.preventDefault(); return; }
      if (this.state !== 'COMBAT' || this.transitioning || !this.paused || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      this.camera.dragging = true;
    });
    // Mouse Pointer Events report only the first button down and the last button up.
    canvas.addEventListener('mousedown', event => {
      if (!this.paused) this.pressAction(event, `Mouse${event.button}`);
    });
    window.addEventListener('mouseup', event => this.keys.delete(`Mouse${event.button}`));
    canvas.addEventListener('pointermove', event => {
      if (!this.paused || !this.camera.dragging) return;
      this.camera.orbit = MathUtils.clamp(this.camera.orbit - event.movementX * .009, -Math.PI, Math.PI);
      this.camera.lift = MathUtils.clamp(this.camera.lift + event.movementY * .035, -1, 7);
    });
    canvas.addEventListener('lostpointercapture', () => { this.camera.dragging = false; });
  }

  keydown(event) {
    const { code } = event;
    if (!event.repeat) this.hud.useGamepad(false);
    const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code)?.[1];
    const browserModifier = event.ctrlKey || event.altKey || event.metaKey;
    const debugChord = event.shiftKey && !browserModifier && /^Digit[6-9]$/.test(code)
      && !this.keybinds.actionFor(code) ? digit : undefined;
    const guideOpen = this.keyGuide.open || this.skillGuide.open;
    if (debugChord === '9' && !guideOpen) {
      event.preventDefault();
      if (!event.repeat) {
        if (this.state === 'GAMEOVER' || this.state === 'CHAPTER') this.hud.toggleResultDebug();
        else this.toggleDebug();
      }
      return;
    }
    if (this.touch.portrait || (digit && browserModifier)) return;
    if (code === 'Escape' && (guideOpen || this.state === 'COMBAT' || this.state === 'PAUSED')) {
      event.preventDefault();
      if(event.repeat)return;
      if(this.keyGuide.open)this.keybindPanel.close();
      else if(this.skillGuide.open){
        this.skillGuide.close();
        if(this.state==='TITLE')document.getElementById('title-skills').focus();
      }
      else if(this.state==='PAUSED'){
        if(performance.now()-this.pointerExitPauseAt>=140)this.resume();
      }else this.openPause();
      return;
    }
    if (this.pressAction(event, code) || guideOpen || (!this.debugEnabled && !this.hud.resultDebug) || this.transitioning) return;
    if (!digit || (event.shiftKey && !debugChord)) return;
    const command = debugChord ? `Shift+${digit}` : digit;
    event.preventDefault();
    if (event.repeat) return;
    if (this.playable === 'sukuna') {
      if (this.state !== 'COMBAT') return;
      if (command === '5') this.setFrameFreeze(!this.paused);
      else if (!this.paused) {
        if (command === '1') {
          const active = this.boss.toggleInfinity();
          this.announce(active ? '五条悟开启无下限。' : '五条悟关闭无下限。', 'sukuna-debug');
        } else if (command === '3') this.player.advanceAdaptation(100, true);
        else if (command === '4') this.player.forceBlack = true;
        else if (command === '6') this.sukunaFlow.debugAdvance();
        else if (command === '8') this.sukunaFlow.debugWorld();
        else if (command === 'Shift+6') this.setDebugInvincible(!this.debugInvincible);
        else if (command === 'Shift+7') this.setDebugNoCooldown(!this.debugNoCooldown);
        else if (command === 'Shift+8' && !this.sukunaFlow.stopsCombat) this.boss.startDebugStrike();
      }
      return;
    }
    if (command === '0' && ['COMBAT','GAMEOVER'].includes(this.state)) {
      this.openChapter();
      return;
    }
    if (this.state !== 'COMBAT') return;
    if (command === '5') { this.setFrameFreeze(!this.paused); return; }
    if (this.paused || this.finale.cinematic) return;
    if (command === '6') { this.domain.advance(); return; }
    if (command === '7') { this.domain.zero(); return; }
    if (this.domain.cinematic) return;
    if(command==='8'&&this.finale.state==='IDLE'){
      this.domain.clearMoves();
      this.domain.reset();
      this.domain.endDomains(true);
      return;
    }
    switch (command) {
      case '1': this.startDebugBossAttack('DOMAIN_AMP_RUSH'); break;
      case '2': this.startDebugBossAttack('DISMANTLE'); break;
      case '3':
        if (this.boss.turns < 4) this.boss.turn();
        if (this.domain.phase === 1) this.announce(`魔虚罗法阵转动（${this.boss.turns}/4）。`, 'wheel');
        break;
      case '4': this.player.forceBlack = true; break;
      case '9': this.boss.endgameArts.forceSpaceSlash(); break;
      case 'Shift+6': this.setDebugInvincible(!this.debugInvincible); break;
      case 'Shift+7': this.setDebugNoCooldown(!this.debugNoCooldown); break;
      case 'Shift+8': this.startDebugBossAttack('DEBUG_MELEE'); break;
    }
  }

  pressAction(event, code) {
    const action = this.keybinds.actionFor(code);
    if (!action || this.keyGuide.open || this.skillGuide.open) return false;
    const combat = this.state === 'COMBAT' && !this.transitioning;
    if (!combat && action !== 'toggleMute') return true;
    event.preventDefault();
    if (event.repeat || this.keys.has(code)) return true;
    if (action === 'toggleMute') {
      this.toggleBgm();
      return true;
    }
    if (this.paused || this.finale.cinematic) return true;
    this.keys.add(code);
    this.performAction(action, event.timeStamp);
    return true;
  }

  toggleBgm() {
    this.audio.toggleMusic();
    this.updateBgmControls();
  }

  updateBgmControls() {
    const enabled = this.audio.bgmEnabled;
    for (const button of this.bgmControls) {
      button.setAttribute('aria-pressed', String(enabled));
      button.textContent = enabled ? 'BGM ON' : 'BGM OFF';
    }
    document.getElementById('music-status').value = enabled ? '开启' : '关闭';
  }

  performAction(action, stamp, comboWindow) {
    if (!this.autoBattle.active) this.applyAction(action, stamp, comboWindow);
  }

  applyAction(action, stamp, comboWindow) {
    if (this.playable === 'sukuna') {
      const flow = this.sukunaFlow;
      if (flow.cinematic || flow.victory || (flow.reacting && action !== 'domain')) return;
      if (action === 'domain') flow.pressG();
      else if (action === 'brainReset') flow.repair();
      else if (action === 'purple') {
        if (flow.canExecute) flow.triggerWorldExecution();
        else this.player.requestPurple();
      } else if (Object.hasOwn(bufferedActions, action)) this.player.buffer(bufferedActions[action], stamp, comboWindow);
      else if (action === 'toggleLock') this.camera.locked = !this.camera.locked;
      else if (action === 'rct') this.player.triggerRct();
      return;
    }
    if (this.domain.cinematic) return;
    if (action === 'red' && this.finale.canDetonate) this.finale.fire();
    else if (Object.hasOwn(bufferedActions, action)) this.player.buffer(bufferedActions[action], stamp, comboWindow);
    else if (action === 'purple') this.player.requestPurple();
    else if (action === 'toggleLock') this.camera.locked = !this.camera.locked;
    else if (action === 'domain') this.domain.pressG();
    else if (action === 'brainReset') this.domain.repair();
    else if (action === 'rct') this.player.triggerRct();
  }

  stepSukuna(dt) {
    if (this.transitioning) return;
    const flow = this.sukunaFlow;
    this.time += dt;
    const stopped = flow.stopsCombat;
    flow.tick(dt);
    if (stopped || flow.stopsCombat) {
      this.world.arena.update(dt);
      return;
    }
    this.player.updateStatus(dt);
    this.boss.updateStatus(dt);
    const blocked = Math.min(this.effects.hitStop, dt);
    this.effects.hitStop -= blocked;
    this.fighterBalance += dt - blocked;
    if (this.fighterBalance + 1e-8 >= STEP) {
      this.fighterBalance -= STEP;
      this.player.updateFighter(STEP);
      if (this.boss.hp > 0 && this.effects.hitStop <= 0) this.boss.updateFighter(STEP);
      this.player.updateProjectiles(STEP);
      if (this.boss.hp > 0) this.boss.updateProjectiles(STEP);
    }
    this.world.arena.update(dt);
  }

  step(dt) {
    if (this.playable === 'sukuna') { this.stepSukuna(dt); return; }
    if (this.autoBattle.active && !this.transitioning && this.player.hp > 0) this.autoBattle.update();
    this.time += dt;
    if(this.finale.cinematic){this.finale.update(dt);return;}
    this.domain.tick(dt);
    if (this.domain.cinematic) {
      this.domain.pose(dt);
      this.world.arena.update(dt);
      return;
    }
    if (this.player.hp<=0) { this.epilogue ||= .64; return; }
    this.player.updateStatus(dt);
    this.boss.updateStatus(dt);
    const blocked = Math.min(this.effects.hitStop, dt);
    this.effects.hitStop -= blocked;
    this.fighterBalance += dt - blocked;
    const behind = this.fighterBalance + 1e-8 < STEP;
    if (!behind) {
      this.fighterBalance -= STEP;
      if (this.boss.state === 'STALK_STRAFE') this.debugBossAttack = false;
      this.player.updateFighter(STEP);
      if (this.effects.hitStop <= 0 && this.boss.hp > 0) {
        if(this.domain.reacting)this.boss.actor.update(STEP,'domain_sign',1-this.domain.reactionLeft/this.domain.reactionWindow);
        else if(this.domain.state==='VOID_HIT')this.boss.actor.update(STEP,'hit_react',.30);
        else if(this.practice && !this.debugBossAttack && !this.boss.guarding && !this.boss.guardBreaking && !this.boss.guardCountering
          && !this.boss.airborne && this.boss.position.y <= 0 && this.boss.knockback.lengthSq() <= .02 && this.boss.stun <= 0)
          this.boss.actor.update(STEP,'idle');
        else this.boss.updateFighter(STEP);
      }
    }
    this.player.updateTechniques(dt, behind || this.effects.hitStop > 0);
    if(this.domain.resolveFirstBar())return;
    if(!this.finale.cinematic){
      if(!this.practice || this.boss.slashes.length)this.boss.updateSlashes(dt);
      if(!this.practice || this.boss.endgameArts.windup || this.boss.endgameArts.shots.length)
        this.boss.endgameArts.update(dt);
    }
    if(this.player.hp>0 && !this.finale.cinematic)this.finale.update(dt);
    this.world.arena.update(dt);
    if (this.player.hp === 0) {
      this.player.machine.queue.length = 0;
      this.epilogue ||= .64;
    }
  }

  beginDefeat() {
    this.setDebugAutoBattle(false);
    this.gamepad.clearInput();
    this.gamepad.stopHaptics();
    this.boss.cancelGuardCounter();
    this.player.stopRct();
    this.keys.clear();
    this.touch.reset();
    if (this.playable === 'sukuna') {
      this.sukunaPlayer.clearMoves();
      this.gojoBoss.clearMoves();
      this.sukunaFlow.releaseStage();
    }
    this.state = 'DEFEAT_TRANSITION';
    this.hud.state(this.state);
    this.audio.fadeDefeat();
    window.setTimeout(() => {
      if (this.state === 'DEFEAT_TRANSITION') this.finish(false);
    }, 350);
  }

  finish(won){
    this.setDebugAutoBattle(false);
    this.gamepad.clearInput();
    this.gamepad.stopHaptics();
    this.boss.cancelGuardCounter();
    this.player.stopRct();
    this.keys.clear();
    this.state='GAMEOVER';
    this.justUnlockedSukuna = won === true && this.playable === 'gojo' && !this.sukunaUnlocked
      && this.difficulty === DIFFICULTY_PRESETS.hard && !this.practice && !this.debugInvincible && !this.debugNoCooldown;
    if (this.justUnlockedSukuna) {
      this.sukunaUnlocked = true;
      saveSukunaUnlock();
      this.hud.setSukunaEntry(true, this.debugEnabled);
    }
    this.hud.setSukunaResult(won && this.playable === 'gojo' && (this.sukunaUnlocked || this.debugEnabled), this.justUnlockedSukuna);
    if (!won) this.audio.resetPlayback();
    else this.audio.stopPurpleChantVoice();
    if(!this.finale.victory){
      if (won) this.audio.stopCombatAudio();
      if (this.playable === 'gojo') this.finale.reset();
      else {
        this.sukunaPlayer.clearMoves();
        this.gojoBoss.clearMoves();
        const keepScorch = won && this.sukunaFlow.victory;
        this.sukunaFlow.releaseStage(keepScorch);
        if (!keepScorch) this.effects.clearTransient();
      }
    }
    this.hud.state(this.state,won,{time:this.time,blackFlashes:this.player.blackFlashes,repairs:this.playable === 'sukuna' ? this.sukunaFlow.brainDamage : this.domain.brainDamage,difficulty:this.difficulty.label});
    document.getElementById('restart').focus({preventScroll:true});
  }

  frame(now) {
    if (this.state === 'COMBAT' && this.player.hp <= 0) this.beginDefeat();
    this.gamepad.update(now, Math.min(.05, Math.max(0, (now - (this.lastFrame ?? now)) / 1000)));
    const frozen = this.frozen;
    const sukuna = this.playable === 'sukuna';
    const domain = sukuna ? this.sukunaFlow : this.domain;
    const rawDt = frozen ? 0 : Math.max(0,(now - (this.lastFrame ?? now)) / 1000);
    const dt = Math.min(.05,rawDt);
    if (this.state === 'COMBAT' && !frozen && this.player.perfectDodgeTimer > 0) {
      if (domain && (domain.cinematic || this.finale.cinematic || domain.reacting)) this.player.perfectDodgeTimer = 0;
      else this.player.perfectDodgeTimer = Math.max(0, this.player.perfectDodgeTimer - rawDt);
    }
    const dodgeScale = !domain?.reacting && !domain?.cinematic && !this.finale.cinematic && this.player.perfectDodgeTimer > 0 ? .28 : 1;
    const timeScale = (domain?.timeScale ?? 1) * dodgeScale;
    this.lastFrame = now;
    if (this.state === 'COMBAT' && !frozen) {
      if (this.epilogue > 0) {
        this.epilogue -= dt;
        this.player.updateStatus(dt);
        this.boss.updateStatus(dt);
        if (this.epilogue <= 0) {
          this.finish(this.boss.hp<=0);
        }
      } else {
        if (domain) {
          domain.advanceRealtime(rawDt);
          if (!sukuna) this.finale.advanceChant(rawDt);
        }
        this.accumulator += dt*timeScale;
        while (this.accumulator + 1e-8 >= STEP && this.epilogue === 0 && this.state==='COMBAT') {
          this.step(STEP);
          this.accumulator -= STEP;
        }
      }
      if (this.state === 'COMBAT' && this.player.hp <= 0) this.beginDefeat();
    } else if (this.state === 'TITLE') {
      this.player.actor.update(dt);
      this.boss.actor.update(dt);
      this.boss.updateStatus(dt);
    }
    if (!frozen && !this.victoryRendered) {
      const worldDt=domain?.state==='ZERO' ? dt*.08 : dt*timeScale;
      this.player.actor.updateHitFeedback(dt);
      this.boss.actor.updateHitFeedback(dt);
      const sprinting = this.state === 'COMBAT' && !domain?.cinematic && !this.finale.cinematic
        && MathUtils.clamp((this.player.moveSpeed - 9.2) / 3.4, 0, 1) * .20;
      this.effects.speedAmbient = MathUtils.lerp(this.effects.speedAmbient, sprinting || 0, 1 - Math.exp(-10 * dt));
      this.effects.update(worldDt, dt);
      this.world.domain.update(worldDt);
      this.flames.update(worldDt,this.finale.cinematic || this.finale.victory || sukuna && domain.victory
        || domain?.cinematic && domain.state!=='REVEAL',
        sukuna ? this.sukunaFlameFighters : undefined);
    }
    this.effects.debris.mesh.visible=this.world.theme!=='unlimited_void'&&!this.finale.hasStorm&&!this.finale.scorched;
    if(this.state!=='PAUSED'){
      this.camera.update(dt, this.player.position, this.boss.position, this.state, frozen, domain, this.player.moveSpeed);
      this.sukunaBoss.alignWheel();
    }
    if (sukuna) this.hud.updateSukuna(this.player, this.boss, this.camera.locked, this.paused, this.sukunaFlow);
    else this.hud.update(this.player, this.boss, this.camera.locked, this.paused, this.domain, this.finale, this.practice && this.debugEnabled, this.touch.active);
    this.touch.update();
    this.hud.hud.dataset.impact=this.effects.invertFrames>0 || sukuna && domain.comicFlash;
    if ((!frozen && !this.victoryRendered) || this.camera.dragging || this.drawFrozen) {
      if (!frozen && !this.transitioning && !document.hidden && !domain.cinematic && !this.finale.cinematic)
        this.world.sampleFrame(rawDt);
      this.effects.prepareRender();
      if (sukuna) domain.prepareRender();
      else this.world.prepareFinale(this.finale);
      this.world.render(dt);
      if (!frozen) {
        this.effects.afterRender();
        if (sukuna) domain.afterRender();
        else this.finale.afterRender();
      }
      if(this.finale.victory || sukuna && this.sukunaFlow.victory)this.victoryRendered=true;
      if(!frozen)this.hud.afterRender();
      this.drawFrozen = false;
    }
    requestAnimationFrame(this.frame);
  }
}

async function boot() {
  const button = document.getElementById('start');
  try {
    await loadCharacterPack();
    const world = new SceneManager(document.getElementById('arena'), usesTouchControls());
    window.__setBootProgress?.(88,'正在解析角色与新宿战场…');
    const actors = await loadActors();
    const session = new Shinjuku(world, actors);
    await new Promise(resolve => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      requestAnimationFrame(finish);
      setTimeout(finish, 120);
    });
    if(document.body.dataset.boot==='error')return null;
    window.__setBootProgress?.(100,'加载完成');
    document.body.dataset.boot='ready';
    button.textContent='迎战';
    for(const control of document.querySelectorAll('#start, #title-skills, #title-controls, #practice, #start-auto-battle, #start-sukuna, #cover [data-render-quality], #difficulty-options button')) control.disabled=false;
    const progress=document.getElementById('boot-progress-wrap');
    progress.dataset.finished='true';
    setTimeout(()=>{progress.hidden=true;},190);
    // 后台静默预载中后期场景（伏魔御厨子/立绘/结局 CG）与音频包，绝不阻塞首屏迎战
    void loadScenePack().then(() => {
      session.hud.attachImages();
      return loadShrineAsset();
    }).then(shrine => {
      if (shrine) world.domain.setShrine(shrine);
    });
    void loadAudioPack();
    return session;
  } catch (error) {
    window.__failBoot?.();
    const fatal = document.getElementById('fatal');
    fatal.textContent = '无法启动 3D 场景。请使用支持 WebGL 2 的桌面浏览器。';
    fatal.hidden = false;
    console.error(error);
    return null;
  }
}

export const game = boot();
