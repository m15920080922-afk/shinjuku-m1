import { AudioGraph, softClip } from './AudioGraph.js';

export class TechniqueAudio extends AudioGraph {
  layers(source, end, route, nodes, when, offset=0){
    const send=this.connectVoice(nodes.at(-1),route);
    source.onended=()=>[source,...nodes,send].forEach(node=>node?.disconnect());
    source.start(when,offset);
    source.stop(when+end);
  }

  synth(when,length,frequencies,envelope,{type='sine',modulation,drive,cancellable=false,...route}={}){
    const c=this.context;
    const carrier=c.createOscillator();
    carrier.type=type;
    const gain=c.createGain();
    this.shape(carrier.frequency,when,frequencies);
    this.shape(gain.gain,when,envelope);
    let mod, index;
    if(modulation){
      mod=c.createOscillator();
      index=c.createGain();
      this.shape(mod.frequency,when,modulation.ratio?frequencies.map(([at,hz])=>[at,hz*modulation.ratio]):[[0,modulation.hz]]);
      this.shape(index.gain,when,[[0,modulation.depth],[length,.0001]]);
      mod.connect(index).connect(carrier.frequency);
      mod.start(when);
      mod.stop(when+length);
    }
    const nodes=[gain];
    if(drive){
      const shaper=softClip(c,drive);
      carrier.connect(shaper).connect(gain);
      nodes.unshift(shaper);
    }else carrier.connect(gain);
    this.layers(carrier,length,route,nodes,when);
    if(mod)mod.onended=()=>{mod.disconnect();index.disconnect();};
    if(!cancellable)return;
    return () => {
      const stop = Math.min(when + length, c.currentTime + .012);
      if (stop <= c.currentTime) return;
      this.smooth(gain.gain, .0001, .01, c.currentTime);
      carrier.stop(stop);
      mod?.stop(stop);
    };
  }

  noiseLayer(when,length,frequencies,envelope,{pink=false,type='bandpass',q=.85,drive,...route}={}){
    const c=this.context;
    const source=c.createBufferSource();
    source.buffer=pink?this.pinkNoiseBuffer:this.whiteNoiseBuffer;
    const filter=this.filter(type,frequencies[0][1],q);
    this.shape(filter.frequency,when,frequencies);
    const gain=c.createGain();
    this.shape(gain.gain,when,envelope);
    source.connect(filter);
    const chain=[filter];
    if(drive)chain.push(filter.connect(softClip(c,drive)));
    chain.at(-1).connect(gain);
    this.layers(source,length,route,[...chain,gain],when,Math.random()*Math.max(0,1.97-length));
  }

  tone(start,end,length,volume,type='sine',delay=0,options={}){
    this.synth(this.context.currentTime+delay,length,[[0,start],[length,end]],
      [[0,.0001],[Math.min(.019,length*.35),volume],[length,.0001]],{type,...options});
  }

  noise(start,end,length,volume,q=.85){
    this.noiseLayer(this.context.currentTime,length,[[0,start],[length,end]],
      [[0,.0001],[Math.min(.025,length*.32),volume],[length,.0001]],{q});
  }

  playBluePressure(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.14,[[0,340],[.14,145]],[[0,.0001],[.026,.10],[.14,.0001]],{pink:true,q:1.25});
  }

  playRctHeal(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.36,[[0,880],[.36,380]],[[0,.0001],[.04,.085],[.36,.0001]],{pink:true,type:'lowpass',q:.7,wet:.24});
    this.synth(t,.44,[[0,528],[.44,792]],[[0,.0001],[.05,.11],[.44,.0001]],{wet:.36});
    this.synth(t+.04,.42,[[0,792],[.42,1056]],[[0,.0001],[.06,.065],[.42,.0001]],{type:'triangle',wet:.40});
  }

  stopRctLoop(){
    if(!this.rctLoop)return;
    const {source,filter,gain,send}=this.rctLoop;
    this.rctLoop=null;
    source.stop();
    for(const node of [source,filter,gain,send])node?.disconnect();
  }

  playBlueDash(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.112,[[0,320],[.11,2400]],[[0,.001],[.11,.55],[.112,.0001]],{pink:true,q:4.5});
    this.synth(t+.105,.085,[[0,165],[.085,46]],[[0,.0001],[.007,.65],[.085,.0001]]);
    this.synth(t+.105,.045,[[0,1650]],[[0,.0001],[.002,.16],[.045,.0001]],{modulation:{hz:2380,depth:1220},wet:.34});
    this.noiseLayer(t+.174,.086,[[0,830],[.086,240]],[[0,.0001],[.012,.12],[.086,.0001]],{pink:true,wet:.32});
  }

  startFloatingBlueLoop(id, synthDeployment = true){
    this.stopFloatingBlueLoop(id);
    if(this.context?.state!=='running')return;
    const c=this.context, t=c.currentTime;
    if (synthDeployment) {
      this.synth(t,.28,[[0,42],[.10,118],[.28,56]],[[0,.0001],[.041,.72],[.28,.0001]]);
      this.noiseLayer(t,.28,[[0,260],[.28,2460]],[[0,.0001],[.09,.42],[.28,.0001]],{pink:true,wet:.20});
    }
    const gain=c.createGain(), crystal=c.createGain();
    const send=this.connectVoice(gain);
    crystal.gain.value=.04;
    crystal.connect(gain);
    const crystalSend=this.connectVoice(crystal,{wet:.65,wetOnly:true});
    this.shape(gain.gain,t,[[0,.0001],[.16,.78]]);
    const sources=[54,57.8,880,1318].map((hz,i)=>{
      const osc=c.createOscillator(), level=c.createGain();
      osc.frequency.value=hz;
      level.gain.value=i<2?.105:.5;
      osc.connect(level).connect(i<2?gain:crystal);
      osc.start(t);
      return {source:osc,nodes:[level]};
    });
    const wind=c.createBufferSource(), filter=this.filter('bandpass',420,3.2), windGain=c.createGain();
    const lfo=c.createOscillator(), depth=c.createGain();
    wind.buffer=this.pinkNoiseBuffer;
    wind.loop=true;
    windGain.gain.value=.44;
    depth.gain.value=160;
    lfo.frequency.value=3.2;
    lfo.connect(depth).connect(filter.frequency);
    wind.connect(filter).connect(windGain).connect(gain);
    wind.start(t);
    lfo.start(t);
    sources.push({source:wind,nodes:[filter,windGain]},{source:lfo,nodes:[depth]});
    this.blueLoops.set(id,{gain,crystal,send,crystalSend,sources});
  }

  stopFloatingBlueLoop(id){
    const loop=this.blueLoops.get(id);
    if(!loop)return;
    this.blueLoops.delete(id);
    const when=this.context.currentTime;
    this.smooth(loop.gain.gain,.0001,.065,when);
    this.smooth(loop.crystalSend.gain,.0001,.065,when);
    let pending=loop.sources.length;
    for(const {source,nodes} of loop.sources){
      source.onended=()=>{
        [source,...nodes].forEach(node=>node.disconnect());
        if(--pending===0)[loop.gain,loop.crystal,loop.send,loop.crystalSend].forEach(node=>node?.disconnect());
      };
      source.stop(when+.067);
    }
  }

  playRangedPurpleCharge(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    const stop = [[185,680],[1020,680]].map(([from,to]) =>
      this.synth(t,.48,[[0,from],[.45,to]],
        [[0,.0001],[.14,.07],[.43,.22],[.48,.0001]],{modulation:{ratio:1.41,depth:270},drive:1.2,cancellable:true}));
    return () => stop.forEach(cancel => cancel());
  }

  playRangedPurpleLaunch(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.synth(t,.20,[[0,152],[.20,43]],[[0,.0001],[.008,.54],[.20,.0001]],{drive:1.6});
    this.noiseLayer(t,.26,[[0,2800],[.26,370]],[[0,.0001],[.009,.42],[.26,.0001]],{q:2.1,pink:true,wet:.22});
  }

  playRedFire(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.014,[[0,4600],[.014,7250]],[[0,.0001],[.002,.82],[.014,.0001]],{type:'highpass'});
    this.synth(t,.14,[[0,230],[.14,62]],[[0,.0001],[.008,.72],[.14,.0001]],{type:'triangle',drive:1.9});
    this.noiseLayer(t,.22,[[0,2200],[.22,320]],[[0,.0001],[.012,.51],[.22,.0001]],{wet:.18});
  }

  playRedImpact(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    for(const [factor,peak] of [[1,.78],[2,.26]])this.synth(t,.38,[[0,120*factor],[.38,34*factor]],
      [[0,.0001],[.012,peak],[.38,.0001]],factor===1?{}:{type:'triangle',drive:1.48});
    this.noiseLayer(t,.38,[[0,1800],[.38,240]],[[0,.0001],[.019,.64],[.38,.0001]],{type:'lowpass',drive:2.4,wet:.24});
    for(let i=0;i<4;i++){
      const hz=2000+Math.random()*1680;
      this.noiseLayer(t+.055+i*.024,.029,[[0,hz],[.029,hz*.84]],[[0,.0001],[.004,.19],[.029,.0001]],{type:'highpass',wet:.31});
    }
  }

  playHollowPurple(){
    for(const id of this.blueLoops.keys())this.stopFloatingBlueLoop(id);
    if(this.context?.state!=='running')return;
    this.triggerDuck(-15,.14,.6);
    const t=this.context.currentTime;
    for(const [from,to,type] of [[1800,620,'sawtooth'],[460,1550,'sine']]){
      this.synth(t,.055,[[0,from],[.055,to]],[[0,.0001],[.008,.22],[.050,.23],[.055,.0001]],{type,drive:1.7,bypass:true});
    }
    this.synth(t+.055,.065,[[0,4150]],[[0,.0001],[.005,.06],[.059,.060],[.065,.0001]],{bypass:true});
    for(const [factor,peak] of [[1,.96],[2,.31]])this.synth(t+.120,.95,[[0,96*factor],[.95,26*factor]],
      [[0,.0001],[.015,peak],[.95,.0001]],{bypass:true,type:factor===1?'sine':'triangle',drive:1.38});
    this.noiseLayer(t+.120,.85,[[0,3200],[.85,180]],[[0,.0001],[.022,.98],[.85,.0001]],{q:1.25,drive:3.8,bypass:true,wet:.24});
    for(const [i,hz] of [293.66,440,622.25].entries())this.synth(t+.38+i*.036,1.43-i*.036,[[0,hz]],
      [[0,.0001],[.075,.157],[1.43-i*.036,.0001]],{modulation:{hz:hz*2.83,depth:hz*.75},wet:1,wetOnly:true});
  }

  playDismantleChargeSynth(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.41,[[0,680],[.41,4400]],[[0,.0001],[.36,.32],[.41,.0001]],{q:2.8,wet:.16});
    this.synth(t,.41,[[0,62],[.41,94]],[[0,.0001],[.35,.16],[.41,.0001]],{drive:1.5});
  }

  playDismantleSynth(rate=1){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.024,[[0,4800*rate],[.024,1800*rate]],[[0,.0001],[.002,.65],[.024,.0001]],{type:'highpass',drive:2.0});
    this.noiseLayer(t,.18,[[0,7600*rate],[.18,920*rate]],[[0,.0001],[.006,.56],[.18,.0001]],{q:2.1,wet:.18});
    this.synth(t,.065,[[0,175],[.065,48]],[[0,.0001],[.004,.38],[.065,.0001]],{drive:1.8});
  }

  playSpaceChargeSynth(windup=1.15){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime, cut=Math.max(.3,windup-.06);
    this.synth(t,cut,[[0,38],[cut,56]],[[0,.0001],[cut*.85,.34],[cut,.0001]],{type:'sawtooth',drive:1.8});
    this.noiseLayer(t,cut,[[0,420],[cut,5200]],[[0,.0001],[cut*.92,.40],[cut,.0001]],{q:2.4,pink:true,wet:.26});
  }

  playSpaceSlashSynth(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.035,[[0,6200],[.035,1400]],[[0,.0001],[.003,.82],[.035,.0001]],{type:'highpass',drive:2.4,bypass:true});
    this.synth(t+.01,.65,[[0,136],[.14,42],[.65,27]],[[0,.0001],[.008,.86],[.65,.0001]],{drive:2.2,bypass:true});
    this.noiseLayer(t,.34,[[0,8400],[.34,420]],[[0,.0001],[.01,.68],[.34,.0001]],{q:1.5,drive:2.0,wet:.30,bypass:true});
  }

  playPiercingBloodChargeSynth(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.41,[[0,1500],[.41,7600]],[[0,.0001],[.36,.38],[.41,.0001]],{q:2.9});
    this.synth(t,.41,[[0,78],[.41,175]],[[0,.0001],[.35,.22],[.41,.0001]],{type:'triangle',drive:1.7});
  }

  playPiercingBloodFireSynth(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.noiseLayer(t,.02,[[0,5200],[.02,1200]],[[0,.0001],[.002,.74],[.02,.0001]],{type:'highpass',drive:2.4});
    this.noiseLayer(t,.28,[[0,5400],[.28,1600]],[[0,.0001],[.008,.62],[.28,.0001]],{q:1.9,wet:.16});
    this.synth(t,.08,[[0,240],[.08,54]],[[0,.0001],[.005,.46],[.08,.0001]],{drive:2.0});
  }

  playInfinityBlockSynth(){
    if(this.context?.state!=='running')return;
    const t=this.context.currentTime;
    this.synth(t,.12,[[0,128],[.12,40]],[[0,.0001],[.004,.64],[.12,.0001]],{drive:1.6});
    this.noiseLayer(t,.15,[[0,2400],[.15,240]],[[0,.0001],[.006,.48],[.15,.0001]],{pink:true,q:1.6,wet:.22});
  }
}
