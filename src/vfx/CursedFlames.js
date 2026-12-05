import * as T from 'three';

const plane = new T.PlaneGeometry(1, 1, 1, 16);
plane.translate(0, .39, 0);
const up = new T.Vector3(0, 1, 0);
const colors = { blue: 0x00d8ff, red: 0xe6192e, ink: 0x82121f };

function flameMaterial(tone, seed) {
  return new T.ShaderMaterial({
    side: T.DoubleSide, depthWrite: true,
    uniforms: { uTime: { value: 0 }, uTint: { value: new T.Color(colors[tone]) }, uSeed: { value: seed }, uInk: { value: tone === 'ink' ? 1 : 0 } },
    vertexShader: `varying vec2 vUv; uniform float uTime, uSeed;
      void main(){vUv=uv; vec3 p=position; p.x+=(sin(uv.y*9.0-uTime*9.2+uSeed)*.13 + sin(uv.y*18.0+uTime*5.2)*.045)*uv.y;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);}`,
    fragmentShader: `varying vec2 vUv; uniform float uTime,uSeed,uInk; uniform vec3 uTint;
      float tooth(float x){return abs(fract(x)-.5)*2.0;}
      void main(){float y=vUv.y;float bias=(tooth(y*3.0-uTime*5.0+uSeed)*.105-.053)*y;
      float x=abs(vUv.x-.5+bias);float rim=(.48-.34*y)*(.68+.32*tooth(y*7.0-uTime*4.1+uSeed));
      rim*=1.0-smoothstep(.76,1.0,y);if(x>rim || y<.018)discard;
      float streams=tooth(y*7.6-uTime*7.0+vUv.x*1.45+uSeed);
      float inside=step(x,rim*(.52-.10*uInk)-.031)*step(.05,y)*step(y,.88-.10*uInk);
      vec3 ink=vec3(.00152,.00152,.00212);vec3 lit=uTint*mix(1.34,.54,uInk)*(.60+streams*.74);
      lit+=vec3(.12,.15,.18)*pow(max(streams,0.0),5.0)*(1.0-uInk);
      gl_FragColor=vec4(mix(ink,lit,inside),1.0);}`,
  });
}

function emitter(tone, count, seed) {
  const group = new T.Group();
  for (let i = 0; i < count; i++) {
    const blade = new T.Mesh(plane, flameMaterial(tone, seed + i * 1.42));
    blade.rotation.set((i - 1) * .22, 1.57 * i + seed, .23 - i * .09);
    blade.position.x = (i - (count - 1) / 2) * .025;
    group.add(blade);
  }
  return group;
}

export class CursedFlames {
  constructor(scene, player, boss) {
    this.group = new T.Group();
    this.group.name = 'CursedFlames';
    scene.add(this.group);
    this.fighters = [player, boss];
    this.fists = [0, 1].map(i => [0, 1].map(j => emitter(i ? 'red' : 'blue', 3, j * 2.61)));
    this.ampEdges = Array.from({ length: 6 }, (_, i) => emitter('ink', 2, i * .81));
    this.ampFoot = new T.Mesh(new T.RingGeometry(.41, .53, 54), new T.ShaderMaterial({
      side: T.DoubleSide, transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: `varying vec2 p;uniform float uTime;void main(){float a=atan(p.y,p.x);float r=length(p);
      float s=pow(.5+.5*sin(a*13.0-r*69.0-uTime*13.0),3.0)*smoothstep(.405,.457,r)*(1.0-smoothstep(.47,.535,r));
      gl_FragColor=vec4(vec3(.053,.006,.010),s*.85);}`,
    }));
    this.ampFoot.rotation.x = -Math.PI / 2;
    this.group.add(...this.fists.flat(), ...this.ampEdges, this.ampFoot);
    this.fighters.forEach((fighter,index)=>['L','R'].forEach((side,i)=>{
      const socket=fighter.actor.sockets[side];
      const flame=this.fists[index][i];
      if(socket)socket.add(flame);
      flame.userData.actorExtra=true;
    }));
    this.time = 0;
  }

  update(dt, cinematic, fighters = this.fighters) {
    this.time += dt;
    const [player, boss] = fighters;
    const attacking = player.machine.action.startsWith('ATTACK');
    const rush = boss.state !== 'STALK_STRAFE';
    const scale = [player.flow > 0 ? 1.85 : attacking ? 1.52 : 1, boss.amplified ? 1.99 : rush ? 1.56 : 1];
    for (const [index, fighter] of fighters.entries()) {
      for (const [i, side] of ['L','R'].entries()) {
        const first = this.fists[index][i];
        const hand = fighter.actor.hand(side);
        const wrist = fighter.actor.hand(side, -.121);
        const socket=fighter.actor.sockets[side];
        if(socket){socket.worldToLocal(hand);socket.worldToLocal(wrist);}
        first.position.copy(hand).lerp(wrist, .30);
        first.quaternion.setFromUnitVectors(up, hand.sub(wrist).normalize());
        first.scale.set(.234 * scale[index] ** .48, .265 * scale[index], .234 * scale[index] ** .48);
        if(socket)first.scale.divide(socket.getWorldScale(new T.Vector3()));
        first.visible = !cinematic;
        for (const mesh of first.children) mesh.material.uniforms.uTime.value = this.time;
      }
    }
    const amp = boss.amplified && !cinematic;
    this.ampFoot.visible = amp;
    this.ampFoot.position.copy(boss.position).setY(.037);
    this.ampFoot.material.uniforms.uTime.value = this.time;
    for (const [i, edge] of this.ampEdges.entries()) {
      edge.visible = amp;
      if (!amp) continue;
      const side = i % 2 ? -1 : 1;
      edge.position.copy(i < 2 ? boss.actor.hand(side > 0 ? 'L' : 'R', -.105) : boss.object.localToWorld(new T.Vector3(side * (.19 + i * .017), .60 + i * .135, i > 3 ? -.11 : .10)));
      edge.rotation.set(.27, boss.object.rotation.y + i * 1.24, -side * (.22 + Math.sin(this.time * 11 + i)*.29));
      edge.scale.set(.32, .43 + Math.sin(this.time * 16 + i) * .09, .32);
      for (const mesh of edge.children) mesh.material.uniforms.uTime.value = this.time;
    }
  }
}
