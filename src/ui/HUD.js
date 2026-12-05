import { DOMAIN_VO_CONFIG } from '../audio/AudioManager.js';
import { ACTIONS } from '../combat/GojoController.js';
import { SUKUNA_ACTIONS, SUKUNA_AMPLIFICATION, SUKUNA_DASH_RECHARGE } from '../combat/SukunaController.js';
import { embeddedAssets } from '../assets/EmbeddedAssets.js';
import { touchLabels } from '../input/TouchControls.js';
import { GAMEPAD_LABELS } from '../input/GamepadManager.js';

const get = id => document.getElementById(id);
const text = (element, value) => { if (element.textContent !== value) element.textContent = value; };

export class HUD {
  constructor(keybinds) {
    this.keybinds = keybinds;
    this.usingGamepad = false;
    const staticLabels = { pause: 'ESC', confirm: 'ENTER', back: 'Esc' };
    this.label = action => (this.usingGamepad ? GAMEPAD_LABELS[action] : staticLabels[action]) ?? keybinds.getLabel(action);
    this.cover = get('cover');
    this.gameover = get('gameover');
    this.sukunaEntry = get('start-sukuna');
    this.sukunaResult = get('play-sukuna-mode');
    this.sukunaBanner = get('sukuna-unlock-banner');
    this.hud = get('hud');
    this.debugPanel = get('debug-panel');
    this.debugBadge = get('debug-badge');
    this.debugEnabled = this.resultDebug = false;
    this.result = get('result');
    this.narration = get('narration');
    this.narrationLine = '';
    this.freeze = get('freeze');
    this.lock = get('lock');
    this.flow = get('flow');
    this.flowSeconds = this.flow.querySelector('output');
    this.infinite = get('infinity');
    this.amp = get('amp');
    this.playerStatus = this.infinite.closest('.fighter-status');
    this.bossStatus = this.amp.closest('.fighter-status');
    this.playerStatusLine = this.infinite.parentElement;
    this.bossStatusLine = this.amp.parentElement;
    this.fighterTitles = [...this.hud.querySelectorAll('.fighter h2')];
    this.flash = get('black-flash');
    this.autoGuard = get('auto-guard');
    this.guardBreak = get('guard-break');
    this.adaptation = get('adaptation');
    this.adaptPips = [...this.adaptation.querySelectorAll('i')];
    this.adaptValue = this.adaptation.querySelector('output');
    this.combo = get('combo');
    this.domainStatus=get('domain-status');
    this.domainLabel=get('domain-label');
    this.domainClock=get('domain-clock');
    this.shellMeter=get('shell-meter');
    this.shrineMeterRow=get('shrine-meter-row');
    this.shrineMeter=get('shrine-meter');
    this.shrineValue=get('shrine-value');
    this.domainChips=['domain-chip','simple-chip','repair-chip'].map(id=>{
      const element=get(id);
      return {element,value:element.querySelector('output')};
    });
    this.cutscene=get('domain-cutscene');
    this.panels=[...this.cutscene.children];
    this.sealGojoStamp=get('seal-gojo-stamp');
    this.sealSukunaStamp=get('seal-sukuna-stamp');
    this.reducedMotionQuery=window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
    this.sealFlashFrames=0;
    this.sealActive=false;
    this.finalePanel=get('finale-status');
    this.finaleLabel=this.finalePanel.querySelector('strong');
    this.finaleValue=this.finalePanel.querySelector('output');
    this.finaleMeter=this.finalePanel.querySelector('.domain-meter');
    this.chantVerses=get('chant-verses');
    this.finaleIncantation=get('finale-incantation');
    this.finaleBlastTitle=get('finale-blast-title');
    this.finaleWhiteout=get('finale-whiteout');
    this.sukunaFade=get('sukuna-final-fade');
    this.summary=get('battle-summary');
    this.story=get('continue-story');
    this.chapter=get('chapter-ending');
    this.victoryArt=get('victory-cg');
    this.defeatArt=get('defeat-cg');
    this.defeatCaption=get('defeat-caption');
    this.practiceHint=get('practice-hint');
    this.cutinFlashFrames=0;
    this.cutinRevealed=false;
    this.react=get('domain-react');
    this.reactClock=this.react.querySelector('output');
    this.reactCall=this.react.querySelector('[data-react-call]');
    this.reactDesktop=this.react.querySelector('[data-react-desktop]');
    this.reactTouch=this.react.querySelector('[data-react-touch]');
    this.rctChip=get('rct-chip');
    this.rctValue=this.rctChip.querySelector('output');
    this.cutinImages={};
    for(const name of ['gojo','sukuna']){
      const image=this.cutscene.querySelector('.cutin-'+name+' img');
      image.addEventListener('load',()=>{image.hidden=false;image.parentElement.dataset.loaded='true';});
      image.addEventListener('error',()=>{image.hidden=true;delete image.parentElement.dataset.loaded;});
      this.cutinImages[name]=image;
    }
    this.attachImages();
    this.chips = ['dash-chip', 'blue-chip', 'red-chip', 'purple-chip'].map(id => {
      const element = get(id);
      return { element, value: element.querySelector('output') };
    });
    this.skillNames = [...this.chips, ...this.domainChips, { element: this.rctChip }]
      .map(({ element }) => ({ label: element.querySelector('span'), original: element.querySelector('span').textContent }));
    this.bars = ['player', 'boss'].map(id => {
      const meter = get(`${id}-meter`);
      return { meter, fill: meter.querySelector('.health-fill') ?? meter.firstElementChild, number: get(`${id}-hp`), previous: -1 };
    });
    this.bossPhases=get('boss-phases');
    this.phasePips=[...this.bossPhases.children];
    this.bossPhaseBadge=get('boss-phase-badge');
    this.bossPhaseText=this.bossPhaseBadge.firstElementChild;
    this.bossFloorMark=get('boss-floor-mark');
    this.bossLastPhase=1;
    this.bossLastRatio=1;
    this.keyLabels = [...document.querySelectorAll('[data-key-label]')];
    this.purpleKeys = [...document.querySelectorAll('#purple-keys, [data-purple-keys]')];
    this.movementKeys = [...document.querySelectorAll('#movement-keys, [data-movement-keys]')];
    this.debugKeys = [...this.debugPanel.querySelectorAll('.debug-digits kbd')].map(element => [element, element.textContent]);
    this.updateKeyLabels();
  }

  attachImages() {
    const images = embeddedAssets.images;
    if (!images) return;
    this.setResultImages();
    if (images.defeatCG && !get('chapter-cg').getAttribute('src')) get('chapter-cg').src = images.defeatCG;
    const sukunaCg = get('chapter-sukuna-cg');
    if (images.chapterSukunaCG && sukunaCg && !sukunaCg.getAttribute('src')) sukunaCg.src = images.chapterSukunaCG;
    for (const name of ['gojo', 'sukuna']) {
      const el = this.cutinImages[name];
      if (images[name] && el && !el.getAttribute('src')) el.src = images[name];
    }
  }

  setResultImages() {
    const images = embeddedAssets.images;
    const victory = this.sukunaMode ? images?.chapterSukunaCG || images?.defeatCG : images?.victoryCG;
    const defeat = this.sukunaMode ? images?.victoryCG : images?.defeatCG;
    if (victory && this.victoryArt.getAttribute('src') !== victory) this.victoryArt.src = victory;
    if (defeat && this.defeatArt.getAttribute('src') !== defeat) this.defeatArt.src = defeat;
    this.victoryArt.alt = this.sukunaMode ? '漫画分镜，两面宿傩胜出' : '漫画分镜，五条悟站在新宿废墟中';
  }

  useGamepad(active) {
    if (this.usingGamepad === active) return;
    this.usingGamepad = active;
    document.body.dataset.input = active ? 'gamepad' : 'keyboard';
    this.updateKeyLabels();
  }

  updateKeyLabels() {
    for (const element of this.keyLabels) {
      const label = this.label(element.dataset.keyLabel);
      text(element, element.hasAttribute('data-brackets') ? `[${label}]` : label);
      element.dataset.long = label.length >= 5;
    }
    const keyboardCombo = `${this.label('blue')}+${this.label('red')}`;
    const combination = this.usingGamepad ? GAMEPAD_LABELS.purple : keyboardCombo;
    for (const purple of this.purpleKeys) {
      const label = this.usingGamepad && purple.hasAttribute('data-purple-keys') ? 'Y / RB+RT' : combination;
      text(purple, label);
      purple.dataset.long = label.length >= 5;
    }
    const movement = ['moveForward', 'moveBackward', 'moveLeft', 'moveRight'].map(this.label);
    const movementLabel = movement.join(movement.some(label => label.length > 1) ? ' ' : '');
    const moveText = this.usingGamepad ? 'LS' : movementLabel === 'WSAD' ? 'WASD' : movementLabel;
    for (const element of this.movementKeys) text(element, moveText);
    const debugLabel = digit => !this.keybinds.actionFor(`Digit${digit}`) ? digit
      : !this.keybinds.actionFor(`Numpad${digit}`) ? `小键盘${digit}` : '';
    for (const [element, digit] of this.debugKeys) text(element, debugLabel(digit) || '—');
    [...this.debugPanel.querySelectorAll('.sukuna-debug-digits kbd')]
      .forEach((element, i) => text(element, debugLabel(['1', '3', '4', '5', '6', '8'][i]) || '—'));
    const finale = debugLabel('8');
    text(this.practiceHint, finale ? `无 AI 测试 · [${finale}] 直达终局` : '无 AI 测试');
    const freeze = debugLabel('5');
    text(this.freeze.querySelector('span'), freeze ? `拖拽观察 · [${freeze}] 恢复` : '拖拽观察 · [Shift+9] 恢复');
  }

  setDebug(enabled) {
    this.debugEnabled = enabled;
    this.syncDebug();
  }

  toggleResultDebug() {
    this.resultDebug = !this.resultDebug;
    this.syncDebug();
  }

  syncDebug() {
    const { state } = document.body.dataset;
    const results = state === 'GAMEOVER' || state === 'CHAPTER';
    const combat = state === 'COMBAT' || state === 'PAUSED';
    const visible = results ? this.resultDebug : this.debugEnabled && state !== 'DEFEAT_TRANSITION';
    this.debugBadge.hidden = !visible;
    this.debugPanel.hidden = !visible || !(combat || results);
    document.body.toggleAttribute('data-result-debug', results && visible);
  }

  setSukunaEntry(unlocked, debug) {
    this.sukunaEntry.hidden = !unlocked && !debug;
    text(this.sukunaEntry, unlocked ? '诅咒之王 · 宿傩篇' : '宿傩篇 [DEBUG]');
  }

  setSukunaResult(visible, justUnlocked) {
    this.sukunaResult.hidden = !visible;
    this.sukunaBanner.hidden = !justUnlocked;
  }

  setPlayable(playable) {
    const sukuna = this.sukunaMode = playable === 'sukuna';
    const names = sukuna ? ['两面宿傩', '五条悟'] : ['五条悟', '两面宿傩'];
    for (let i = 0; i < names.length; i++) {
      text(this.fighterTitles[i], names[i]);
      this.bars[i].meter.setAttribute('aria-label', `${names[i]}生命值`);
      this.bars[i].previous = -1;
    }
    const labels = ['瞬步', '解', '领域展延', '穿血', '伏魔御厨子', '体术架防', '烧脑重置', '反转术式'];
    this.skillNames.forEach(({ label, original }, i) => text(label, sukuna ? labels[i] : original));
    if (sukuna) {
      this.playerStatus.insertBefore(this.adaptation, this.playerStatusLine);
      this.playerStatusLine.prepend(this.amp);
      this.bossStatusLine.prepend(this.infinite);
    } else {
      this.bossStatus.insertBefore(this.adaptation, this.bossStatusLine);
      this.bossStatusLine.append(this.amp);
      this.playerStatusLine.prepend(this.infinite);
      text(this.amp, '领域展延');
      this.amp.removeAttribute('data-active');
      this.bars[1].meter.removeAttribute('data-healing');
      text(this.autoGuard, '体术招架');
    }
    this.setWorldWords(false);
    delete this.hud.dataset.sukunaFlow;
    delete this.hud.dataset.riftVerse;
    delete this.narration.dataset.sukunaCaption;
    this.sukunaFade.hidden = true;
    this.sukunaFade.style.opacity = 0;
    get('purple-chip').removeAttribute('data-upgraded');
    get('red-chip').removeAttribute('data-amplifying');
    get('red-chip').removeAttribute('title');
    this.debugPanel.querySelector('.debug-digits').hidden = sukuna;
    this.debugPanel.querySelector('.sukuna-debug-digits').hidden = !sukuna;
    text(get('debug-strike-label'), sukuna ? '五条体术' : '宿傩体术');
    this.updateKeyLabels();
  }

  setWorldWords(active) {
    if (this.worldWords === active) return;
    this.worldWords = active;
    const verses = active ? ['龍鱗', '反発', '番の流星'] : ['位相', '波羅蜜', '光之柱'];
    [...this.finaleIncantation.children].forEach((word, i) => text(word, verses[i]));
    text(this.finaleBlastTitle, active ? '世界斩' : '虚式「茈」');
  }

  state(state, won = false, stats) {
    document.body.dataset.state = state;
    this.resultDebug = false;
    this.syncDebug();
    this.cover.hidden = state !== 'TITLE';
    this.hud.hidden = state !== 'COMBAT' && state !== 'PAUSED';
    this.gameover.hidden = state !== 'GAMEOVER';
    this.chapter.hidden=state!=='CHAPTER';
    if (state === 'GAMEOVER') {
      this.gameover.dataset.win=won;
      text(this.result, won ? (this.sukunaMode ? '两面宿傩胜出' : '也就是说，是五条悟赢了') : '战败');
      this.setResultImages();
      this.victoryArt.hidden = !won;
      this.defeatArt.hidden = won;
      this.defeatCaption.hidden=won;
      text(this.defeatCaption, this.sukunaMode ? '五条悟胜出' : '两面宿傩胜出');
      this.summary.hidden=!stats;
      this.story.hidden=!won || this.sukunaMode;
      if(stats){
        const elapsed=Math.floor(stats.time);
        text(get('clear-time'),`${String(Math.floor(elapsed/60)).padStart(2,'0')}:${String(elapsed%60).padStart(2,'0')}`);
        text(get('clear-black'),String(stats.blackFlashes));
        text(get('clear-repairs'),String(stats.repairs));
        text(get('clear-difficulty'),stats.difficulty);
      }
    }
  }

  announce(line, event) {
    this.narrationLine = line;
    this.narration.dataset.event = event;
  }

  health(index, fighter, label) {
    const bar = this.bars[index];
    const hp = Math.ceil(fighter.hp);
    if (bar.previous !== hp || bar.max !== fighter.maxHP) {
      bar.previous = hp;
      bar.max = fighter.maxHP;
      bar.fill.style.width = `${100 * fighter.hp / fighter.maxHP}%`;
      bar.meter.setAttribute('aria-valuenow', hp);
      bar.meter.setAttribute('aria-valuemax', fighter.maxHP);
    }
    text(bar.number, label ?? `${hp} / ${fighter.maxHP}`);
  }

  bossHealth(boss, domain, finale) {
    const bar=this.bars[1];
    const {meter}=bar;
    const phase=domain.phase;
    const reduced=Boolean(this.reducedMotionQuery?.matches);
    const ratio=Math.max(0,Math.min(1,boss.hp/Math.max(1,boss.maxHP)));
    const phaseAge=phase===2 ? boss.game.time-domain.phaseTwoAt : -1;
    const transitioning=!reduced && phase===2 && !finale.executing && boss.hp>0 && phaseAge>=0 && phaseAge<.65;
    const fillProgress=transitioning ? (1-Math.pow(1-Math.min(1,phaseAge/.46),3)) : 1;
    const displayPct=100*ratio*fillProgress;
    const spaceLock=phase===2 && finale.state==='IDLE' && boss.hp>0 && boss.hp<=finale.threshold;
    const execute=finale.executing;
    const label=boss.hp<=0 ? undefined : spaceLock ? '适应临界 · 警戒空间斩' : {
      CLIMAX_41S: '茈 · 斩杀就绪', CHANT: '茈 · 吟唱中', READY: '茈 · 引爆斩杀',
    }[finale.state];
    const pips=(boss.phaseBar===1 && boss.hp>0 ? 1 : 0)+(boss.phaseBar===1 || boss.hp>0 ? 1 : 0);
    const cracking=transitioning && phaseAge<.32;
    this.phasePips[0].dataset.filled=pips===2;
    this.phasePips[1].dataset.filled=pips>=1;
    this.phasePips[0].dataset.broken=pips<2 && !cracking;
    this.phasePips[1].dataset.broken=pips<1;
    this.phasePips[0].dataset.cracking=cracking;
    this.phasePips[1].dataset.cracking=false;
    this.bossPhases.setAttribute('aria-label',`宿傩阶段 ${pips}/2`);
    this.bossPhaseBadge.dataset.phase=phase;
    this.bossPhaseBadge.dataset.transition=transitioning;
    text(this.bossPhaseText,`×${Math.max(1,pips)}`);
    const floorHp=phase===1 ? domain.bossHpFloor : 0;
    const floorRatio=floorHp>0 ? Math.min(1,floorHp/Math.max(1,boss.maxHP)) : 0;
    this.bossFloorMark.hidden=floorRatio<=0;
    if(floorRatio>0){
      this.bossFloorMark.style.setProperty('--floor-ratio',`${floorRatio*100}%`);
      this.bossFloorMark.dataset.hit=boss.hp<=floorHp+1;
    }
    const snapTrail=phase!==this.bossLastPhase || ratio>this.bossLastRatio+1e-4 || transitioning || reduced;
    meter.dataset.snapTrail=snapTrail;
    meter.style.setProperty('--trail',`${displayPct}%`);
    meter.dataset.phase=phase;
    meter.dataset.transition=transitioning;
    if(transitioning)meter.style.setProperty('--sweep',`${displayPct}%`);
    meter.dataset.spaceLock=spaceLock;
    meter.dataset.execute=execute;
    meter.style.setProperty('--finale-ratio',boss.game.difficulty.finaleHpRatio);
    if(label)meter.setAttribute('aria-valuetext',label);
    else meter.removeAttribute('aria-valuetext');
    this.health(1,boss,label);
    if(transitioning){
      bar.fill.style.width=`${displayPct}%`;
      bar.previous=-1;
    }
    this.bossLastPhase=phase;
    this.bossLastRatio=ratio;
  }

  cooldown(index, duration, maxDuration, ready = '就绪') {
    const { element, value } = this.chips[index];
    element.dataset.cooling = duration > 0;
    element.style.setProperty('--progress', `${100 * (1 - duration / maxDuration)}%`);
    text(value, duration > 0 ? `${duration.toFixed(1)}s` : ready);
  }

  updateSukuna(player, boss, locked, paused, flow) {
    this.health(0, player);
    const readyLabel = flow.canExecute ? '世界斩 · 斩杀就绪' : flow.showdown ? '空间斩蓝本解析中' : flow.atThreshold && !flow.executing && !flow.victory ? '处决线 · 法阵适应中' : undefined;
    this.health(1, boss, readyLabel);
    const { meter } = this.bars[1];
    const pips = boss.phaseBar === 1 ? 2 : boss.hp > 0 ? 1 : 0;
    this.bossPhases.setAttribute('aria-label', `五条悟阶段 ${pips}/2`);
    this.phasePips.forEach((pip, i) => {
      pip.dataset.filled = pips >= 2 - i;
      pip.dataset.broken = pips < 2 - i;
      pip.dataset.cracking = false;
    });
    this.bossPhaseBadge.dataset.phase = meter.dataset.phase = boss.phaseBar;
    this.bossPhaseBadge.dataset.transition = meter.dataset.transition = false;
    meter.dataset.spaceLock = flow.atThreshold && !flow.canExecute && !flow.executing && !flow.victory;
    meter.dataset.execute = flow.canExecute || flow.executing;
    meter.dataset.snapTrail = boss.phaseBar !== this.bossLastPhase;
    meter.style.setProperty('--trail', `${100 * boss.hp / boss.maxHP}%`);
    if (readyLabel) meter.setAttribute('aria-valuetext', readyLabel);
    else meter.removeAttribute('aria-valuetext');
    this.bossLastPhase = boss.phaseBar;
    meter.style.setProperty('--finale-ratio', flow.phase === 2 ? flow.threshold / boss.maxHP : 0);
    this.bossFloorMark.hidden = true;

    text(this.bossPhaseText, `×${pips}`);
    meter.dataset.healing = boss.flow > 0 && boss.hp < boss.maxHP;
    this.infinite.dataset.off = !boss.infinityActive;
    text(this.infinite, boss.infinityActive ? '无下限：ACTIVE' : boss.burnoutTimer > 0 ? '无下限：OFF · 熔断' : '无下限：OFF');
    this.adaptation.hidden = false;
    this.adaptation.dataset.paused = player.amplified && !flow.atThreshold;
    this.adaptPips.forEach((pip, i) => { pip.dataset.filled = i < player.turns; });
    text(this.adaptValue, `${player.turns}/4${player.amplified && !flow.atThreshold ? ' PAUSED' : player.turns < 4 ? ` · ${Math.floor(player.adapt)}%` : ''}`);
    this.amp.setAttribute('aria-hidden', 'false');
    this.amp.dataset.active = player.amplified;
    text(this.amp, `领域展延：${player.amplified ? 'ACTIVE' : 'OFF'}`);
    this.flow.hidden = true;
    this.guardBreak.dataset.active = false;
    this.guardBreak.setAttribute('aria-hidden', 'true');
    this.hud.dataset.finaleGuardBreak = false;
    const parried = player.game.time - player.parriedAt < .55;
    this.autoGuard.dataset.active = parried;
    this.autoGuard.setAttribute('aria-hidden', String(!parried));
    text(this.autoGuard, '精防弹反');
    this.freeze.hidden = !paused;
    this.flash.hidden = player.flashText <= 0;
    text(this.lock, `锁定 ${locked ? 'ON' : 'OFF'}`);
    text(this.combo, player.machine.action.startsWith('ATTACK') ? `0${player.machine.action.at(-1)}` : '01–03');

    for (const chip of this.chips) chip.element.dataset.locked = false;
    const [dash, , red, purple] = this.chips;
    dash.element.dataset.cooling = player.charges === 0;
    dash.element.style.setProperty('--progress', `${100 * (1 - player.recharge / SUKUNA_DASH_RECHARGE)}%`);
    text(dash.value, `${player.charges}/2`);
    this.cooldown(1, player.cooldowns.BLUE, SUKUNA_ACTIONS.BLUE.cooldown);
    this.cooldown(2, player.cooldowns.RED, SUKUNA_ACTIONS.RED.cooldown);
    red.element.dataset.amplifying = player.amplified;
    red.element.title = player.amplified ? `再按 ${this.label('red')} 关闭` : '';
    if (player.amplified) {
      red.element.dataset.cooling = false;
      red.element.style.setProperty('--progress', `${100 * player.amplification / SUKUNA_AMPLIFICATION}%`);
      text(red.value, `${player.amplification.toFixed(1)}s · 再按关闭`);
    }
    const snipe = Boolean(player.skyBlueTarget);
    const upgraded = player.turns >= 4 && !snipe;
    text(this.skillNames[3].label, upgraded ? '世界斩' : snipe ? '穿血 · 截苍' : '穿血');
    purple.element.dataset.upgraded = upgraded;
    purple.element.dataset.ready = flow.canExecute || (upgraded || snipe) && player.cooldowns.PURPLE <= 0;
    this.cooldown(3, flow.canExecute ? 0 : player.cooldowns.PURPLE, player.purpleCooldown, flow.canExecute ? '斩杀就绪' : '就绪');

    const [domainChip, guard, repair] = this.domainChips;
    const open = flow.state === 'BEFORE' || flow.reacting;
    domainChip.element.dataset.locked = !open && !flow.canExecute;
    domainChip.element.dataset.on = flow.reacting || flow.canExecute;
    text(domainChip.value, flow.canExecute ? '释放世界斩' : open ? '就绪' : flow.phase === 2 ? '领域封禁' : '交锋中');
    repair.element.dataset.locked = flow.cinematic || flow.brainDamage >= 3;
    text(repair.value, `脑损伤 ${flow.brainDamage}/3`);
    guard.element.dataset.locked = false;
    guard.element.dataset.guard = player.guarding;
    guard.element.style.setProperty('--progress', `${100 * player.guard}%`);
    text(guard.value, `架势 ${Math.ceil(100 * player.guard)}%`);
    this.bars[0].meter.dataset.healing = player.rctActive;
    this.rctChip.dataset.active = player.rctActive;
    this.rctChip.dataset.cooling = player.rctCharges === 0 || player.rctCooldown > 1e-6;
    this.rctChip.dataset.locked = false;
    this.rctChip.style.setProperty('--progress', `${player.rctChargeProgress * 100}%`);
    text(this.rctValue, `${player.rctCharges}/2${player.rctCharges < 2 ? ` · ${player.rctRecharge.toFixed(1)}s` : ''}`);
    this.updateSukunaFlow(flow);
  }

  updateSukunaFlow(flow) {
    this.hud.dataset.sukunaFlow = flow.finaleState === 'IDLE' ? flow.state : flow.finaleState;
    this.react.hidden = !flow.reacting;
    if (flow.reacting) {
      text(this.reactCall, '五条悟正在结印！');
      text(this.reactDesktop, '展开「伏魔御厨子」对抗！');
      text(this.reactClock, `${flow.reactionLeft.toFixed(2)}s`);
      this.react.style.setProperty('--remain', `${100 * flow.reactionLeft / flow.reactionWindow}%`);
    }
    const shrine = flow.state === 'SHRINE_DOMINATE';
    this.domainStatus.hidden = !flow.inClash && !shrine;
    this.domainStatus.dataset.state = flow.state;
    this.shrineMeterRow.hidden = true;
    this.shellMeter.hidden = !flow.inClash;
    if (flow.inClash) {
      text(this.domainLabel, '伏魔御厨子 · 外部切碎无量空处');
      text(this.domainClock, `${Math.ceil(flow.shell)}%`);
      this.meter(this.shellMeter, Math.ceil(flow.shell), 100);
    } else if (shrine) {
      text(this.domainLabel, '伏魔御厨子 · 必中斩击');
      text(this.domainClock, `${flow.shrineLeft.toFixed(1)}s`);
    }
    this.updateCutscene(flow);

    this.practiceHint.hidden = true;
    this.hud.dataset.finaleView = flow.executing || flow.victory;
    this.chantVerses.hidden = true;
    this.hud.dataset.riftVerse = flow.executing ? flow.verseCount : 0;
    this.setWorldWords(flow.executing);
    this.finaleIncantation.hidden = !flow.executing || flow.riftSilenced || flow.verseCount === 0;
    [...this.finaleIncantation.children].forEach((word, i) => { word.hidden = i >= flow.verseCount; });
    this.finaleBlastTitle.hidden = !flow.slashTitleVisible;
    this.finaleWhiteout.hidden = flow.whiteout <= 0;
    this.finaleWhiteout.style.opacity = flow.whiteout;
    this.sukunaFade.hidden = flow.blackout <= 0;
    this.sukunaFade.style.opacity = flow.blackout;
    this.finalePanel.hidden = !flow.canExecute && !flow.showdown;
    this.finalePanel.dataset.ready = flow.canExecute;
    this.finalePanel.dataset.boost = false;
    this.finaleMeter.hidden = !flow.showdown;
    if (flow.showdown) {
      const progress = Math.floor(flow.blueprint);
      text(this.finaleLabel, '空间斩蓝本解析');
      text(this.finaleValue, `${progress}%`);
      this.finaleMeter.style.setProperty('--fill', `${progress}%`);
    } else if (flow.canExecute) {
      const purpleKey = this.usingGamepad ? this.label('purple') : `${this.label('blue')}+${this.label('red')}`;
      const execute = `按 [${purpleKey}] 或 [${this.label('domain')}]`;
      text(this.finaleLabel, flow.game.debugInvincible ? '请先按 [Shift+6] 关闭双方无敌' : `蓝本解析完成 · ${execute}斩断世界！`);
      text(this.finaleValue, '');
    }
    delete this.narration.dataset.finale;
    const narration = typeof this.narrationLine === 'function' ? this.narrationLine(this.label) : this.narrationLine;
    const caption = flow.worldCaption;
    const line = caption || (flow.executing || flow.canExecute || flow.victory || flow.reacting || flow.state === 'SEAL' ? '' : narration);
    if (flow.executing && caption) this.narration.dataset.sukunaCaption = flow.fallen ? 'aftermath' : 'silence';
    else delete this.narration.dataset.sukunaCaption;
    text(this.narration, line);
    this.narration.hidden = !line.trim();
  }

  update(player, boss, locked, paused, domain, finale, practice, touch = false) {
    this.health(0, player);
    this.bossHealth(boss, domain, finale);
    this.bars[0].meter.dataset.healing=player.rctActive||player.healing&&!domain.burned;
    const rctMax=player.game.difficulty.rct.maxCharges;
    this.rctChip.dataset.active=player.rctActive;
    this.rctChip.dataset.cooling=player.rctCharges===0||player.rctCooldown>1e-6;
    this.rctChip.dataset.locked=domain.cinematic||domain.reacting||finale.cinematic||finale.victory;
    this.rctChip.style.setProperty('--progress',`${player.rctChargeProgress*100}%`);
    text(this.rctValue,`${player.rctCharges}/${rctMax}${player.rctCharges<rctMax?` · ${player.rctRecharge.toFixed(1)}s`:player.rctCooldown>1e-6?` · ${player.rctCooldown.toFixed(1)}s`:''}`);
    this.freeze.hidden = !paused;
    this.flash.hidden = player.flashText <= 0 || domain.cinematic;
    const parried = player.autoGuardAge < .55 && !domain.cinematic && finale.state === 'IDLE';
    const guardBroken = boss.guardBreakAge < .70 && !domain.cinematic && !finale.victory;
    this.autoGuard.dataset.active = parried;
    this.autoGuard.setAttribute('aria-hidden', String(!parried));
    this.guardBreak.dataset.active = guardBroken;
    this.guardBreak.setAttribute('aria-hidden', String(!guardBroken));
    // Leave the boss row visible until the badge's opacity transition finishes.
    this.hud.dataset.finaleGuardBreak = finale.cinematic && boss.guardBreakAge < .85;
    text(this.lock, `锁定 ${locked ? 'ON' : 'OFF'}`);
    this.infinite.dataset.off = !player.infinityActive;
    text(this.infinite, player.infinityActive ? '无下限：ACTIVE' : domain.burned ? '无下限：OFF · 术式熔断' : '无下限：OFF');
    this.flow.hidden = player.flow <= 0;
    this.flow.style.setProperty('--progress', `${player.flow * 12.5}%`);
    text(this.flowSeconds, `${player.flow.toFixed(1)}s`);
    this.amp.setAttribute('aria-hidden', String(!boss.amplified));
    this.adaptation.hidden = domain.phase!==2;
    this.adaptation.dataset.paused = boss.amplified;
    this.adaptPips.forEach((pip, i) => { pip.dataset.filled = i < boss.turns; });
    text(this.adaptValue, boss.amplified ? 'PAUSED' : boss.turns >= 4 ? 'MAX' : `${String(Math.floor(boss.adapt)).padStart(2, '0')}%`);
    text(this.combo, player.machine.action.startsWith('ATTACK') ? `0${player.machine.action.at(-1)}` : '01–03');
    const dash = this.chips[0];
    const dashRecharge = player.game.difficulty.dashRecharge;
    dash.element.dataset.cooling = player.cooldowns.DASH > 0 || player.charges === 0;
    dash.element.style.setProperty('--progress', player.charges === 2 ? '100%' : `${Math.max(0, Math.min(100, 100 * (1 - player.recharge / dashRecharge)))}%`);
    text(dash.value, `${player.charges}/2${player.cooldowns.DASH > 0 ? ` · ${(player.cooldowns.DASH / player.cooldownRate).toFixed(1)}s` : ''}`);
    for (const [index, skill] of [[1, 'BLUE'], [2, 'RED']])
      this.cooldown(index, player.cooldowns[skill] / player.techniqueCooldownRate, ACTIONS[skill].cooldown / player.techniqueCooldownRate);
    this.cooldown(3, player.cooldowns.PURPLE / player.techniqueCooldownRate,
      ACTIONS.PURPLE.cooldown / player.techniqueCooldownRate, player.purpleReady ? '就绪' : '术式锁定');
    for(const chip of this.chips){
      chip.element.dataset.locked=domain.burned;
      if(domain.burned)text(chip.value,'熔断锁定');
    }
    const purple = this.chips[3].element;
    purple.dataset.locked = !player.purpleAllowed || player.cooldowns.PURPLE <= 0 && !player.purpleReady;
    purple.dataset.ready = player.purpleReady;
    this.updateDomain(domain,touch);
    this.updateFinale(finale,practice,touch);
  }

  updateFinale(finale,practice,touch){
    this.practiceHint.hidden=!practice;
    const state=finale.state;
    const chant=state==='CHANT';
    const ready=finale.canDetonate;
    const unlockFinisher=ready && finale.game.debugInvincible ? '按 [Shift+6] 关闭双方无敌后引爆无限制茈' : '';
    const setup=state==='CLIMAX_41S';
    const blue=touch?'点「滞空苍」':`按 [${this.label('blue')}] `;
    const red=touch?'点「赫」':`按 [${this.label('red')}] `;
    const caption=setup ? `终局阶段：${blue}在高空部署「苍」！`
      : ready ? unlockFinisher || `吟唱完毕！立即${red}发射「赫」引爆无限制茈！`
      : chant ? (finale.progress<.50 ? '茈发动前的41秒内，新宿再次响起了五条悟的吟唱……' : '九綱、偏光、烏と声明、表裏の間！')
      : finale.realizationCaption;
    if(caption)this.narration.dataset.finale=state;
    else delete this.narration.dataset.finale;
    const label=touch ? action=>`「${touchLabels[action]}」` : this.label;
    const narration=typeof this.narrationLine === 'function' ? this.narrationLine(label) : this.narrationLine;
    const line=finale.victory ? '' : caption || (finale.cinematic ? '' : narration);
    text(this.narration,line);
    this.narration.hidden=!line.trim();
    this.chips[2].element.dataset.finaleReady=ready;
    this.hud.dataset.finaleView=finale.cinematic||finale.victory;
    this.chantVerses.hidden=!chant;
    if(chant){
      for(const [i,word] of [...this.chantVerses.children].entries())word.hidden=i>=finale.verseCue;
    }
    this.finaleIncantation.hidden=!finale.incantationVisible;
    if(finale.incantationVisible){
      for(const [i,word] of [...this.finaleIncantation.children].entries())word.hidden=i>=finale.incantationCue;
    }
    this.finaleBlastTitle.hidden=!finale.cinematic||!finale.exploded||finale.expansionAge>=1.10;
    const whiteout=finale.whiteout;
    this.finaleWhiteout.hidden=whiteout<=0;
    this.finaleWhiteout.style.opacity=whiteout;
    this.finalePanel.hidden=!(setup||chant||ready);
    if(state==='IDLE')return;
    this.domainStatus.hidden=true;
    if(this.finalePanel.hidden)return;
    this.finalePanel.dataset.ready=ready;
    this.finalePanel.dataset.boost=chant && finale.chantBoostFlash>0;
    this.finaleMeter.hidden=setup;
    text(this.finaleLabel,setup?(touch?'点「滞空苍」部署高空苍':`[${this.label('blue')}] 部署高空苍`)
      :ready?(unlockFinisher || (touch?'点「赫」引爆无限制茈！':`[${this.label('red')}] 发射咏唱「赫」引爆无限制茈！`)):'虚式吟唱蓄力');
    text(this.finaleValue,setup?'':`${Math.floor(100*finale.progress)}%`);
    this.finaleMeter.style.setProperty('--fill',`${100*finale.progress}%`);
  }

  afterRender(){
    if(this.cutinFlashFrames>0)this.cutinFlashFrames--;
    if(this.sealFlashFrames>0)this.sealFlashFrames--;
  }

  meter(element,value,max) {
    element.setAttribute('aria-valuemax',max);
    element.setAttribute('aria-valuenow',value);
    element.style.setProperty('--fill',`${100*value/max}%`);
  }

  updateDomain(domain,touch) {
    const {state,round,tight,burned,brainDamage,phase}=domain;
    const [g,f,r]=this.domainChips;
    g.element.dataset.locked=!domain.canOpen;
    g.element.dataset.on=domain.canOpen && state!=='BEFORE';
    text(g.value,phase===2?'领域封禁':state==='READY'?'缩壳就绪':domain.shrineSuppressed?`必中压制 ${domain.shrineSuppressLeft.toFixed(1)}s`:domain.canOpen?'就绪':'交锋中');
    f.element.dataset.locked=!(domain.guardAvailable||burned);
    f.element.dataset.guard=domain.guard;
    f.element.style.setProperty('--progress',`${100*domain.guardRatio}%`);
    text(f.value,(domain.guardAvailable||burned)?`架势 ${Math.ceil(100*domain.guardRatio)}%`:'必中时可用');
    r.element.dataset.locked=!domain.canRepair;
    text(r.value,`脑损伤 ${brainDamage}/3`);

    this.react.hidden=!domain.reacting;
    if(domain.reacting){
      const second=domain.reactRound===2;
      text(this.reactCall,second?'宿傩再次结印！':'宿傩正在结印！');
      text(this.reactDesktop,second?'展开缩壳对抗':'展开领域对抗');
      text(this.reactTouch,second?'点「领域」展开缩壳对抗':'点「领域」对抗');
      text(this.reactClock,`${domain.reactionLeft.toFixed(2)}s`);
      this.react.style.setProperty('--remain',`${100*domain.reactionLeft/domain.reactionWindow}%`);
    }
    const show=state==='CLASH'||burned||state==='SHRINE_OPEN'||state==='VOID_HIT'||state==='READY'||state==='SEALED';
    this.domainStatus.hidden=!show;
    this.domainStatus.dataset.state=state;
    this.shrineMeterRow.hidden=!tight;
    this.shellMeter.hidden=state!=='CLASH';
    if(state==='CLASH'){
      text(this.domainLabel,round===1?'无量空处 · 外壳耐久':'缩壳结界 · 耐久');
      text(this.domainClock,`${domain.timeLeft.toFixed(1)}s`);
      this.meter(this.shellMeter,Number(domain.timeLeft.toFixed(2)),domain.until);
      if(tight){
        text(this.shrineValue,`${domain.maintenance} / ${domain.maintenanceMax}`);
        this.meter(this.shrineMeter,domain.maintenance,domain.maintenanceMax);
      }
    }else if(state==='SHRINE_OPEN'){
      text(this.domainLabel,burned?`熔断 ${domain.burnRemaining.toFixed(1)}s`:domain.shrineSuppressed?`必中压制 ${domain.shrineSuppressLeft.toFixed(1)}s`:'伏魔御厨子 · 开放结界');
      text(this.domainClock,`${domain.guard?'简易领域':'领域'} ${domain.shrineTimeLeft.toFixed(1)}s`);
    }else if(burned){
      text(this.domainLabel,'伏魔御厨子 · 术式熔断');
      text(this.domainClock,`${domain.burnRemaining.toFixed(1)}s`);
    }else if(state==='VOID_HIT'){
      text(this.domainLabel,'无量空处 · 命中');
      text(this.domainClock,`${domain.game.boss.voidStunLeft.toFixed(1)}s`);
    }else if(state==='READY'){
      text(this.domainLabel,touch?'缩壳就绪 · 点「领域」先手展开':`缩壳就绪 · 按 [${this.label('domain')}] 先手展开`);
      text(this.domainClock,'');
    }else if(state==='SEALED'){
      text(this.domainLabel,'双方领域封禁');
      text(this.domainClock,'PHASE 2');
    }
    this.updateCutscene(domain);
  }

  updateCutscene(domain) {
    const {state,elapsed,mode}=domain;
    const index=['OPENING','ZERO','BREAK','SEAL'].indexOf(state);
    this.cutscene.hidden=index<0;
    for(const [i,panel] of this.panels.entries())panel.hidden=i!==index;
    const [opening,zero,slash,seal]=this.panels;
    if(index===0){
      opening.dataset.mode=mode;
      const revealed=elapsed>=DOMAIN_VO_CONFIG.nameRevealTime;
      if(revealed&&!this.cutinRevealed)this.cutinFlashFrames=2;
      this.cutinRevealed=revealed;
      opening.dataset.reveal=revealed;
      opening.dataset.flash=this.cutinFlashFrames>0;
      const duration=DOMAIN_VO_CONFIG.cutsceneDuration;
      const travel=elapsed<.18 ? (1-elapsed/.18)**3 : Math.max(0,1-(duration-elapsed)/.16)**1.7;
      const opacity=Math.max(0,Math.min(1,(elapsed-.035)/.10,(duration-elapsed-.025)/.115));
      opening.dataset.active=opacity>0;
      opening.style.setProperty('--cutin-alpha',opacity);
      opening.style.setProperty('--slide',`${travel*116}%`);
    }else if(index===1)zero.style.setProperty('--slam',1+(.34*Math.exp(-elapsed*29)));
    else if(index===2)slash.style.setProperty('--slash-alpha',(1-Math.min(1,elapsed/.35))**1.35);
    else if(index===3){
      const reduced=Boolean(this.reducedMotionQuery?.matches);
      const shrine=Boolean(domain.sealFromShrine);
      const duration=domain.sealDuration || 1.95;
      const paused=document.body.dataset.state==='PAUSED';
      if(!this.sealActive){
        this.sealActive=true;
        this.sealFlashFrames=reduced?0:2;
      }
      seal.dataset.branch=shrine?'shrine':'zero';
      text(this.sealGojoStamp,shrine?'反转极限':'限界');
      text(this.sealSukunaStamp, this.sukunaMode ? '领域封禁' : shrine ? '领域封禁' : '0.01秒 · 脑伤');
      let slide=0, alpha=1, backdrop=1, zoom=1.04, bleed=0;
      if(reduced){
        seal.dataset.flash='false';
        seal.style.setProperty('--flash-alpha','0');
        alpha=backdrop=elapsed>1.70?Math.max(0,1-(elapsed-1.70)/Math.max(.05,duration-1.70)):1;
        bleed=.88;
      }else{
        const flash=this.sealFlashFrames>0 || elapsed<.045;
        seal.dataset.flash=String(flash);
        seal.style.setProperty('--flash-alpha',elapsed<.07?String(Math.max(0,1-elapsed/.07)):'0');
        if(elapsed<.07){
          slide=108;
          alpha=0;
          backdrop=Math.min(1,.35+(elapsed/.07)*.35);
          zoom=1.04;
          bleed=0;
        }else if(elapsed<.24){
          const u=Math.min(1,(elapsed-.07)/.17);
          slide=(1-(1-Math.pow(1-u,3)))*108;
          alpha=Math.min(1,u/.28);
          backdrop=Math.min(1,.70+u*.30);
          zoom=1.04;
          bleed=0;
        }else if(elapsed<1.60){
          const hold=Math.min(1,(elapsed-.24)/1.36);
          slide=0;
          alpha=1;
          backdrop=1;
          zoom=1.04+.06*hold;
          bleed=hold;
        }else{
          const out=Math.min(1,(elapsed-1.60)/Math.max(.05,duration-1.60));
          slide=out*out*48;
          alpha=Math.max(0,1-out*1.12);
          backdrop=Math.max(0,1-out);
          zoom=1.10;
          bleed=1;
        }
      }
      seal.style.setProperty('--seal-slide',`${slide.toFixed(2)}%`);
      seal.style.setProperty('--seal-alpha',alpha.toFixed(3));
      seal.style.setProperty('--backdrop-alpha',backdrop.toFixed(3));
      seal.style.setProperty('--seal-zoom',zoom.toFixed(4));
      if(!paused)domain.game?.portraits?.renderFrame(bleed,{shrine,reducedMotion:reduced});
    }
    if(index!==0){opening.dataset.active=false;this.cutinRevealed=false;this.cutinFlashFrames=0;}
    if(index!==3){this.sealActive=false;this.sealFlashFrames=0;seal.dataset.flash='false';}
  }
}

