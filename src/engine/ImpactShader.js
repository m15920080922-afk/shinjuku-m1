import { Vector2 } from 'three';

export const ImpactShader = {
  uniforms: {
    tDiffuse: { value: null },
    uInvert: { value: 0 },
    uChromatic: { value: 0 },
    uVignette: { value: 0.42 },
    uRippleUv: { value: new Vector2() },
    uRippleStrength: { value: 0 },
    uRippleRadius: { value: 0 },
    uAspect: { value: 1 },
    uNeural: { value: 0 },
    uDodgeGlow: { value: 0 },
    uComicStrike: { value: 0 },
    uStrikeSeed: { value: 0 },
    uFinaleOrigin: { value: new Vector2(.5,.5) },
    uFinaleVignette: { value: 0 },
    uBlast: { value: 0 },
    uPrint: { value: 0 },
    uSpeedBlur: { value: 0 },
    uSpeedSamples: { value: 1 },
    uSpeedTime: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uInvert;
    uniform float uChromatic;
    uniform float uVignette;
    uniform vec2 uRippleUv;
    uniform float uRippleStrength;
    uniform float uRippleRadius;
    uniform float uAspect;
    uniform float uNeural;
    uniform float uDodgeGlow;
    uniform float uComicStrike,uStrikeSeed,uFinaleVignette,uBlast,uPrint;
    uniform float uSpeedBlur,uSpeedSamples,uSpeedTime;
    uniform vec2 uFinaleOrigin;
    varying vec2 vUv;
    float vessel(vec2 p,float signSide){
      float y=p.y;float t=p.x-(.072*sin(y*13.)+.031*sin(y*41.+signSide));
      float main=1.0-smoothstep(.003,.010,abs(t));
      float branch=sin(y*8.6+signSide)*.18+.037*sin(y*31.);
      float fork=(1.0-smoothstep(.001,.008,abs(t-branch)))*smoothstep(.040,.21,abs(y));
      return max(main,fork*.76);
    }
    void main() {
      vec2 radial = vUv - 0.5;
      vec2 aspect=vec2(uAspect,1.);
      vec2 finale=(vUv-uFinaleOrigin)*aspect;
      float distanceToFinale=length(finale);
      if(uComicStrike>0.){
        float angle=atan(finale.y,finale.x)+3.14159+uStrikeSeed*.12;
        float segment=angle*18.5;
        float hash=fract(sin(floor(segment)*61.3+uStrikeSeed*19.8)*43758.5453);
        float lineWidth=(.018+hash*.19)*smoothstep(.16,.94,distanceToFinale);
        float streak=step(abs(fract(segment)-.50),lineWidth)*step(.079+hash*.47,distanceToFinale);
        float cut=step(distanceToFinale,.031+uStrikeSeed*.004);
        float ink=max(cut,streak);
        vec3 paper=vec3(25.);
        if(uComicStrike>1.)paper=mix(vec3(.032,.005,.074),vec3(.24,.035,.39),ink);
        else paper*=1.-ink;
        gl_FragColor=vec4(paper,1.);
        return;
      }
      vec2 split = radial * length(radial) * uChromatic * 2.0;
      vec2 fromRipple = (vUv - uRippleUv) * vec2(uAspect, 1.0);
      float distanceToRing = length(fromRipple) - uRippleRadius;
      vec2 warp = fromRipple / max(0.0001, length(fromRipple)) / vec2(uAspect, 1.0)
        * sin(distanceToRing * 215.0) * exp(-abs(distanceToRing) * 73.0) * uRippleStrength;
      vec2 uv = vUv + warp;
      if(uBlast>0.){
        float r=.041+pow(uBlast,1.25)*1.31;
        float nearWave=distanceToFinale-r,farWave=distanceToFinale-r*1.19-.025;
        float refraction=exp(-abs(nearWave)*34.)*sin(nearWave*107.)*.063
          +exp(-abs(farWave)*37.)*sin(farWave*127.)*.052;
        uv+=finale/max(.0001,distanceToFinale)/aspect*refraction;
      }
      vec3 rgb = vec3(texture2D(tDiffuse, uv + split).r,
                      texture2D(tDiffuse, uv).g,
                      texture2D(tDiffuse, uv - split).b);
      if (uSpeedBlur > 0.002) {
        float dist = length(radial);
        float edgeMask = smoothstep(0.24, 0.72, dist) * uSpeedBlur;
        if (uSpeedSamples > 0.5 && edgeMask > 0.002) {
          vec2 stepDir = radial * (0.048 * edgeMask);
          vec3 acc = rgb * 0.44;
          acc += texture2D(tDiffuse, uv - stepDir * 0.35).rgb * 0.24;
          acc += texture2D(tDiffuse, uv - stepDir * 0.72).rgb * 0.16;
          acc += texture2D(tDiffuse, uv - stepDir * 1.12).rgb * 0.10;
          acc += texture2D(tDiffuse, uv - stepDir * 1.55).rgb * 0.06;
          rgb = mix(rgb, acc, clamp(edgeMask * 1.15, 0.0, 0.85));
        }
        float ang = atan(radial.y, radial.x) * 34.0;
        float id = floor(ang);
        float rnd = fract(sin(id * 91.7 + floor(uSpeedTime * 24.0) * 17.3) * 43758.5453);
        float line = step(0.84, rnd) * (1.0 - smoothstep(0.06, 0.28, abs(fract(ang) - 0.5)));
        rgb += vec3(0.62, 0.86, 1.0) * line * edgeMask * (uSpeedSamples > 0.5 ? 0.16 : 0.22);
      }
      float vignette = 1.0 - (uVignette+uFinaleVignette) * smoothstep(0.2, 0.71, length(radial));
      float value = 1.0 - step(0.18, dot(rgb, vec3(0.2126, 0.7152, 0.0722)));
      float luminance = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      // Lift the print-like shadow detail after bloom so facades cannot bleed into the highlights.
      rgb *= 1.0 + 2.45 * (1.0 - smoothstep(0.007, 0.19, luminance));
      if(uNeural>0.0){vec2 p=vec2(radial.x*uAspect,radial.y);float v=0.;
      for(int i=0;i<5;i++){float k=float(i)-2.;vec2 q=vec2(p.x-.28*k-p.y*k*.27,p.y);v=max(v,vessel(q,k));}
      rgb=mix(rgb,rgb*.17+vec3(.79,.018,.035)*v,uNeural*.91);}
      rgb=mix(rgb*vignette,vec3(value*6.0),uInvert);
      if(uPrint>0.){
        float inkTone=dot(rgb,vec3(.2126,.7152,.0722));
        vec2 pixels=gl_FragCoord.xy;
        vec2 dotCell=fract(mat2(.866,.5,-.5,.866)*pixels/5.8)-.5;
        float light=smoothstep(.024,.35,inkTone);
        float dotSize=mix(.43,.04,light);
        float dotEdge=smoothstep(dotSize-.064,dotSize+.064,length(dotCell));
        float paper=(.14+.86*pow(light,.59))*smoothstep(.013,.058,inkTone);
        rgb=mix(rgb,vec3(mix(.007,paper,dotEdge)),.28);
      }
      if (uDodgeGlow > 0.0) {
        float edge = .5 - max(abs(radial.x), abs(radial.y));
        float halo = 1. - smoothstep(.005, .085, edge);
        float rim = 1. - smoothstep(.0, .019, edge);
        rgb = mix(rgb, vec3(.38, .83, 1.05), uDodgeGlow * (.17 * halo + .09 * rim));
      }
      gl_FragColor = vec4(rgb,1.0);
    }
  `,
};
