import * as T from 'three';
import { randomStream } from './ArenaTextures.js';

const groundVertex=/* glsl */`
  varying vec2 ground;
  varying float depth;
  void main(){ground=(modelMatrix*vec4(position,1.0)).xz;
    vec4 view=modelViewMatrix*vec4(position,1.0);
    depth=-view.z;gl_Position=projectionMatrix*view;}
`;
const groundFragment=/* glsl */`
  varying vec2 ground;
  varying float depth;
  uniform vec2 uImpact;
  uniform float uRift;
  vec2 randomCell(vec2 p){return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453);}
  void main(){
    vec2 warp=vec2(sin(ground.y*.53)+.14*sin(ground.y*7.1),cos(ground.x*.64)+.14*cos(ground.x*8.4));
    vec2 p=ground*.76+warp*.23;
    vec2 cell=floor(p), uv=fract(p);
    float first=8., second=8.;
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 offset=vec2(float(x),float(y));
      vec2 d=offset+randomCell(cell+offset)*.86+.07-uv;
      float q=dot(d,d);
      second=min(second,max(q,first));first=min(first,q);
    }
    float crack=1.-smoothstep(.016,.063,second-first);
    float grain=randomCell(floor(ground*44.)).x;
    float radius=length(ground-uImpact);
    float soot=.38+.62*smoothstep(2.,35.,radius+warp.x*3.7);
    float rays=.91+.09*cos(atan(ground.y-uImpact.y,ground.x-uImpact.x)*19.+sin(radius*.55+warp.y)*2.);
    vec3 groundColor=mix(vec3(.028,.030,.036),vec3(.026,.015,.018),uRift)*(soot*rays)*(.73+grain*.48+first*.18);
    groundColor=mix(groundColor,vec3(.006,.006,.009),crack*.84);
    float fog=1.-exp(-pow(depth*.031,2.));
    gl_FragColor=vec4(mix(groundColor,mix(vec3(.016,.014,.018),vec3(.013,.006,.011),uRift),fog),1.);
  }
`;

function atmosphere(count, mode, random){
  const position=[], parameters=[];
  for(let i=0;i<count;i++){
    const angle=random()*Math.PI*2;
    const radius=(mode===2?1.5:mode===1&&i%3===0?17:55)*Math.sqrt(random());
    position.push(Math.cos(angle)*radius,random(),Math.sin(angle)*radius);
    parameters.push(random(),random());
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(position,3));
  geometry.setAttribute('seed',new T.Float32BufferAttribute(parameters,2));
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    blending:mode===1?T.AdditiveBlending:T.NormalBlending,
    uniforms:{uTime:{value:0},uMode:{value:mode},uViewport:{value:900},uRift:{value:0}}, 
    vertexShader:/* glsl */`
      uniform float uTime,uMode,uViewport;
      attribute vec2 seed;
      varying float alpha,tint;
      void main(){
        bool ember=uMode==1.;bool plume=uMode==2.;
        float age=fract(position.y+uTime*(ember?.065:plume?.21:.035));
        vec3 p=position;
        p.y=ember?.18+(1.-age)*18.:plume?.34+age*3.3:.28+age*3.8;
        p.x+=sin(seed.y*8.+uTime*.53)*(.45+seed.x*(plume?.75:2.8))+(plume?age:0.);
        p.z+=cos(seed.x*9.+uTime*.39)*(plume?.42:1.8);
        vec4 view=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*view;
        float size=ember?(.025+seed.x*.090):plume?(.7+age*1.8):(.95+seed.x*4.5);
        gl_PointSize=clamp(uViewport*size/max(1.,-view.z),1.,240.);
        float flicker=sin(uTime*7.+seed.y*40.);
        alpha=sin(age*3.14159)*(ember?(.43+.57*flicker*flicker):plume?.40:.26);
        tint=seed.x;
      }
    `,
    fragmentShader:/* glsl */`
      uniform float uMode,uTime,uRift;
      varying float alpha,tint;
      void main(){
        vec2 p=gl_PointCoord-.5;
        if(uMode==1.){
          float spark=1.-smoothstep(.13,.48,length(p*vec2(1.55,.70)));
          vec3 ember=mix(vec3(.60,.34,1.55),vec3(1.9,1.8,1.75),step(.46,tint));
          gl_FragColor=vec4(mix(ember,mix(vec3(.41,.055,.066),vec3(1.20,.31,.11),step(.46,tint)),uRift),alpha*spark);
        }else{
          float swirl=sin(p.x*16.+tint*18.+uTime)*cos(p.y*13.-uTime*.8)*.065;
          float cloud=pow(1.-smoothstep(.07,.50,length(p)+swirl),1.8);
          gl_FragColor=vec4(vec3(uMode==2.?.022:.085+tint*.034),cloud*alpha);
        }
      }
    `,
  });
  const points=new T.Points(geometry,material);
  points.frustumCulled=false;
  return points;
}

export class ScorchedArena {
  constructor(parent,pillars,city){
    this.group=new T.Group();
    this.group.name='Scorched Shinjuku';
    parent.add(this.group);
    const ground=new T.Mesh(new T.CircleGeometry(71,96),new T.ShaderMaterial({
      uniforms:{uImpact:{value:new T.Vector2()},uRift:{value:0}}, vertexShader:groundVertex,fragmentShader:groundFragment,
    }));
    ground.position.y=.003;
    ground.rotation.x=-Math.PI/2;
    this.group.add(ground);
    this.ground=ground;
    const char=new T.MeshStandardMaterial({color:0x19181d,roughness:1,flatShading:true});
    const random=randomStream(2397);
    this.stumps=[0,3,5].map((index,i)=>{
      const {cap}=pillars[index];
      const stump=new T.Mesh(cap.parent.children[0].geometry,char);
      stump.position.copy(cap.parent.position).setY(-.34);
      stump.scale.set(1,.25+i*.045,.92);
      stump.rotation.set(-.28+i*.19,i*.95,.37-i*.28);
      stump.castShadow=true;
      this.group.add(stump);
      return stump;
    });
    const wreck=new T.DodecahedronGeometry(1,0);
    for(const tower of city.children){
      if(!tower.isGroup)continue;
      const wall=new T.Mesh(wreck,char);
      wall.position.copy(tower.position).setY(-.3);
      wall.scale.set(2+random()*4,.45+random()*1.15,2+random()*2.8);
      wall.rotation.y=tower.rotation.y;
      this.group.add(wall);
    }
    this.smoke=atmosphere(146,0,random);
    this.embers=atmosphere(420,1,random);
    this.plume=atmosphere(26,2,random);
    this.group.add(this.smoke,this.embers,this.plume);
  }

  begin(point,fallen,rift = false){
    this.ground.material.uniforms.uImpact.value.set(point.x,point.z);
    this.ground.material.uniforms.uRift.value = Number(rift);
    this.embers.material.uniforms.uRift.value = Number(rift);
    this.embers.position.set(point.x*.38,0,point.z*.38);
    this.plume.position.copy(fallen);
    this.update(0,900);
  }

  update(time,height){
    for(const particles of [this.smoke,this.embers,this.plume]){
      particles.material.uniforms.uTime.value=time;
      particles.material.uniforms.uViewport.value=height;
    }
  }
}
