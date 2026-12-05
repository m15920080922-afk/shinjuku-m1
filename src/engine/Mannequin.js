import * as T from 'three';
import { randomStream } from './ArenaTextures.js';

const matte = (color, roughness = .83) => new T.MeshStandardMaterial({ color, roughness, flatShading: true });
const cube = new T.BoxGeometry(1, 1, 1);

function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function block(parent, material, x, y, z, w, h, d) {
  const mesh = part(parent, cube, material, x, y, z);
  mesh.scale.set(w, h, d);
  return mesh;
}

function profile(rings) {
  const bevel = [[-.7,-1],[.7,-1],[1,-.68],[1,.68],[.7,1],[-.7,1],[-1,.68],[-1,-.68]];
  const points = [];
  const indices = [];
  for (const [y, x, z, offset = 0] of rings) for (const [cx, cz] of bevel) points.push(cx * x, y, cz * z + offset);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < 8; j++) {
      const a = i * 8 + j, b = i * 8 + (j + 1) % 8;
      indices.push(a, a + 8, b, b, a + 8, b + 8);
    }
  }
  const top = (rings.length - 1) * 8;
  for (let i = 1; i < 7; i++) indices.push(0, i, i + 1, top, top + i + 1, top + i);
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3));
  geo.setIndex(indices);
  const flat = geo.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

function hairSpike(parent, mat, start, tip, radius) {
  const direction = tip.clone().sub(start);
  const mesh = part(parent, new T.ConeGeometry(radius, direction.length(), 4), mat);
  mesh.position.copy(start).lerp(tip, .5);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction.normalize());
  mesh.rotateY(.47);
}

export function makeMannequin(isSukuna) {
  const root = new T.Group();
  root.name = 'root';
  const bones = {};
  const joint = (parent, name, x, y, z) => {
    const bone = new T.Bone();
    bone.name = name;
    bone.position.set(x, y, z);
    parent.add(bone);
    bones[name] = bone;
    return bone;
  };
  const shirt = matte(isSukuna ? 0x121318 : 0x111318);
  const cloth = matte(isSukuna ? 0xeae5dc : 0xddd8ce);
  const crease = matte(isSukuna ? 0xb3aba2 : 0xc0b8ae);
  const pants = isSukuna ? matte(0x16181f) : cloth;
  const seam = matte(isSukuna ? 0x252934 : 0xc2bbb1);
  const shoes = matte(0x090a10);
  const skin = matte(isSukuna ? 0xd4b299 : 0xd8b8a0);
  const dark = matte(0x0b0c10);
  const hair = matte(isSukuna ? 0x14171d : 0xf0f4fa);
  skin.emissive.setHex(isSukuna ? 0xd4b299 : 0xd8b8a0);
  skin.emissiveIntensity=.039;
  if(!isSukuna){hair.emissive.setHex(0xf0f4fa);hair.emissiveIntensity=.046;}
  const hairDark = matte(isSukuna ? 0x22262e : 0xbbc8d6);
  const glowColor = isSukuna ? 0xff1e38 : 0x66e8ff;
  const eyes = new T.MeshStandardMaterial({ color: glowColor, emissive: glowColor, emissiveIntensity: isSukuna ? 2.4 : 2.2 });
  const pelvis = joint(root, 'pelvis', 0, .90, 0);
  const torso = joint(pelvis, 'torso', 0, .08, 0);
  part(pelvis, profile([[-.13,.186,.115],[-.03,.193,.128],[.09,.136,.090]]), pants);
  part(torso, profile([[-.055,.125,.083],[.03,.140,.092],[.12,.168,.108],[.24,.207,.122],[.302,.215,.122],[.350,.179,.101],[.373,.087,.076]]), shirt);
  part(torso, profile([[.353,.077,.071],[.432,.064,.061],[.467,.059,.057]]), isSukuna ? shirt : skin);
  if (isSukuna) addJacket(torso, pelvis, cloth, crease);
  const belt = part(torso, profile([[-.045,.151,.109],[-.028,.149,.112],[.014,.146,.102],[.027,.140,.101]]), dark);
  belt.rotation.z = -.055;
  const knot = part(torso, profile([[-.027,.033,.024],[.013,.043,.032],[.027,.032,.020]]), dark, -.06, -.013, .112);
  knot.rotation.z = .35;
  const tail = part(pelvis, profile([[-.143,.018,.007,-.007],[-.047,.025,.009],[.061,.026,.011]]), dark, -.066, .023, .130);
  tail.rotation.set(.11, .22, -.26);
  const head = joint(torso, 'head', 0, .47, .005);
  part(head, profile([[-.003,.044,.051,.022],[.019,.060,.063,.022],[.044,.076,.077,.021],[.092,.085,.087,.009],[.145,.087,.086],[.194,.070,.068]]), skin);
  part(head, profile([[.124,.090,.083,-.011],[.169,.099,.095,-.007],[.220,.067,.073,-.008]]), hairDark);
  part(head, profile([[.043,.012,.011],[.064,.018,.018],[.094,.011,.010]]), skin, 0, 0, .101);
  block(head, matte(isSukuna ? 0x50302b : 0x8e6051), 0, .025, .090, .034, .004, .008);
  for (const direction of [-1, 1]) {
    part(head, profile([[.051,.012,.018],[.073,.017,.023],[.103,.011,.017]]), skin, direction * .077, 0, .005);
    block(head, dark, direction * .043, .098, .096, .048, .013, .006).rotation.z = direction * .21;
    block(head, eyes, direction * .043, .098, .100, .039, .0049, .006).rotation.z = direction * .21;
    const brow = block(head, isSukuna ? dark : hairDark, direction * .041, .114, .093, .052, .006, .009);
    brow.rotation.z = direction * .23;
    if (isSukuna) {
      block(head, dark, direction * .060, .061, .090, .010, .047, .007).rotation.z = direction * -.51;
      block(head, dark, direction * .068, .082, .086, .026, .006, .010).rotation.z = direction * .33;
    }
  }
  if (isSukuna) {
    block(head, dark, 0, .144, .087, .039, .007, .008);
    block(head, dark, 0, .133, .088, .009, .028, .009);
    block(head, dark, 0, .081, .116, .009, .017, .005);
  }
  const random = randomStream(isSukuna ? 80 : 2412);
  for (let i = 0; i < 31; i++) {
    const angle = i * 2.39996;
    const radius = .03 + random() * .06;
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    const start = new T.Vector3(x, .154 + random() * .061, z);
    const tip = new T.Vector3(x * (isSukuna ? 1.58 : 1.25) + .019, .250 + random() * .093 - radius * .34, z * 1.55 - .020);
    hairSpike(head, i % 4 === 0 ? hairDark : hair, start, tip, .020 + random() * .028);
  }
  addLimbs({ torso, pelvis, joint, isSukuna, shirt, skin, pants, shoes, seam, dark });
  const height = new T.Box3().setFromObject(root, true).max.y;
  root.scale.setScalar((isSukuna ? 1.80 : 1.82) / height);
  return { root, bones };
}

function lapel(parent, material, points) {
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(points.flat(), 3));
  g.setIndex([0,1,2,0,2,3,3,2,4,3,4,5]);
  const mesh = part(parent, g.toNonIndexed(), material);
  mesh.geometry.computeVertexNormals();
  mesh.material.side = T.DoubleSide;
}

function addJacket(torso, pelvis, cloth, crease) {
  part(torso, profile([[-.054,.151,.105], [.032,.160,.114], [.190,.215,.122], [.258,.218,.119]]), cloth);
  for (const side of [-1,1]) {
    const p = side * .100;
    const z = side > 0 ? .011 : 0;
    lapel(torso, cloth, [[p*.64,.368,.077], [p*1.78,.337,.085], [p*2.16,.232,.134], [-p*.52,.124,.135+z], [p*1.36,.026,.117],[p*.54,.014,.124+z]]);
    const collar = part(torso, profile([[0,.020,.008],[.13,.025,.009],[.331,.022,.009]]), crease, -p*.70, .089, .139+z);
    collar.rotation.z = -side*.48;
    const back = part(torso, profile([[.116,.077,.030],[.274,.084,.029],[.336,.070,.026],[.36,.043,.018]]), cloth, p, 0, -.093);
    back.rotation.z = -side*.12;
    const hem = part(pelvis, profile([[-.23,.075,.055],[-.145,.085,.058],[.076,.080,.051]]), cloth, p, .059, p*.52+.057);
    hem.rotation.z = side*.12;
  }
}

function addLimbs({ torso, pelvis, joint, isSukuna, shirt, skin, pants, shoes, seam, dark }) {
  for (const direction of [-1, 1]) {
    const side = direction === 1 ? 'L' : 'R';
    const shoulder = joint(torso, `shoulder${side}`, direction * .196, .301, 0);
    const arm = joint(shoulder, `upperArm${side}`, 0, 0, 0);
    const fore = joint(arm, `forearm${side}`, 0, -.252, 0);
    const hip = joint(pelvis, `hip${side}`, direction * .113, -.032, 0);
    const leg = joint(hip, `leg${side}`, 0, -.395, 0);
    part(arm, profile([[-.264,.044,.043],[-.206,.052,.058],[-.132,.065,.066],[-.064,.069,.066],[.010,.074,.064],[.052,.050,.048]]), skin);
    if (!isSukuna) part(arm, profile([[-.134,.064,.070],[-.112,.070,.074],[-.052,.079,.075],[.017,.078,.071],[.058,.046,.042]]), shirt);
    part(fore, profile([[-.205,.029,.033],[-.145,.045,.048],[-.073,.054,.052],[-.015,.050,.054],[.016,.042,.048]]), skin);
    if (isSukuna) {
      for (const y of [-.083,-.106]) part(arm, profile([[y,.073,.070],[y+.010,.073,.070]]), dark);
      for (const y of [-.063,-.086]) part(fore, profile([[y,.056,.056],[y+.010,.056,.056]]), dark);
      part(fore, profile([[-.207,.034,.038],[-.193,.034,.038]]), dark);
    }
    part(fore, profile([[-.273,.035,.036,.017],[-.248,.049,.046,.012],[-.219,.044,.043,.003],[-.192,.031,.035]]), skin);
    block(fore, skin, direction*.035, -.230, .023, .026,.050,.033).rotation.z = direction*.23;
    part(hip, profile([[-.413,.107,.089,.019],[-.36,.125,.108,.016],[-.28,.117,.096],[-.14,.134,.116,-.008],[.04,.108,.103]]), pants);
    part(leg, profile([[-.381,.092,.083,.015],[-.35,.107,.092,.011],[-.24,.101,.084],[-.129,.116,.100,-.011],[.037,.110,.091,.014]]), pants);
    for (const i of [-1,1]) {
      const folds = part(leg, profile([[-.358,.012,.012],[-.231,.025,.021,-.014],[-.061,.015,.013,-.008]]), seam, i*.066,-.009,.075);
      folds.rotation.z = i * .11;
    }
    part(leg, profile([[-.471,.071,.109,.048],[-.443,.070,.117,.043],[-.407,.064,.103,.043],[-.353,.052,.065,.008]]), shoes);
  }
}
