import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { makeShrine } from './ShrineModel.js';

const directionVertex = `varying vec3 vDirection;
  void main(){vDirection=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;

function blackHole() {
  const sky = new T.Mesh(new T.SphereGeometry(64,40,26), new T.ShaderMaterial({
    side:T.BackSide, depthWrite:false,
    uniforms:{ uTime:{value:0},uAxis:{value:new T.Vector3(0,.30,-1).normalize()} },
    vertexShader:directionVertex,
    fragmentShader:`varying vec3 vDirection; uniform vec3 uAxis; uniform float uTime;
      float seed(float x){return fract(sin(x*91.731)*47153.529);}
      void main(){vec3 ray=normalize(vDirection);vec3 right=normalize(cross(uAxis,vec3(0.0,1.0,0.0)));
      vec3 up=cross(right,uAxis);float front=dot(ray,uAxis);vec2 p=vec2(dot(ray,right),dot(ray,up))/max(.19,front);
      float r=length(p);float theta=atan(p.y,p.x);float angle=theta*0.15915494+.5;float ring=.138;
      float gap=r-ring;float aa=max(.0009,fwidth(r)*.58);
      float horizon=1.0-smoothstep(aa,.0034+aa,abs(gap));
      float dusk=exp(-abs(gap)*49.0);float near=exp(-abs(gap)*175.0);
      float rayId=floor(angle*264.0);float rayJ=seed(rayId);
      float thread=1.0-smoothstep(.021,.16,abs(fract(angle*264.0)-.5));
      float extent=.21+rayJ*rayJ*.84;float radius=r+.014*sin(theta*11.0+uTime*.36);
      float data=thread*smoothstep(.145,.177,radius)*(1.0-smoothstep(extent*.75,extent,radius));
      float echo=(1.0-smoothstep(.002,.012,abs(r-.173-.007*sin(theta*6.0))))*(.20+.35*seed(rayId+19.0));
      float scan=.55+.26*sin(r*191.0-uTime*5.0+rayJ*7.0)+.18*sin(r*278.0+rayJ*40.0);
      vec3 bg=vec3(.00061,.00091,.00182)+vec3(.006,.008,.018)*max(0.0,ray.y)*.8;
      vec3 silver=vec3(1.0,.973,.897);vec3 color=bg;
      if(front>.0){color+=silver*(horizon*.87+dusk*.026+near*.024+data*scan*(.048+rayJ*.43)+echo*.11);
      color=mix(vec3(.00009,.00010,.00015),color,smoothstep(ring-.006,ring+.001,r));}
      gl_FragColor=vec4(color,1.0);}`,
  }));
  sky.renderOrder=-2;
  sky.name='BlackHoleEventHorizon';
  return sky;
}

function shell() {
  const dome = new T.Mesh(new T.SphereGeometry(24,52,32), new T.ShaderMaterial({
    side:T.BackSide, transparent:true, depthWrite:false,
    uniforms:{uTime:{value:0},uCrackProgress:{value:0}},vertexShader:directionVertex,
    fragmentShader:`varying vec3 vDirection;uniform float uTime,uCrackProgress;
      vec2 seed(vec2 p){return fract(sin(vec2(dot(p,vec2(57.71,112.29)),dot(p,vec2(193.21,81.10))))*43758.5453);}
      void main(){vec3 d=normalize(vDirection);float height=1.0-acos(clamp(d.y,-1.,1.))/3.14159;
      vec2 p=vec2(atan(d.x,d.z)*3.7,height*17.0);p+=vec2(sin(height*19.0)*.22,cos(p.x*3.0)*.24);
      vec2 id=floor(p);float a=99.0,b=99.0;float cell=0.0;
      for(int x=-1;x<=1;x++){for(int y=-1;y<=1;y++){vec2 k=id+vec2(float(x),float(y));vec2 h=seed(k);
       float g=length(k+.22+h*.57-p); if(g<a){b=a;a=g;cell=h.x;}else if(g<b){b=g;}}}
      float edge=b-a;float spread=smoothstep(.987-uCrackProgress*.80,1.045-uCrackProgress*.80,height+.051*cell);
      float w=.0036+.037*uCrackProgress*uCrackProgress;
      float line=(1.0-smoothstep(w*.52,w+fwidth(edge),edge))*spread;
      float glints=pow(max(0.,sin(p.x*64.0+p.y*28.0-uTime*25.0+cell*51.0)),18.0)*line;
      float scar=(1.0-smoothstep(w*.65,w*2.9,edge))*spread*uCrackProgress;
      vec3 red=vec3(.54,.014,.038);vec3 pale=vec3(.83,.79,.77);
      vec3 ink=vec3(.0027,.004,.008);vec3 rgb=mix(ink,mix(red,pale,step(.32,cell)),line)+glints*vec3(.86,.23,.17)+red*scar*.17;
      gl_FragColor=vec4(rgb,min(.89,.09+line*.78+scar*.14));}`,
  }));
  dome.name='UnlimitedVoidShell';
  dome.renderOrder=3;
  return dome;
}

function mirror() {
  const base = Reflector.ReflectorShader;
  const ground = new Reflector(new T.CircleGeometry(24,80), {
    textureWidth:768,textureHeight:448,multisample:0,clipBias:.003,color:0xffffff,
    shader:{ ...base, fragmentShader:`uniform sampler2D tDiffuse; varying vec4 vUv;
      void main(){vec3 reflectColor=texture2DProj(tDiffuse,vUv).rgb;
      gl_FragColor=vec4(vec3(.0021,.0032,.0051)+reflectColor*.19,1.0);}` },
  });
  ground.name='VoidMirror';
  ground.rotation.x=-Math.PI/2;
  ground.position.y=-.018;
  return ground;
}

function mist() {
  const layer = new T.Mesh(new T.CircleGeometry(33,56), new T.ShaderMaterial({
    side:T.DoubleSide,transparent:true,depthWrite:false,
    uniforms:{uTime:{value:0},uTint:{value:new T.Color(0x3b070e)}},
    vertexShader:`varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`varying vec2 p;uniform float uTime;uniform vec3 uTint;
      float hash(vec2 x){return fract(sin(dot(x,vec2(57.318,128.73)))*43758.5453);}
      float noise(vec2 x){vec2 i=floor(x),f=fract(x);f=f*f*(3.0-2.0*f);
      return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);}
      void main(){vec2 q=p*vec2(.23,.61)+vec2(uTime*.66,uTime*.13);
      float h=noise(q*.53)*.55+noise(q*1.5)*.31+noise(q*3.0)*.14;
      float a=smoothstep(.21,.84,h)*(1.0-smoothstep(21.,31.,length(p)));
      gl_FragColor=vec4(uTint,a*.54);}`,
  }));
  layer.rotation.x=-Math.PI/2;
  layer.position.y=.25;
  return layer;
}

export class DomainScenery {
  constructor() {
    this.void = new T.Group();
    this.shrine = new T.Group();
    this.sky = blackHole();
    this.shell = shell();
    this.mist = mist();
    this.mirror = mirror();
    this.void.add(this.sky, this.mirror, this.shell);
    this.shrine.add(this.mist);
    this.time = 0;
  }

  setReflectionScale(scale) { this.mirror.getRenderTarget().setSize(768 * scale, 448 * scale); }

  setShrine(asset) {
    const prev = this.landmark?.root;
    const pos = prev?.position.clone();
    const rotY = prev?.rotation.y;
    prev?.removeFromParent();
    this.landmark = makeShrine(asset);
    if (pos) {
      this.landmark.root.position.copy(pos);
      this.landmark.root.rotation.y = rotY;
    }
    const rim=new T.PointLight(0x851125,36,23,2);
    rim.position.set(-4.1,8.1,-3.8);
    this.landmark.root.add(rim);
    this.shrine.add(this.landmark.root);
  }

  alignVoid(player, boss) {
    const axis = this.sky.material.uniforms.uAxis.value;
    axis.copy(boss).sub(player).setY(0).normalize();
    if (axis.lengthSq() < .01) axis.set(0,0,-1);
    axis.y = .265;
    axis.normalize();
    this.crack(0);
  }

  placeShrine(position, away) {
    const root = this.landmark.root;
    root.position.copy(position).addScaledVector(away,18).setY(0);
    root.rotation.y=Math.atan2(-away.x,-away.z);
    return root.position;
  }

  crack(progress) { this.shell.material.uniforms.uCrackProgress.value=progress; }

  update(dt) {
    this.time+=dt;
    if (this.void.visible) {
      this.sky.material.uniforms.uTime.value=this.time;
      this.shell.material.uniforms.uTime.value=this.time;
    }
    if (this.shrine.visible) {
      this.mist.material.uniforms.uTime.value=this.time;
      const material = this.landmark?.core?.material;
      if (!this.landmark.external && material?.emissive) material.emissiveIntensity=1.8+1.42*(.5+.5*Math.sin(this.time*4.7))+.22*Math.sin(this.time*11);
      if(material?.uniforms?.uTime) material.uniforms.uTime.value=this.time;
    }
  }
}
