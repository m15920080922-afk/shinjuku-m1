import { Vector3 } from 'three';

export const up = new Vector3(0, 1, 0);
export const planar = (from, to) => new Vector3(to.x - from.x, 0, to.z - from.z).normalize();
export const lateral = direction => new Vector3().crossVectors(direction, up);
export const flatDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export const face = (object, target) => { object.rotation.y = Math.atan2(target.x - object.position.x, target.z - object.position.z); };
export const wrapAngle = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
export const lerpAngle = (from, to, alpha) => from + wrapAngle(to - from) * Math.min(1, Math.max(0, alpha));
export function faceSmooth(object, target, speed, dt) {
  const dx = target.x - object.position.x, dz = target.z - object.position.z;
  if (dx * dx + dz * dz < 1e-8) return;
  object.rotation.y = lerpAngle(object.rotation.y, Math.atan2(dx, dz), 1 - Math.exp(-speed * dt));
}

export function guardChance(base, lastBlock) {
  if (lastBlock === undefined) return base;
  return Math.min(.85, Math.max(.15, base + (lastBlock ? -.18 : .18)));
}

export function separateFighters(defender, attacker, away, distance, defenderStep = distance / 2) {
  const defenderStart = defender.position.clone();
  const attackerStart = attacker.position.clone();
  defender.move(away.clone().multiplyScalar(defenderStep));
  // Give the other fighter the displacement lost to a wall or pillar.
  const defenderPush = defender.position.clone().sub(defenderStart).dot(away);
  attacker.move(away.clone().multiplyScalar(defenderPush - distance));
  const attackerPush = attackerStart.sub(attacker.position).dot(away);
  const remaining = distance - defenderPush - attackerPush;
  if (remaining > 1e-6) defender.move(away.clone().multiplyScalar(remaining));
}

export function circleIntersection(from, to, center, radius) {
  const direction = to.clone().sub(from);
  const offset = from.clone().sub(center);
  const c = offset.lengthSq() - radius * radius;
  if (c <= 0) return 0;
  const a = direction.lengthSq();
  const b = offset.dot(direction);
  const discriminant = b * b - a * c;
  if (a === 0 || discriminant < 0) return Infinity;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : Infinity;
}
