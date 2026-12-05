const SILENCE=.0001;

export function softClip(context, drive) {
  const shaper=context.createWaveShaper();
  shaper.curve=Float32Array.from({length:1025},(_,i)=>Math.tanh((i/512-1)*drive)/Math.tanh(drive));
  shaper.oversample='2x';
  return shaper;
}

export class AudioGraph {
  initialize(context) {
    this.context=context;
    const sr=context.sampleRate;
    this.whiteNoiseBuffer=context.createBuffer(2,sr*2,sr);
    this.pinkNoiseBuffer=context.createBuffer(2,sr*2,sr);
    const impulse=context.createBuffer(2,Math.round(sr*1.45),sr);
    for(let channel=0;channel<2;channel++){
      const white=this.whiteNoiseBuffer.getChannelData(channel);
      const pink=this.pinkNoiseBuffer.getChannelData(channel);
      const ir=impulse.getChannelData(channel);
      let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0, low=0;
      const alpha=1-Math.exp(-2*Math.PI*2600/sr);
      for(let i=0;i<white.length;i++){
        const w=white[i]=Math.random()*2-1;
        b0=.99886*b0+w*.0555179; b1=.99332*b1+w*.0750759;
        b2=.969*b2+w*.153852; b3=.8665*b3+w*.3104856;
        b4=.55*b4+w*.5329522; b5=-.7616*b5-w*.016898;
        pink[i]=(b0+b1+b2+b3+b4+b5+b6+w*.5362)*.11;
        b6=w*.115926;
        if(i<ir.length){
          low+=alpha*(w-low);
          ir[i]=low*Math.exp(-6.7*i/ir.length);
        }
      }
    }
    this.masterGain=context.createGain();
    this.masterGain.gain.value=.61;
    this.sfxBus=context.createGain();
    this.duckGain=context.createGain();
    this.softClipShaper=softClip(context,1.18);
    this.compressor=context.createDynamicsCompressor();
    for(const [key,value] of Object.entries({threshold:-10,knee:12,ratio:6,attack:.003,release:.18})) this.compressor[key].value=value;
    this.sfxBus.connect(this.duckGain).connect(this.softClipShaper).connect(this.compressor).connect(this.masterGain).connect(context.destination);
    this.reverbSend=context.createGain();
    const verb=context.createConvolver();
    verb.buffer=impulse;
    const wet=context.createGain();
    wet.gain.value=.35;
    this.reverbSend.connect(this.filter('highpass',140)).connect(this.filter('lowpass',2600)).connect(verb).connect(wet).connect(this.sfxBus);
    this.musicFilter=this.filter('lowpass',20000);
    this.musicGain=context.createGain();
    this.musicGain.gain.value=.26;
    this.bgmDuckGain=context.createGain();
    this.musicFilter.connect(this.musicGain).connect(this.bgmDuckGain).connect(this.sfxBus);
  }

  filter(type, frequency, q=.707) {
    const filter=this.context.createBiquadFilter();
    filter.type=type;
    filter.frequency.value=frequency;
    filter.Q.value=q;
    return filter;
  }

  shape(param,when,points){
    param.setValueAtTime(Math.max(SILENCE,points[0][1]),when+points[0][0]);
    for(const [offset,value] of points.slice(1))param.exponentialRampToValueAtTime(Math.max(SILENCE,value),when+offset);
  }

  smooth(param,value,seconds=.035,when=this.context.currentTime){
    if(param.cancelAndHoldAtTime){
      const current=param.value;
      param.cancelAndHoldAtTime(when);
      if(current<=SILENCE)param.setValueAtTime(SILENCE,when);
    }
    else {
      const current=param.value;
      param.cancelScheduledValues(when);
      param.setValueAtTime(Math.max(SILENCE,current),when);
    }
    param.exponentialRampToValueAtTime(Math.max(SILENCE,value),when+seconds);
  }

  triggerDuck(depthDb=-14,holdSec=.12,releaseSec=.45){
    if(!this.context || this.context.state!=='running')return;
    const now=this.context.currentTime;
    const gain=this.duckGain.gain;
    const depth=10**(depthDb/20);
    this.smooth(gain,depth,.008,now);
    gain.setValueAtTime(depth,now+Math.max(.008,holdSec));
    gain.exponentialRampToValueAtTime(1,now+Math.max(.008,holdSec)+releaseSec);
  }

  connectVoice(node,{wet=0,bypass=false,wetOnly=false}={}){
    if(!wetOnly)node.connect(bypass?this.softClipShaper:this.sfxBus);
    if(wet){
      const send=this.context.createGain();
      send.gain.value=wet;
      node.connect(send).connect(this.reverbSend);
      return send;
    }
  }
}
