'use strict';
const mapSources={
  roads:id=>'https://tiles.openfreemap.org/planet/latest/'+id+'.pbf',
  terrain:id=>'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+id+'.png'
};

// Use estimates the browser already has, or real downloads of this game's
// assets. Zero-transfer entries include offline, memory and disk cache hits.
function recentBandwidth(){
  const rates=[];
  for(const r of globalThis.performance?.getEntriesByType?.('resource')||[]){
    const ms=r.responseEnd-r.requestStart;
    if(r.requestStart>0&&r.transferSize>64000&&ms>=40&&r.name.startsWith(location.origin+'/terra/')){
      rates.push(r.transferSize*.008/ms);
    }
  }
  return rates.sort((a,b)=>a-b)[Math.floor(rates.length/2)]||0;
}

function mapConnection(net,online,rate=0){
  const speed=net?.downlink>0?net.downlink:rate;
  const type=net?.effectiveType;
  let reason='';
  if(!online)reason='Offline';
  else if(net?.saveData)reason='Data Saver is on';
  else if(type==='slow-2g'||type==='2g'||speed>0&&speed<.75)reason='Slow connection';
  const quality=reason?0:type==='3g'||speed<4||net?.rtt>500?1:2;
  return {quality,reason,speed:online?speed:0};
}

class MapStream {
  constructor(onStatus){
    this.onStatus=onStatus;
    this.net=navigator.connection;
    this.speed=recentBandwidth();
    this.rate=0;
    this.measuredAt=Date.now();
    this.slow=0;
    this.cache=new Map();
    this.running=new Map();
    this.queue=[];
    this.tiles=[];
    this.blocked={};
    this.key='';
    this.status='';
    this.wake=()=>{
      this.stop();
      // A sample collected on the old connection is no longer useful.
      this.speed=0;
      this.slow=this.rate=0;
      this.blocked={};
      this.view?.schedule();
      this.onStatus();
    };
    window.addEventListener('online',this.wake);
    window.addEventListener('offline',this.wake);
    this.net?.addEventListener?.('change',this.wake);
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden)this.stop();
      else this.view?.schedule();
    });
  }
  link(){
    const recent=Date.now()-this.measuredAt<60000;
    const link=mapConnection(this.net,navigator.onLine!==false,recent?(this.rate||this.speed):0);
    if(this.slow>=2&&link.quality>1)link.quality=1;
    return link;
  }
  stop(keepView=false){
    this.key='';
    if(!keepView)this.tiles=[];
    this.queue=[];
    clearTimeout(this.delay);
    clearTimeout(this.retry);
    for(const task of this.running.values())task.controller.abort();
    this.running.clear();
  }
  setStatus(value){
    const visible=this.tiles.some(t=>t.terrain)+'/'+this.tiles.some(t=>t.roads);
    if(this.status!==value||this.visible!==visible){
      this.status=value;
      this.visible=visible;
      this.onStatus();
    }
  }
  update(view){
    this.view=view;
    const {quality,reason}=this.link(),{mapMode,terrain,roads}=view.layers;
    const idle=mapMode!=='dynamic'?'Built-in map':reason?reason+' · built-in map':
      !terrain&&!roads?'Turn on roads or terrain':view.s<24?'Zoom in for more detail':'';
    if(idle||document.hidden){
      if(this.key||this.tiles.length)this.stop();
      this.setStatus(idle);
      return;
    }
    if(view.moving){
      if(this.key)this.stop(true);
      this.setStatus('Zooming or moving');
      return;
    }
    const key=[view.lon,view.lat,view.s,view.w,view.h,roads,terrain].join('|');
    if(this.key===key)return;
    this.stop();
    this.key=key;
    this.quality=quality;
    this.tiles=visibleTiles(view,quality);
    if(!this.tiles.length){this.setStatus('Zoom in for more detail');return}
    const now=Date.now();
    let blockedUntil=Infinity;
    for(const tile of this.tiles){
      for(const layer of ['terrain','roads']){
        if(!view.layers[layer])continue;
        const id=layer+':'+tile.id;
        if(this.cache.has(id)){
          tile[layer]=this.cache.get(id);
          this.cache.delete(id);
          this.cache.set(id,tile[layer]);
        }else if(this.blocked[layer]>now){
          blockedUntil=Math.min(blockedUntil,this.blocked[layer]);
        }else this.queue.push({id,tile,layer});
      }
    }
    if(Number.isFinite(blockedUntil))this.retryLater(blockedUntil);
    this.report();
    // Let a series of pinch, wheel and button events settle before requesting.
    if(this.queue.length)this.delay=setTimeout(()=>this.pump(),quality===2?130:310);
  }
  retryLater(when){
    clearTimeout(this.retry);
    this.retry=setTimeout(()=>{this.key='';this.view.schedule()},Math.max(100,when-Date.now()+50));
  }
  report(){
    const ready=this.tiles.some(t=>t.terrain||t.roads);
    const failed=this.tiles.some(t=>['roads','terrain'].some(k=>this.view.layers[k]&&!t[k]&&this.blocked[k]>Date.now()));
    const note=this.quality===2?'High detail':'Balanced detail';
    this.setStatus(this.queue.length||this.running.size?'Loading details…':
      failed?(ready?'Partial detail · retrying':'Built-in map · retrying'):note);
  }
  pump(){
    while(this.running.size<(this.quality===2?4:2)&&this.queue.length){
      const task=this.queue.shift();
      task.controller=new AbortController();
      this.running.set(task.id,task);
      this.load(task);
    }
  }
  async load(task){
    const {tile,layer,id,controller}=task,signal=controller.signal;
    const timeout=setTimeout(()=>controller.abort(),8500);
    const start=performance.now();
    try{
      const response=await fetch(mapSources[layer](tile.id),{
        signal,credentials:'omit',referrerPolicy:'no-referrer'
      });
      if(!response.ok)throw Error('Tile unavailable');
      const buffer=await response.arrayBuffer();
      if(signal.aborted||buffer.byteLength>8*1024*1024)throw Error('Invalid tile');
      const elapsed=performance.now()-start;
      // PNG length is the actual image payload. A compressed vector response
      // may have a different byte count on the wire, so only time its latency.
      if(layer==='terrain'&&buffer.byteLength>=24576&&elapsed>=80){
        const rate=buffer.byteLength*.008/elapsed;
        if(Date.now()-this.measuredAt>=60000)this.rate=0;
        this.rate=this.rate ? .7*this.rate+.3*rate : rate;
        this.measuredAt=Date.now();
      }
      if(elapsed>2200)this.slow++;
      else if(elapsed>60)this.slow=Math.max(0,this.slow-1);
      const data=layer==='roads'?vectorPaths(buffer,tile):await reliefImage(buffer,tile);
      if(signal.aborted)throw Error('View changed');
      tile[layer]=data;
      this.cache.set(id,data);
      if(this.cache.size>64)this.cache.delete(this.cache.keys().next().value);
    }catch{
      if(this.running.get(id)!==task)return;
      // A failed provider must never block play or take down the other one.
      this.blocked[layer]=Date.now()+60000;
      this.queue=this.queue.filter(q=>q.layer!==layer);
      this.retryLater(this.blocked[layer]);
    }finally{
      clearTimeout(timeout);
      if(this.running.get(id)===task){
        this.running.delete(id);
        this.pump();
        this.report();
        this.view.schedule();
      }
    }
  }
  terrain(c,s){
    const overlap=.45/s;
    const alpha=c.globalAlpha;
    c.globalAlpha=.90;
    for(const t of this.tiles){
      if(t.terrain&&!t.roads)c.drawImage(t.terrain,t.west-overlap,-t.north-overlap,
        t.span+2*overlap,t.north-t.south+2*overlap);
    }
    c.globalAlpha=alpha;
  }
  // Once both sources arrive, use the matching shorelines instead of the
  // offline atlas's simplified lake shapes. Clip vector buffers at tile edges.
  combined(c,s){
    const overlap=.4/s;
    for(const t of this.tiles){
      if(!t.terrain||!t.roads)continue;
      const h=t.north-t.south;
      c.drawImage(t.terrain,t.west-overlap,-t.north-overlap,t.span+2*overlap,h+2*overlap);
      if(t.roads.water){
        c.save();
        c.beginPath();c.rect(t.west-overlap,-t.north-overlap,t.span+2*overlap,h+2*overlap);
        c.clip();c.fillStyle='#12476a';c.fill(t.roads.water);c.restore();
      }
    }
  }
  roads(c,s,fallback){
    const visible=this.tiles.filter(t=>t.roads);
    if(!visible.length){fallback();return}
    // Remove the generalized roads just where replacement lines are ready.
    const rect=t=>c.rect(t.west,-t.north,t.span,t.north-t.south);
    c.save();c.beginPath();c.rect(-180,-90,360,180);
    for(const t of visible)rect(t);
    c.clip('evenodd');fallback();c.restore();
    c.lineJoin='round';c.lineCap='round';
    for(const t of visible){
      c.save();c.beginPath();rect(t);c.clip();
      for(let i=3;i>=0;i--){
        const path=t.roads.lines[i];
        if(!path)continue;
        const width=[1.9,1.36,.86,.56][i]*clamp(s*t.span/300,.72,1.28);
        c.strokeStyle='#231909aa';c.lineWidth=(width+.85)/s;c.stroke(path);
        c.strokeStyle=['#ffbf50','#ffe299','#fff2c9','#fff8e6c4'][i];c.lineWidth=width/s;c.stroke(path);
      }
      c.restore();
    }
  }
}
