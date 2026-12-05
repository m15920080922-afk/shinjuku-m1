import { MathUtils } from 'three';

const pose = (torso, armL, armR, foreL, foreR, legL, legR, kneeL, kneeR, y = 0, head = [0, 0, 0]) => ({
  torso, upperArmL: armL, upperArmR: armR, forearmL: [foreL, 0, 0], forearmR: [foreR, 0, 0],
  hipL: legL, hipR: legR, legL: [kneeL, 0, 0], legR: [kneeR, 0, 0], head, y,
});
const guard = pose([.11, -.13, .04], [-.46, .05, -.24], [-.31, -.09, .23], -1.02, -1.10, [-.24, 0, -.13], [.22, 0, .13], .21, .22, -.035);
const neutral = pose([.06,-.07,.015], [-.21,.11,-.20], [-.13,-.06,.22], -.48,-.55, [-.12,0,-.12], [.11,0,.11], .10,.09, -.015);
const windL = pose([.18,.62,.16], [.62,.2,-.55], [-.68,-.12,.35], -1.45,-1.18, [-.34,0,-.14], [.33,.03,.21], .4,.39,-.10);
const punchL = pose([.30,-.62,-.07], [-1.34,-.16,-.08], [.22,.05,.32], -.10,-1.50, [-.35,0,-.15], [.24,0,.20], .36,.28,-.045,[.02,.19,0]);
const windR = pose([.12,-.83,-.19], [-.72,.12,-.32], [.67,-.15,.57], -1.36,-1.46, [.21,.10,-.15], [-.33,0,.20], .35,.43,-.13);
const punchR = pose([.31,.63,.12], [.12,.09,-.41], [-1.37,.07,.11], -1.51,-.13, [.24,0,-.15], [-.38,0,.16], .18,.43,-.055,[.03,-.26,0]);
const upper = pose([-.24,.76,-.19], [-2.31,-.27,-.52], [-.32,.04,.42], -.71,-1.58, [-.78,0,-.19], [.28,0,.31], .93,.42,-.01,[.02,-.28,0]);
const dash = pose([.59,.08,.04], [.85,.2,-.38], [.71,-.2,.40], -.26,-.26, [-.68,0,-.09], [.57,0,.14], 1.1,.38,-.235,[-.40,0,0]);
const dashStart = pose([.35,-.1,.11], [-.35,0,-.29], [.42,-.03,.44], -1.43,-.8, [-.54,0,-.11], [.4,0,.19], .67,.65,-.16,[-.2,0,0]);
const blue = pose([.03,-.22,-.09], [-1.43,.1,-.18], [.12,0,.30], -.14,-1.19, [-.24,0,-.17], [.23,0,.17], .37,.22,-.045);
const redCharge = pose([-.12,-.27,-.07], [-.41,.1,-.33], [-.63,-.08,.37], -.82,-1.76, [-.32,0,-.18], [.28,0,.21], .32,.27,-.05);
const red = pose([.16,.24,.08], [.22,.05,-.28], [-1.49,0,.13], -1.01,-.09, [-.30,0,-.13], [.33,0,.16], .32,.30,-.04);
const flick = pose([.025,.21,.03], [-.05,0,-.26], [-.88,.08,.39], -.73,-1.20, [-.2,0,-.11], [.16,0,.06], .24,.27,-.02);
const hit = pose([-.43,-.26,-.14], [-.51,.22,-.61], [-.62,-.08,.68], -.42,-.39, [-.38,0,-.26], [.30,0,.19], .45,.65,-.11,[-.18,0,.12]);
const parry = pose([-.08,-.24,-.07], [-.89,.20,-.38], [-.58,-.30,.50], -1.33,-1.63, [-.22,0,-.14], [.19,0,.14], .29,.32,-.055);
const deflect = pose([.02,.17,.04], [-.76,.12,-.61], [-.48,-.10,.32], -.88,-1.30, [-.22,0,-.14], [.19,0,.14], .22,.26,-.04);
const sukunaGuard = pose([.19,-.025,0], [-.86,.23,-.30], [-.86,-.23,.30], -1.64,-1.64, [-.27,0,-.15], [.15,0,.14], .34,.32,-.073);
const sukunaGuardBrace = { ...sukunaGuard, torso:[.23,0,.02], upperArmL:[-.91,.26,-.29], upperArmR:[-.91,-.26,.29] };
const sukunaGuardBreak = pose([-.34,.27,.13], [-.68,-.12,-.93], [-.65,.11,1.02], -.60,-.45, [-.23,0,-.21], [.29,0,.25], .56,.45,-.09);
const sukunaCounterWind = pose([.16,-.49,-.09], [-.68,.06,-.30], [.41,-.12,.43], -1.35,-1.72, [.22,0,-.15], [-.34,0,.17], .38,.46,-.09);
const run = side => pose([.29,.16*side,.045*side], [-.46*side,.04,-.23], [.46*side,-.04,.24], -1.06,-1.10, [-.63*side,0,-.10], [.63*side,0,.10], side < 0 ? .91 : .15, side > 0 ? .91 : .15,-.05,[-.17,0,0]);

const lookUp = pose([0,0,0], [-.16,.04,-.30], [-.20,-.04,.31], -.41,-.39, [-.22,0,-.13], [.21,0,.13], .20,.23,-.045);

export const PoseBank = {
  idle: [[0,neutral],[.50,guard],[1,neutral]],
  run: [[0,run(1)],[.25,guard],[.5,run(-1)],[.75,guard],[1,run(1)]],
  attack_1: [[0,guard],[.23,windL],[.29,punchL],[.40,punchL],[.71,windR],[1,guard]],
  attack_2: [[0,guard],[.25,windR],[.30,punchR],[.43,punchR],[.74,windL],[1,guard]],
  attack_3: [[0,guard],[.23,windR],[.29,upper],[.41,upper],[.68,hit],[1,guard]],
  dash: [[0,guard],[.12,dashStart],[.21,dash],[.63,dash],[.85,dashStart],[1,guard]],
  cast_blue: [[0,guard],[.42,redCharge],[.53,blue],[.73,blue],[1,guard]],
  cast_red: [[0,guard],[.39,redCharge],[.5,red],[.67,red],[1,guard]],
  dismantle_flick: [[0,guard],[.55,flick],[.78,flick],[.84,red],[.91,red],[1,guard]],
  domain_sign: [[0,guard],[.55,redCharge],[1,redCharge]],
  Gojo_AutoGuard: [[0,guard],[.20,parry],[.48,deflect],[1,guard]],
  Sukuna_Guard: [[0,sukunaGuard],[.5,sukunaGuardBrace],[1,sukunaGuard]],
  Sukuna_GuardBreak: [[0,sukunaGuard],[.18,sukunaGuardBreak],[.43,sukunaGuardBreak],[1,guard]],
  Sukuna_GuardCounter: [[0,sukunaGuard],[.39,sukunaCounterWind],[.46,sukunaCounterWind],[.5,punchR],[.64,punchR],[1,guard]],
  hit_react: [[0,guard],[.18,hit],[.52,hit],[1,guard]],
  fall: [[0,hit],[1,hit]],
  finale_look_up: [[0,{...neutral,torso:[0,0,0]}],[1,lookUp]],
};

export function applyPose(bones, clip, progress, blend) {
  const keyframes = PoseBank[clip] ?? PoseBank.idle;
  const t = MathUtils.clamp(progress, 0, 1);
  let next = 1;
  while (next < keyframes.length - 1 && keyframes[next][0] < t) next++;
  const [start, a] = keyframes[next - 1];
  const [end, b] = keyframes[next];
  const alpha = MathUtils.smoothstep(t, start, end);
  for (const key of Object.keys(a)) {
    if (key === 'y') continue;
    const r = bones[key].rotation;
    r.x = MathUtils.lerp(r.x, MathUtils.lerp(a[key][0], b[key][0], alpha), blend);
    r.y = MathUtils.lerp(r.y, MathUtils.lerp(a[key][1], b[key][1], alpha), blend);
    r.z = MathUtils.lerp(r.z, MathUtils.lerp(a[key][2], b[key][2], alpha), blend);
  }
  bones.pelvis.position.y = MathUtils.lerp(bones.pelvis.position.y, .9 + MathUtils.lerp(a.y, b.y, alpha), blend);
}
