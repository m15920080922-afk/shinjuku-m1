import { TechniqueAudio } from './TechniqueAudio.js';
import { BATTLE_SFX, BattleSamples } from './BattleSamples.js';
import { decodeBase64, embeddedAssets, loadAudioPack } from '../assets/EmbeddedAssets.js';
import purpleTiming from './purple-timing.json';

export const DOMAIN_VO_CONFIG = {
  volume:1, sukunaPan:.70, gojoPan:-.70, gojoDelay:0, sukunaDelay:0, nameRevealTime:1.35, cutsceneDuration:2.5,
};
const voiceFiles={gojo:'vo_gojo_domain.mp3',sukuna:'vo_sukuna_domain.mp3'};
const PURPLE_CHANT='vo_purple_chant.mp3';
const SUKUNA_REALIZE='vo_sukuna_realize.mp3';
const BGM='bgm_rainie_dj.mp3';
const BGM_PREFERENCE='shinjuku_bgm_enabled';
const CLIMAX_MUSIC_OFFSET=140;
const MUSIC_BASE=.26;
const MASTER_BASE=.61;
export const PURPLE_PEAK_SEC = purpleTiming.peakSec;

function readBgmPreference() {
  try { return localStorage.getItem(BGM_PREFERENCE) !== 'false'; }
  catch { return true; }
}

export class AudioManager extends TechniqueAudio {
  battleSamples = new BattleSamples(this);
  blueLoops=new Map();
  buffers=new Map();
  domainVo=[];
  voiceGeneration=0;
  musicGeneration=0;
  bgmEnabled=readBgmPreference();
  playbackRevision=0;
  chantBedWanted=false;

  async unlock() {
    if (!this.context) {
      const Context=window.AudioContext ?? window.webkitAudioContext;
      const context=new Context();
      this.initialize(context);
      const resumed=context.resume();
      this.battleSamples.preload(context);
      for(const file of Object.values(voiceFiles))void this.load(file);
      void this.load(PURPLE_CHANT).then(buffer=>{if(this.context===context)this.purpleChantBuffer=buffer;});
      void this.load(SUKUNA_REALIZE).then(buffer=>{if(this.context===context)this.realizeBuffer=buffer;});
      await resumed;
      return;
    }
    if (this.context.state !== 'running') await this.context.resume();
  }

  load(file){
    const context=this.context;
    if(!this.buffers.has(file))this.buffers.set(file,Promise.resolve().then(async ()=>{
      if(!embeddedAssets.audio[file])await loadAudioPack();
      if(this.context!==context)return null;
      const data=embeddedAssets.audio[file];
      return data?context.decodeAudioData(decodeBase64(data)):null;
    }).catch(()=>null));
    return this.buffers.get(file);
  }

  playGojoSwing(stage = 0) {
    const rate = (stage === 2 ? .92 : stage === 1 ? 1.04 : 1.12) * (.96 + Math.random() * .08);
    if (!this.battleSamples.play(BATTLE_SFX.gojoSwing, {
      group: 'gojo-swing', rate, level: stage === 2 ? .68 : .54, attack: .003, release: .03, limit: 2, replace: .02,
    }) && this.battleSamples.failed.has(BATTLE_SFX.gojoSwing)) this.play('swing');
  }

  playSukunaSwing(stage = 0) {
    const rate = (stage === 2 ? .88 : stage === 1 ? .98 : 1.06) * (.96 + Math.random() * .08);
    if (!this.battleSamples.play(BATTLE_SFX.sukunaSwing, {
      group: 'sukuna-swing', rate, level: stage === 2 ? .76 : .62, attack: .003, release: .03, limit: 2, replace: .02,
    }) && this.battleSamples.failed.has(BATTLE_SFX.sukunaSwing)) this.play('swing');
  }

  playPunch(stage) {
    const heavy = stage === 2;
    const rate = heavy ? .88 + Math.random() * .04 : .95 + Math.random() * .13;
    const base = this.battleSamples.play(BATTLE_SFX.punch, { rate, level: heavy ? .88 : .74, limit: 2, replace: .025 });
    const layer = this.battleSamples.play(BATTLE_SFX.gojoHit, {
      group: 'gojo-hit', rate: heavy ? .94 + Math.random() * .06 : 1.12 + Math.random() * .10,
      duration: heavy ? Infinity : .18, level: heavy ? .86 : .52, attack: .002, release: .05, limit: 2, replace: .025,
    });
    if (!base && !layer) this.play('punch');
  }

  playSukunaPunch(stage = 0, smash = false) {
    const heavy = smash || stage === 2;
    const rate = smash ? .76 : stage === 2 ? .90 : 1.04 + Math.random() * .10;
    const main = this.battleSamples.play(BATTLE_SFX.sukunaHit, {
      group: 'sukuna-hit', rate, duration: heavy ? Infinity : .26,
      level: smash ? 1 : stage === 2 ? .94 : .82, attack: .002, release: .06, limit: 2, replace: .025,
    });
    this.battleSamples.play(BATTLE_SFX.punch, {
      group: 'sukuna-punch-body', rate: smash ? .66 : stage === 2 ? .72 : .80, cutoff: smash ? 1200 : 1750,
      duration: .18, level: smash ? .58 : .44, limit: 2, replace: .025,
    });
    if (!main && this.battleSamples.failed.has(BATTLE_SFX.sukunaHit)) this.play('punch');
  }

  playAutoGuard() {
    const rate = .95 + Math.random() * .13;
    if (!this.battleSamples.play(BATTLE_SFX.gojoParry, {
      group: 'auto-guard', rate, level: .88, attack: .002, release: .05, limit: 2, replace: .025,
    }) && this.battleSamples.failed.has(BATTLE_SFX.gojoParry)) {
      this.battleSamples.play(BATTLE_SFX.punch, {
        group: 'auto-guard', cutoff: 2450, rate: .94 * (.92 + Math.random() * .16), duration: .20, attack: .002, release: .045, level: .84, limit: 2, replace: .025,
      });
    }
  }

  playSukunaGuard() {
    const rate = .94 + Math.random() * .13;
    if (!this.battleSamples.play(BATTLE_SFX.sukunaGuard, {
      group: 'sukuna-guard', rate, level: .92, attack: .002, release: .05, limit: 2, replace: .025,
    }) && this.battleSamples.failed.has(BATTLE_SFX.sukunaGuard)) {
      this.battleSamples.play(BATTLE_SFX.punch, {
        group: 'sukuna-guard', cutoff: 550, rate: .62 * (.92 + Math.random() * .16), duration: .22, level: .75, limit: 2, replace: .025,
      });
    }
  }

  playSukunaGuardBreak() {
    if (this.context?.state !== 'running') return;
    if (!this.battleSamples.play(BATTLE_SFX.sukunaGuardBreak, {
      group: 'sukuna-guard-break', rate: .97 + Math.random() * .06, level: .96, attack: .002, release: .08,
    }) && this.battleSamples.failed.has(BATTLE_SFX.sukunaGuardBreak)) {
      this.battleSamples.play(BATTLE_SFX.punch, { group: 'sukuna-guard-break', rate: 1.22, duration: .14, level: .86 });
      this.tone(94, 42, .15, .24, 'sine');
    }
  }

  playGuardCounterSwing() {
    if (!this.battleSamples.play(BATTLE_SFX.sukunaSwing, {
      group: 'sukuna-counter-swing', duration: .14, rate: 1.24, level: .68, attack: .002, release: .03,
    }) && this.battleSamples.failed.has(BATTLE_SFX.sukunaSwing)) {
      this.battleSamples.play(BATTLE_SFX.blueDash, { group: 'sukuna-counter-swing', duration: .10, rate: 1.28, cutoff: 1700, level: .28 });
    }
  }

  playGuardCounterHit() {
    if (!this.battleSamples.play(BATTLE_SFX.sukunaHit, {
      group: 'sukuna-counter-punch', duration: .24, rate: 1.15, level: .84, attack: .002, release: .05,
    }) && this.battleSamples.failed.has(BATTLE_SFX.sukunaHit)) {
      this.battleSamples.play(BATTLE_SFX.punch, { group: 'sukuna-counter-punch', duration: .22, rate: .69, cutoff: 1150, level: .76 });
      return;
    }
    this.battleSamples.play(BATTLE_SFX.punch, { group: 'sukuna-counter-body', duration: .18, rate: .78, cutoff: 1400, level: .52 });
  }

  playBlueDash() {
    if (!this.battleSamples.play(BATTLE_SFX.blueDash, { level: .64, replace: .03, cutoff: 5500 })) super.playBlueDash();
  }

  playPerfectDodge() {
    if (this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    this.battleSamples.play(BATTLE_SFX.blueDash, {
      group: 'perfect-dodge', rate: 1.38, level: .78, cutoff: 7800, attack: .002, release: .06, limit: 1, replace: .02, bypass: true,
    });
    this.tone(880, 1480, .14, .11, 'sine');
    // Brief low-pass scoop for tactile bullet-time feel without clobbering domain reaction filter.
    if (this.musicFilter && this.musicFilter.frequency.value > 1500) {
      this.smooth(this.musicFilter.frequency, 620, .025, now);
      this.musicFilter.frequency.exponentialRampToValueAtTime(20000, now + .26);
    }
  }

  startFloatingBlueLoop(id) {
    const sampled = this.battleSamples.play(BATTLE_SFX.blueOrb, { level: .80, replace: .04, cutoff: 5500 });
    super.startFloatingBlueLoop(id, !sampled);
  }

  startChantBed() {
    if (this.chantBed || this.blueLoops.has('chant-bed')) return;
    this.chantBed = this.battleSamples.play(BATTLE_SFX.chantBed, {
      loop: true, cutoff: 196, level: .23, attack: .12, bypass: true,
    });
    if (!this.chantBed) super.startFloatingBlueLoop('chant-bed');
  }

  stopChantBed() {
    this.chantBed?.fade(.075);
    this.chantBed = null;
    this.stopFloatingBlueLoop('chant-bed');
  }

  playRedFire({ finale = false } = {}) {
    if (!this.battleSamples.play(BATTLE_SFX.red, {
      level: finale ? .30 : .76, cutoff: finale ? 4300 : 6200, duration: finale ? .30 : Infinity, bypass: !finale,
    }) && this.battleSamples.failed.has(BATTLE_SFX.red)) super.playRedFire();
  }

  playRedImpact() {
    this.triggerDuck(-9, .14, .36);
    if (this.battleSamples.failed.has(BATTLE_SFX.red)) super.playRedImpact();
  }

  playHollowPurple() {
    const track = this.battleSamples.play(BATTLE_SFX.purple, {
      offset: Math.max(0, PURPLE_PEAK_SEC - .06), duration: 1.45, rate: 1.08,
      attack: .01, release: .25, level: .94, bypass: true, group: 'purple-local',
    });
    if (!track) return super.playHollowPurple();
    for (const id of this.blueLoops.keys()) this.stopFloatingBlueLoop(id);
    this.triggerDuck(-15, .18, .6);
  }

  playRangedPurpleCharge(windup) {
    const offset = Math.max(0, PURPLE_PEAK_SEC - windup);
    const intro = this.battleSamples.play(BATTLE_SFX.purple, {
      offset, duration: PURPLE_PEAK_SEC - offset, attack: .008, release: .012, level: .82, group: 'purple-charge',
    });
    if (!intro) {
      const stop = super.playRangedPurpleCharge();
      const cancel = () => {
        if (this.cancelRangedSynth !== cancel) return;
        this.cancelRangedSynth = null;
        stop?.();
      };
      this.cancelRangedSynth = cancel;
      return { cancel, launch: () => { cancel(); this.playRangedPurpleLaunch(); } };
    }
    // Start the impact in the release frame even if combat paused or lost a frame in the windup.
    return {
      cancel: () => intro.fade(.06),
      launch: () => {
        intro.fade(.012);
        this.battleSamples.play(BATTLE_SFX.purple, {
          offset: PURPLE_PEAK_SEC, duration: 1.5, release: .25, level: .87, bypass: true, group: 'purple-flight',
        });
      },
    };
  }

  playRangedPurpleImpact() {
    this.triggerDuck(-14, .18, .5);
    if (!this.battleSamples.play(BATTLE_SFX.purple, {
      offset: PURPLE_PEAK_SEC, duration: .45, level: .65, rate: .94, bypass: true, group: 'purple-hit',
    })) super.playRedImpact();
  }

  playDomainShatter(cue = false) {
    return this.battleSamples.play(BATTLE_SFX.shatter, { level: cue ? .46 : .88, duration: cue ? .40 : Infinity });
  }

  playDismantleCharge() {
    if (!this.battleSamples.play(BATTLE_SFX.dismantleCharge, {
      group: 'sukuna-dismantle-charge', level: .70, attack: .006, release: .025, limit: 1, replace: .03,
    }) && this.battleSamples.failed.has(BATTLE_SFX.dismantleCharge)) super.playDismantleChargeSynth();
  }

  stopDismantleCharge() {
    this.battleSamples.stopGroup('sukuna-dismantle-charge', .04);
  }

  playDismantle(cross = false) {
    const rate = (cross ? .96 : 1) * (.94 + Math.random() * .13);
    if (!this.battleSamples.play(BATTLE_SFX.dismantle, {
      group: 'sukuna-dismantle', rate, level: .88, attack: .002, release: .06, limit: 3, replace: .02,
    }) && this.battleSamples.failed.has(BATTLE_SFX.dismantle)) super.playDismantleSynth(rate);
  }

  playDismantleHit() {
    const rate = 1.12 + Math.random() * .12;
    this.battleSamples.play(BATTLE_SFX.dismantle, {
      group: 'sukuna-dismantle-hit', duration: .17, rate, level: .68, attack: .002, release: .045, limit: 2, replace: .02,
    });
    this.battleSamples.play(BATTLE_SFX.punch, {
      group: 'sukuna-dismantle-impact', cutoff: 1450, rate: .84, duration: .15, level: .62, limit: 2, replace: .02,
    });
  }

  playShrineSlash(shell = false) {
    const rate = (shell ? 1.18 : 1.30) + Math.random() * .22;
    if (!this.battleSamples.play(BATTLE_SFX.dismantle, {
      group: 'sukuna-shrine-slash', duration: shell ? .15 : .13, rate, cutoff: shell ? 5600 : 7400,
      level: shell ? .36 : .44, attack: .002, release: .035, limit: 3, replace: .018,
    }) && this.battleSamples.failed.has(BATTLE_SFX.dismantle)) {
      this.noise(4260, 900, .16, .13, 3.5);
      this.tone(773, 502, .09, .044, 'triangle');
    }
  }

  playSpaceSlashCharge(windup = 1.15) {
    const buffer = this.battleSamples.decoded.get(BATTLE_SFX.spaceCharge);
    const rate = buffer ? Math.min(1.4, Math.max(.75, buffer.duration / Math.max(.35, windup))) : 1;
    if (!this.battleSamples.play(BATTLE_SFX.spaceCharge, {
      group: 'sukuna-space-charge', rate, level: .88, attack: .015, release: .03, limit: 1, replace: .04,
    }) && this.battleSamples.failed.has(BATTLE_SFX.spaceCharge)) super.playSpaceChargeSynth(windup);
  }

  stopSpaceSlashCharge() {
    this.battleSamples.stopGroup('sukuna-space-charge', .05);
  }

  playSpaceSlashFire(duck = true) {
    this.battleSamples.stopGroup('sukuna-space-charge', .02);
    if (duck) this.triggerDuck(-8, .08, .32);
    if (!this.battleSamples.play(BATTLE_SFX.spaceSlash, {
      group: 'sukuna-space-slash', level: .96, attack: .002, release: .12, bypass: true, limit: 1, replace: .04,
    }) && this.battleSamples.failed.has(BATTLE_SFX.spaceSlash)) super.playSpaceSlashSynth();
  }

  playSpaceSlashHit() {
    this.battleSamples.play(BATTLE_SFX.spaceSlash, {
      group: 'sukuna-space-hit', offset: .008, duration: .34, rate: 1.12, level: .76, attack: .002, release: .08, bypass: true,
    });
    this.battleSamples.play(BATTLE_SFX.punch, {
      group: 'sukuna-space-impact', rate: .62, cutoff: 950, duration: .24, level: .84, bypass: true,
    });
    this.battleSamples.play(BATTLE_SFX.shatter, {
      group: 'sukuna-space-shatter', duration: .22, rate: 1.35, level: .38,
    });
  }

  playPiercingBloodCharge() {
    if (!this.battleSamples.play(BATTLE_SFX.bloodCharge, {
      group: 'sukuna-blood-charge', level: .76, attack: .006, release: .025, limit: 1, replace: .03,
    }) && this.battleSamples.failed.has(BATTLE_SFX.bloodCharge)) super.playPiercingBloodChargeSynth();
  }

  stopPiercingBloodCharge() {
    this.battleSamples.stopGroup('sukuna-blood-charge', .04);
  }

  playPiercingBloodFire() {
    this.battleSamples.stopGroup('sukuna-blood-charge', .015);
    const rate = .97 + Math.random() * .07;
    if (!this.battleSamples.play(BATTLE_SFX.bloodFire, {
      group: 'sukuna-blood-fire', rate, level: .90, attack: .002, release: .06, limit: 2, replace: .025,
    }) && this.battleSamples.failed.has(BATTLE_SFX.bloodFire)) super.playPiercingBloodFireSynth();
  }

  playPiercingBloodHit() {
    this.battleSamples.play(BATTLE_SFX.bloodFire, {
      group: 'sukuna-blood-hit', offset: .015, duration: .20, rate: 1.18, level: .64, attack: .002, release: .05,
    });
    this.battleSamples.play(BATTLE_SFX.punch, {
      group: 'sukuna-blood-impact', rate: .92, cutoff: 2200, duration: .18, level: .76,
    });
  }

  playPiercingBloodPop() {
    this.battleSamples.play(BATTLE_SFX.bloodFire, {
      group: 'sukuna-blood-pop', offset: .01, duration: .15, rate: 1.34, level: .54, attack: .002, release: .04,
    });
  }

  playInfinityBlock() {
    const rate = .95 + Math.random() * .11;
    if (!this.battleSamples.play(BATTLE_SFX.infinity, {
      group: 'gojo-infinity', rate, level: .88, attack: .002, release: .06, limit: 3, replace: .025,
    }) && this.battleSamples.failed.has(BATTLE_SFX.infinity)) super.playInfinityBlockSynth();
  }

  playSimpleDomain() {
    if (!this.battleSamples.play(BATTLE_SFX.simpleDomain, {
      group: 'gojo-simple-domain', rate: .98 + Math.random() * .04, level: .86, attack: .004, release: .08, limit: 1, replace: .04,
    }) && this.battleSamples.failed.has(BATTLE_SFX.simpleDomain)) this.tone(687, 1173, .18, .14, 'triangle');
  }

  playDomainAmp() {
    if (!this.battleSamples.play(BATTLE_SFX.domainAmp, {
      group: 'sukuna-amp', rate: .96 + Math.random() * .08, level: .88, attack: .004, release: .08, limit: 1, replace: .04,
    }) && this.battleSamples.failed.has(BATTLE_SFX.domainAmp)) {
      this.tone(58, 75, .54, .32, 'sawtooth');
      this.noise(185, 90, .53, .43, 2.3);
    }
  }

  playSukunaDash(kind = 'blink') {
    const base = kind === 'sidestep' ? 1.07 : kind === 'back' ? .93 : 1;
    const rate = base * (.96 + Math.random() * .08);
    if (!this.battleSamples.play(BATTLE_SFX.sukunaDash, {
      group: 'sukuna-dash', rate, level: kind === 'back' ? .84 : .80, attack: .002, release: .05, limit: 2, replace: .03,
    }) && this.battleSamples.failed.has(BATTLE_SFX.sukunaDash)) {
      this.noise(230, 4200, .24, .32);
      this.tone(196, 740, .13, .10, 'triangle');
    }
  }

  playMahoragaWheel() {
    if (!this.battleSamples.play(BATTLE_SFX.wheel, {
      group: 'mahoraga-wheel', rate: .98 + Math.random() * .04, level: .92, attack: .002, release: .10, limit: 2, replace: .04,
    }) && this.battleSamples.failed.has(BATTLE_SFX.wheel)) {
      this.tone(1420, 1101, .095, .19, 'triangle');
      this.tone(613, 385, .13, .26, 'triangle', .035);
      this.noise(5800, 700, .1, .37, 3.1);
    }
  }

  playMahoragaWheelEcho() {
    if (!this.battleSamples.play(BATTLE_SFX.wheel, {
      group: 'mahoraga-wheel-echo', rate: .86, cutoff: 1050, level: .46, attack: .006, release: .12, limit: 1, replace: .05,
    }) && this.battleSamples.failed.has(BATTLE_SFX.wheel)) {
      this.tone(1010, 625, .11, .055, 'triangle');
      this.noise(1500, 520, .11, .052, 3.4);
    }
  }

  playMahoragaWheelBreak() {
    if (!this.battleSamples.play(BATTLE_SFX.wheelBreak, {
      group: 'mahoraga-wheel-break', level: .94, attack: .002, release: .12, bypass: true, limit: 1, replace: .04,
    }) && this.battleSamples.failed.has(BATTLE_SFX.wheelBreak)) {
      this.tone(1700, 631, .19, .49, 'triangle');
      this.tone(481, 175, .26, .40, 'triangle', .035);
      this.noise(9200, 411, .36, .58, 1.2);
    }
  }

  async startBgm(fade=.18,offset=0){
    this.stopBgm();
    if(this.context?.state!=='running')return;
    const generation=this.musicGeneration;
    const buffer=await this.load(BGM);
    if(!buffer||this.musicGeneration!==generation)return;
    this.startMusicSource(buffer,fade,offset,this.context.currentTime);
  }

  startMusicSource(buffer,fade,offset,when){
    const source=this.context.createBufferSource();
    const gain=this.context.createGain(), mute=this.context.createGain();
    source.buffer=buffer;
    source.loop=true;
    mute.gain.value=this.bgmEnabled?1:0;
    source.connect(gain).connect(mute).connect(this.musicFilter);
    this.shape(gain.gain,when,[[0,.0001],[fade,1]]);
    source.onended=()=>{ source.disconnect();gain.disconnect();mute.disconnect(); };
    source.start(when,offset<buffer.duration?offset:0);
    this.music={source,gain,mute,startedAt:when};
  }

  stopBgm(){
    this.musicGeneration++;
    if(!this.music)return;
    this.fadeOut(this.music);
    this.music=null;
  }

  fadeOut({source,gain}){
    this.smooth(gain.gain,.0001,.055);
    source.stop(this.context.currentTime+.057);
  }

  setReaction(active){
    if(!this.context)return;
    this.smooth(this.musicFilter.frequency,active?500:20000,.030);
    this.smooth(this.musicGain.gain,active?MUSIC_BASE*.30:MUSIC_BASE,.037);
  }

  getPurpleChantDuration(){return this.purpleChantBuffer?.duration ?? 6.5;}

  getPurpleChantElapsed(){
    return this.purpleVoiceStartedAt == null ? null : this.context.currentTime-this.purpleVoiceStartedAt;
  }

  playPurpleChantVoice(){
    this.stopPurpleChantVoice();
    const c=this.context;
    if(c?.state!=='running')return;
    this.chantBedWanted = true;
    this.startChantBed();
    this.smooth(this.bgmDuckGain.gain, .20, .35);
    if(!this.purpleChantBuffer)return;
    const source=c.createBufferSource(), gain=c.createGain(), pan=c.createStereoPanner();
    source.buffer=this.purpleChantBuffer;
    gain.gain.value=1;
    pan.pan.value=0;
    source.connect(gain).connect(pan).connect(this.softClipShaper);
    const voice={source,gain};
    this.purpleVoice=voice;
    this.purpleVoiceStartedAt=c.currentTime;
    source.onended=()=>{
      source.disconnect();gain.disconnect();pan.disconnect();
      if(this.purpleVoice!==voice)return;
      this.purpleVoice=null;
    };
    source.start(this.purpleVoiceStartedAt);
  }

  holdClimaxMusic(fadeAfter = 0){
    if(!this.context)return;
    const now=this.context.currentTime;
    const level=MUSIC_BASE*.28;
    this.smooth(this.bgmDuckGain.gain,1,.12,now);
    this.smooth(this.musicGain.gain,level,.12,now);
    this.smooth(this.musicFilter.frequency,420,.12,now);
    if(fadeAfter>0){
      const fadeStart=Math.max(.12,fadeAfter-1.1);
      this.musicGain.gain.setValueAtTime(level,now+fadeStart);
      this.musicGain.gain.exponentialRampToValueAtTime(.0001,now+fadeAfter);
    }
  }

  getSukunaRealizeDuration(){return this.realizeBuffer?.duration??0;}

  getSukunaRealizeElapsed(){
    return this.realizeStartedAt==null?null:this.context.currentTime-this.realizeStartedAt;
  }

  playSukunaRealizeVoice(){
    this.stopSukunaRealizeVoice();
    const c=this.context;
    if(c?.state!=='running'||!this.realizeBuffer)return false;
    this.holdClimaxMusic(this.realizeBuffer.duration);
    const source=c.createBufferSource(), gain=c.createGain(), pan=c.createStereoPanner();
    source.buffer=this.realizeBuffer;
    gain.gain.value=1;
    pan.pan.value=0;
    source.connect(gain).connect(pan).connect(this.softClipShaper);
    const voice={source,gain};
    this.realizeVoice=voice;
    this.realizeStartedAt=c.currentTime;
    source.onended=()=>{
      source.disconnect();gain.disconnect();pan.disconnect();
      if(this.realizeVoice===voice)this.realizeVoice=null;
    };
    source.start(this.realizeStartedAt);
    return true;
  }

  stopSukunaRealizeVoice(){
    const voice=this.realizeVoice;
    this.realizeVoice=null;
    this.realizeStartedAt=null;
    if(voice)this.fadeOut(voice);
  }

  stopPurpleChantVoice(){
    const voice=this.purpleVoice;
    this.purpleVoice=null;
    this.purpleVoiceStartedAt=null;
    if(voice)this.fadeOut(voice);
  }

  toggleMusic(){
    this.bgmEnabled=!this.bgmEnabled;
    try { localStorage.setItem(BGM_PREFERENCE, String(this.bgmEnabled)); } catch { /* Opaque sandbox origins have no storage. */ }
    if(this.music){
      const gain=this.music.mute.gain, now=this.context.currentTime;
      gain.cancelScheduledValues(now);
      if(this.bgmEnabled){
        gain.setValueAtTime(.0001,now);
        gain.exponentialRampToValueAtTime(1,now+.025);
      } else {
        gain.setValueAtTime(0,now);
      }
    }
    return this.bgmEnabled;
  }

  async pausePlayback(paused){
    const c=this.context;
    if(!c)return;
    const revision=++this.playbackRevision;
    if(paused){
      this.stopRctLoop();
      const fading=this.chantBed || this.blueLoops.has('chant-bed') || this.cancelRangedSynth ||
        [...this.battleSamples.active].some(track => track.group === 'purple-charge');
      this.stopChantBed();
      this.battleSamples.stopGroup('purple-charge', .06);
      this.cancelRangedSynth?.();
      this.battleSamples.stopGroup(BATTLE_SFX.arc, 0);
      this.battleSamples.stopGroup(BATTLE_SFX.thunder, 0);
      if(fading && c.state==='running')await new Promise(resolve=>setTimeout(resolve,80));
      if(this.context===c && revision===this.playbackRevision)await c.suspend().catch(()=>{});
      return;
    }
    await c.resume().catch(()=>{});
    if(this.context===c && revision===this.playbackRevision && this.chantBedWanted)this.startChantBed();
  }

  resetPlayback(){
    const context=this.context;
    if(!context)return;
    this.stopCombatAudio();
    this.context=null;
    this.buffers.clear();
    this.battleSamples.decoded.clear();
    this.battleSamples.failed.clear();
    this.purpleChantBuffer=null;
    this.realizeBuffer=null;
    void context.close().catch(()=>{});
  }

  triggerSingularitySilence(duration=.24){
    if(this.context?.state!=='running')return;
    this.stopPurpleChantVoice();
    const now=this.context.currentTime;
    this.chantBedWanted=false;
    this.stopChantBed();
    this.smooth(this.bgmDuckGain.gain,1,.035,now);
    this.noiseLayer(now,.030,[[0,3100],[.030,9400]],[[0,.001],[.009,.94],[.030,.0001]],{q:1.7,bypass:true});
    const gate=this.masterGain.gain;
    this.smooth(gate,.0001,.029,now);
    gate.setValueAtTime(0,now+.030);
    gate.setValueAtTime(0,now+.030+duration);
  }

  duckWorldRiftMusic(duration) {
    if (this.context?.state !== 'running') return;
    const gain = this.bgmDuckGain.gain;
    const now = this.context.currentTime;
    const depth = 10 ** (-18 / 20);
    this.smooth(gain, depth, .045, now);
    gain.setValueAtTime(depth, now + duration);
    gain.exponentialRampToValueAtTime(1, now + duration + .45);
  }

  endWorldRiftSilence() {
    if (this.context?.state === 'running') this.smooth(this.masterGain.gain, MASTER_BASE, .015);
  }

  jumpToClimax(when=this.context.currentTime){
    const buffer=this.music?.source.buffer;
    if(this.music){
      const {source}=this.music;
      this.music=null;
      this.musicGeneration++;
      source.disconnect();
      source.stop(when);
    }
    this.smooth(this.musicFilter.frequency,20000,.008,when);
    this.smooth(this.musicGain.gain,MUSIC_BASE,.008,when);
    this.smooth(this.duckGain.gain,1,.008,when);
    this.smooth(this.bgmDuckGain.gain,1,.008,when);
    if(buffer)this.startMusicSource(buffer,.008,CLIMAX_MUSIC_OFFSET,when);
    else void this.startBgm(.008,CLIMAX_MUSIC_OFFSET);
  }

  playUnlimitedPurpleBoom(){
    if(this.context?.state!=='running')return;
    const now=this.context.currentTime;
    this.smooth(this.masterGain.gain,MASTER_BASE,.005,now);
    this.jumpToClimax(now);
    if (this.battleSamples.play(BATTLE_SFX.purple, {
      offset: Math.max(0, PURPLE_PEAK_SEC - .03), attack: .006, release: .19,
      level: .96, bypass: true, group: 'purple-unlimited', at: now,
    })) return;
    this.synth(now,1.75,[[0,45],[1.75,24]],[[0,.001],[.025,.98],[.64,.48],[1.75,.0001]],{bypass:true,drive:1.7});
    this.synth(now,1.28,[[0,90],[1.28,48]],[[0,.001],[.033,.60],[1.28,.0001]],{type:'triangle',bypass:true,wet:.16});
    this.noiseLayer(now,1.24,[[0,7300],[.18,2200],[1.24,180]],[[0,.002],[.012,.86],[.20,.34],[1.24,.0001]],{q:.68,drive:2.2,bypass:true,wet:.34});
  }

  async playDomainVo(mode, swapPan = false){
    this.stopDomainVo();
    if(this.context?.state!=='running')return;
    const generation=this.voiceGeneration;
    const cast=mode==='dual'?['sukuna','gojo']:[mode];
    const buffers=await Promise.all(cast.map(name=>this.load(voiceFiles[name])));
    if(this.voiceGeneration!==generation)return;
    this.triggerDuck(-14,DOMAIN_VO_CONFIG.cutsceneDuration,.30);
    const c=this.context, start=c.currentTime+.015;
    if(buffers.some(buffer=>!buffer))this.play('domain');
    for(const [index,name] of cast.entries()){
      if(!buffers[index])continue;
      const source=c.createBufferSource(), gain=c.createGain(), pan=c.createStereoPanner();
      source.buffer=buffers[index];
      pan.pan.value=mode==='dual'?(swapPan ? -1 : 1)*DOMAIN_VO_CONFIG[name+'Pan']:0;
      source.connect(gain).connect(pan).connect(this.softClipShaper);
      const at=start+Math.max(0,DOMAIN_VO_CONFIG[name+'Delay']);
      const length=source.buffer.duration;
      this.shape(gain.gain,at,[[0,.0001],[.007,DOMAIN_VO_CONFIG.volume],[length-.035,DOMAIN_VO_CONFIG.volume],[length,.0001]]);
      const voice={source,gain,pan,at,name};
      this.domainVo.push(voice);
      source.onended=()=>{
        source.disconnect();gain.disconnect();pan.disconnect();
        this.domainVo=this.domainVo.filter(entry=>entry!==voice);
      };
      source.start(at);
    }
  }

  stopDomainVo(){
    this.voiceGeneration++;
    for(const voice of this.domainVo)this.fadeOut(voice);
    this.domainVo=[];
  }

  stopCombatAudio(){
    this.stopRctLoop();
    this.chantBedWanted=false;
    this.stopChantBed();
    this.cancelRangedSynth?.();
    this.battleSamples.clear();
    this.stopBgm();
    this.stopDomainVo();
    this.stopPurpleChantVoice();
    this.stopSukunaRealizeVoice();
    for(const id of this.blueLoops.keys())this.stopFloatingBlueLoop(id);
    this.setReaction(false);
    if(this.context){
      this.smooth(this.masterGain.gain,MASTER_BASE,.035);
      this.smooth(this.bgmDuckGain.gain,1,.035);
    }
  }

  fadeDefeat() {
    this.stopCombatAudio();
    if (this.context) this.smooth(this.masterGain.gain, .0001, .065);
  }

  play(name) {
    if (this.context?.state !== 'running') return;
    switch (name) {
      case 'cut': this.noise(450, 5700, .22, .4); this.tone(157, 47, .29, .22); break;
      case 'swing': this.noise(580, 2100, .15, .15); break;
      case 'punch': this.noise(1700, 130, .12, .46); this.tone(131, 44, .14, .29, 'triangle'); break;
      case 'waist-land': this.noise(360, 92, .19, .18); this.tone(82, 32, .21, .25, 'triangle'); break;
      case 'dash': this.playSukunaDash(); break;
      case 'blue': this.startFloatingBlueLoop('gojo'); break;
      case 'red': this.playRedFire(); break;
      case 'purple': this.playHollowPurple(); break;
      case 'black':
        this.triggerDuck(-15, .24, .5);
        if (!this.battleSamples.play(BATTLE_SFX.arc, { attack: .002, level: .90, bypass: true })) {
          this.noise(7900, 106, .39, .92, .51);
          this.tone(1860, 590, .10, .16, 'square', 0, { bypass: true });
        }
        if (!this.battleSamples.play(BATTLE_SFX.thunder, { delay: .04, level: .92, bypass: true }))
          this.tone(119, 33, .4, .55, 'triangle', 0, { bypass: true });
        break;
      case 'charge': this.noise(3100, 8100, .45, .35, 4.0); this.tone(1460, 3020, .28, .095, 'sine', .13); break;
      case 'dismantle': this.playDismantle(); break;
      case 'infinity': this.playInfinityBlock(); break;
      case 'amp': this.playDomainAmp(); break;
      case 'wheel': this.playMahoragaWheel(); break;
      case 'wheel-echo': this.playMahoragaWheelEcho(); break;
      case 'domain': this.noise(1520, 205, .60, .37); this.tone(66, 29, .63, .38); this.tone(479, 770, .42, .095, 'triangle', .17); break;
      case 'scrape': this.playShrineSlash(); break;
      case 'shatter':
        if (!this.playDomainShatter()) {
          this.noise(6650, 540, .62, .53, .53);
          this.tone(95, 34, .41, .54);
          this.tone(1520, 370, .24, .139, 'triangle');
        }
        break;
      case 'heart': this.tone(96, 33, .22, .63); this.tone(69, 28, .23, .40, 'sine', .105); this.noise(295, 65, .26, .22, 1.8); break;
      case 'chant-accent': this.tone(92, 39, .22, .31); this.tone(176, 82, .14, .14, 'triangle'); break;
      case 'guard': this.playSimpleDomain(); break;
      case 'rct': this.playRctHeal(); break;
      case 'wheel-break': this.playMahoragaWheelBreak(); break;
    }
  }
}
