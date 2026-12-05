export const BATTLE_SFX = {
  purple: 'sfx_purple_unlimited',
  red: 'sfx_gojo_red',
  blueDash: 'sfx_blue_dash',
  blueOrb: 'sfx_blue_orb',
  chantBed: 'sfx_blue_chant_bed',
  arc: 'sfx_blackflash_arc',
  thunder: 'sfx_blackflash_thunder',
  shatter: 'sfx_domain_shatter',
  punch: 'sfx_punch',
  dismantleCharge: 'sfx_sukuna_dismantle_charge',
  dismantle: 'sfx_sukuna_dismantle',
  spaceCharge: 'sfx_sukuna_space_charge',
  spaceSlash: 'sfx_sukuna_space_slash',
  bloodCharge: 'sfx_sukuna_blood_charge',
  bloodFire: 'sfx_sukuna_blood_fire',
  infinity: 'sfx_gojo_infinity',
  gojoSwing: 'sfx_gojo_swing',
  sukunaSwing: 'sfx_sukuna_swing',
  gojoHit: 'sfx_gojo_hit',
  sukunaHit: 'sfx_sukuna_hit',
  gojoParry: 'sfx_gojo_parry',
  sukunaGuard: 'sfx_sukuna_guard',
  sukunaGuardBreak: 'sfx_sukuna_guard_break',
  simpleDomain: 'sfx_gojo_simple_domain',
  wheel: 'sfx_mahoraga_wheel',
  wheelBreak: 'sfx_mahoraga_wheel_break',
  domainAmp: 'sfx_sukuna_amp',
  sukunaDash: 'sfx_sukuna_dash',
};

export class BattleSamples {
  constructor(audio) {
    this.audio = audio;
    this.decoded = new Map();
    this.failed = new Set();
    this.active = new Set();
  }

  preload(context) {
    for (const file of Object.values(BATTLE_SFX)) {
      void this.audio.load(file).then(buffer => {
        if (this.audio.context !== context) return;
        if (buffer) this.decoded.set(file, buffer);
        else this.failed.add(file);
      });
    }
  }

  clear() {
    for (const track of this.active) track.fade(0);
  }

  stopGroup(group, fade) {
    for (const track of this.active) if (track.group === group) track.fade(fade);
  }

  play(file, {
    offset = 0, duration = Infinity, rate = 1, level = 1, attack = .004, release = .08,
    delay = 0, at, cutoff, bypass = false, group = file, limit = 1, replace = .04, loop = false,
  } = {}) {
    const context = this.audio.context;
    const buffer = this.decoded.get(file);
    if (context?.state !== 'running' || !buffer) return null;
    const length = Math.min(duration, buffer.duration - offset);
    if (length <= 0) return null;
    const previous = [...this.active].filter(track => track.group === group && !track.fading);
    for (const track of previous.slice(0, Math.max(0, previous.length - limit + 1))) track.fade(replace);

    const source = context.createBufferSource();
    const gain = context.createGain();
    const filter = cutoff ? this.audio.filter('lowpass', cutoff) : null;
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = rate;
    if (filter) source.connect(filter).connect(gain);
    else source.connect(gain);
    this.audio.connectVoice(gain, { bypass });
    const when = at ?? context.currentTime + delay;
    const audible = loop ? Infinity : length / rate;
    const fadeIn = Math.min(attack, audible * .25);
    const fadeOut = Math.min(release, audible * .65);
    const envelope = [[0, .0001], [fadeIn, level]];
    if (!loop) envelope.push([audible - fadeOut, level], [audible, .0001]);
    this.audio.shape(gain.gain, when, envelope);

    const disconnect = () => {
      this.active.delete(track);
      source.onended = null;
      source.disconnect();
      filter?.disconnect();
      gain.disconnect();
    };
    const track = {
      group,
      fading: false,
      fade: (seconds = .06) => {
        if (!this.active.has(track)) return;
        const now = context.currentTime;
        if (seconds <= 0 || when > now) {
          source.stop(now);
          disconnect();
        } else if (!track.fading) {
          track.fading = true;
          const end = Math.max(now, Math.min(when + audible, now + seconds));
          this.audio.smooth(gain.gain, .0001, end - now, now);
          source.stop(end);
        }
      },
    };
    source.onended = disconnect;
    this.active.add(track);
    if (loop) source.start(when, offset);
    else source.start(when, offset, length);
    return track;
  }
}
