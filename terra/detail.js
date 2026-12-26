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
    this.parts=[];
    this.images=new Map();
    this.failed=new Map();
    this.running=new Map();
    this.queue=[];
    this.tiles=[];
    this.blocked={};
    this.key='';
    this.status='';
    this.wake=()=>{
      this.key='';
      // A sample collected on the old connection is no longer useful.
      this.speed=0;
      this.slow=this.rate=0;
      if(!this.link().quality)this.stop();
      this.blocked={};this.failed.clear();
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
  stop(){
    this.key='';
    this.tiles=[];this.parts=[];this.queue=[];
    clearTimeout(this.delay);clearTimeout(this.retry);
    for(const task of this.running.values())task.controller.abort();
    this.running.clear();
    clearTimeout(this.workerTimer);
    this.worker?.terminate();this.worker=null;this.drawing=false;
  }
  setStatus(value){
    const visible=this.parts.some(t=>t.terrain)+'/'+this.parts.some(t=>t.roads);
    if(this.status!==value||this.visible!==visible){
      this.status=value;
      this.visible=visible;
      this.onStatus();
    }
  }
  update(view){
    this.view=view;
    const {quality,reason}=this.link(),{mapMode,terrain,roads,buildings}=view.layers;
    const idle=mapMode!=='dynamic'?'Built-in map':reason?reason+' · built-in map':
      !terrain&&!roads?'Turn on roads or terrain':view.s<24?'Zoom in for more detail':'';
    if(idle||document.hidden){
      if(this.key||this.tiles.length)this.stop();
      if(mapMode!=='dynamic'&&this.cache.size){
        this.cache.clear();
        for(const {image} of this.images.values())image?.close();
        this.images.clear();
      }
      this.setStatus(idle);
      return;
    }
    // Follow the covered cells, not the camera's exact position. A small drag
    // should never restart a download. The same applies to a moving pinch.
    const tiles=visibleTiles(view,quality,this.quality===quality?this.tiles[0]?.z:undefined);
    const key=[quality,roads,terrain,buildings&&view.s>=16000,...tiles.map(t=>t.id).sort()].join('|');
    if(this.key===key)return;
    this.key=key;this.quality=quality;this.tiles=tiles;
    this.queue=[];
    clearTimeout(this.delay);clearTimeout(this.retry);
    const now=Date.now();
    for(const [id,until] of this.failed)if(until<=now)this.failed.delete(id);
    let retry=Infinity;
    for(const t of tiles){
      for(const layer of ['roads','terrain']){
        if(!view.layers[layer])continue;
        const id=layer+':'+t.id,entry=this.cache.get(id);
        const until=Math.max(this.blocked[layer]||0,this.failed.get(id)||0);
        if(entry)t[layer]=entry.data;
        else if(until>now)retry=Math.min(retry,until);
        else if(!this.running.has(id))this.queue.push({id,tile:t,layer});
      }
    }
    // Reuse in-flight ancestors while descending. Discard unrelated work on
    // a pan, a layer change or a jump to another part of the world.
    for(const [id,{tile,layer,controller}] of this.running){
      const useful=tiles.some(t=>t.id===tile.id||(t.z>tile.z&&t.z-tile.z<=2&&
        t.x>>(t.z-tile.z)===tile.x&&t.y>>(t.z-tile.z)===tile.y));
      if(!useful||!view.layers[layer]){
        controller.abort();this.running.delete(id);
      }
    }
    this.cover();
    if(!tiles.length){this.setStatus('Zoom in for more detail');return}
    if(retry<Infinity)this.retryLater(retry);
    this.report();
    // A brief coalescing window bounds requests during a fast fly-to.
    if(this.queue.length)this.delay=setTimeout(()=>this.pump(),quality===2?55:140);
  }
  parent(t,layer){
    for(let z=t.z-1;z>=5;z--){
      const entry=this.cache.get(layer+':'+z+'/'+(t.x>>(t.z-z))+'/'+(t.y>>(t.z-z)));
      if(entry)return entry;
    }
  }
  // Partition the viewport into disjoint rectangles. In each rectangle
  // roads and terrain independently use their nearest ready level. On zoom
  // out, keep finer children until their parent finishes, even over a seam.
  cover(){
    const {roads,terrain}=this.view.layers,z=this.tiles[0]?.z;
    this.parts=[];
    if(!z)return;
    const split=new Set(),used=new Set();
    for(const {tile:t} of this.cache.values()){
      if(t.z<=z||t.z>z+2)continue;
      for(let k=1;k<=t.z-z;k++)split.add((t.z-k)+'/'+(t.x>>k)+'/'+(t.y>>k));
    }
    const visit=(area,r,h)=>{
      r=r||(roads&&this.cache.get('roads:'+area.id));
      h=h||(terrain&&this.cache.get('terrain:'+area.id));
      if(((roads&&!r)||(terrain&&!h))&&split.has(area.id)){
        for(let y=0;y<2;y++)for(let x=0;x<2;x++)visit(tileSpec(area.z+1,area.x*2+x,area.y*2+y),r,h);
        return;
      }
      if(roads&&!r)r=this.parent(area,'roads');
      if(terrain&&!h)h=this.parent(area,'terrain');
      if(!r&&!h)return;
      if(r)used.add(r.id);
      if(h)used.add(h.id);
      this.parts.push({area,roads:r,terrain:h});
    };
    for(const tile of this.tiles)visit(tile);
    for(const id of used){
      const entry=this.cache.get(id);
      this.cache.delete(id);this.cache.set(id,entry);
    }
    while(this.cache.size>80)this.cache.delete(this.cache.keys().next().value);
    this.build();
  }
  build(){
    // At most one raster in flight. Keep the encoded geometry in the road
    // cache, so enabling this switch never fetches another vector tile.
    if(this.drawing||!this.view.layers.buildings||!this.view.layers.roads||this.view.s<16000)return;
    if(typeof Worker==='undefined'||typeof OffscreenCanvas==='undefined'||this.noWorker)return;
    const t=this.tiles.find(t=>t.roads?.blocks&&!this.images.has(t.id));
    if(!t)return;
    const size=this.tiles.length<=6?1024:this.tiles.length<=10?768:512;
    const fail=()=>{
      clearTimeout(this.workerTimer);
      this.noWorker=true;this.drawing=false;
      this.worker?.terminate();this.worker=null;
      this.report();this.onStatus();
    };
    try{
      this.worker??=new Worker('tiles.js');
      this.drawing=true;
      this.worker.onerror=this.worker.onmessageerror=fail;
      this.workerTimer=setTimeout(fail,5000);
      this.worker.onmessage=({data})=>{
        clearTimeout(this.workerTimer);
        this.drawing=false;
        this.images.set(t.id,{...data,at:performance.now()});
        // Only evict off-screen images. Never cycle through a wide viewport.
        let pixels=0;
        for(const {image} of this.images.values())pixels+=image?image.width**2:0;
        for(const [id,{image}] of this.images){
          if(pixels<=6*1024*1024&&this.images.size<=18)break;
          if(this.tiles.some(item=>item.id===id))continue;
          if(image){pixels-=image.width**2;image.close()}
          this.images.delete(id);
        }
        this.view.schedule();this.build();this.report();
      };
      this.worker.postMessage({buffer:t.roads.blocks,latitude:(t.north+t.south)/2,size});
    }catch{fail()}
  }
  retryLater(when){
    clearTimeout(this.retry);
    this.retry=setTimeout(()=>{this.key='';this.view.schedule()},Math.max(100,when-Date.now()+50));
  }
  report(){
    const ready=this.parts.length>0;
    const failed=this.tiles.some(t=>['roads','terrain'].some(k=>this.view.layers[k]&&!t[k]&&
      (this.blocked[k]>Date.now()||this.failed.has(k+':'+t.id))));
    const note=this.quality===2?'High detail':'Balanced detail';
    this.setStatus(this.queue.length||this.running.size?(ready?'Refining map…':'Loading details…'):
      failed?(ready?'Partial detail · retrying':'Built-in map · retrying'):
      this.drawing&&this.view.layers.buildings&&this.view.layers.roads&&this.view.s>=16000?'Drawing buildings…':note);
  }
  pump(){
    while(this.running.size<(this.quality===2?4:2)&&this.queue.length){
      // After one failure, let a pending request confirm recovery before
      // opening more connections to that provider.
      const slot=this.queue.findIndex(({layer})=>
        ![...this.failed.keys()].some(k=>k.startsWith(layer+':'))||
        ![...this.running.values()].some(t=>t.layer===layer));
      if(slot<0)return;
      const [task]=this.queue.splice(slot,1);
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
      const target=this.tiles.find(t=>t.id===tile.id);
      if(target)target[layer]=data;
      this.cache.set(id,{id,tile:tileSpec(tile.z,tile.x,tile.y),data,at:performance.now()});
      this.cover();
    }catch{
      if(this.running.get(id)!==task)return;
      // An isolated missing tile should not disable the whole layer. Back
      // off the provider if multiple visible requests fail together.
      const outage=[...this.failed.keys()].some(key=>key.startsWith(layer+':'));
      const until=Date.now()+(outage?60000:6000);
      this.failed.set(id,until);
      if(outage){
        this.blocked[layer]=until;
        this.queue=this.queue.filter(q=>q.layer!==layer);
      }
      this.retryLater(until);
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
  // Clip the source, not its coordinates. A parent may cover only a single
  // missing child and must not overpaint its already detailed neighbours.
  clip(c,area){
    c.beginPath();c.rect(area.west,-area.north,area.span,area.north-area.south);c.clip();
  }
  fade(entry){
    if(reduced())return 1;
    const fraction=clamp((performance.now()-entry.at)/160,0,1);
    if(fraction<1)this.view.schedule();
    return fraction;
  }
  terrain(c,s){
    for(const {area,terrain,roads} of this.parts){
      if(!terrain||roads)continue;
      c.save();this.clip(c,area);c.globalAlpha=.90;
      this.shade(c,s,terrain);
      c.restore();
    }
  }
  shade(c,s,entry){
    const t=entry.tile,d=.45/s;
    c.drawImage(entry.data,t.west-d,-t.north-d,t.span+d*2,t.north-t.south+d*2);
  }
  combined(c,s){
    for(const {area,terrain,roads} of this.parts){
      if(!roads)continue;
      c.save();this.clip(c,area);
      if(terrain){
        const f=this.fade(terrain),parent=f<1&&this.parent(terrain.tile,'terrain');
        if(parent){this.shade(c,s,parent);c.globalAlpha=f}
        this.shade(c,s,terrain);c.globalAlpha=1;
      }
      if(roads.data.water){
        c.translate(roads.tile.west,-roads.tile.north);
        c.fillStyle='#12476a';c.fill(roads.data.water,'evenodd');
      }
      c.restore();
    }
  }
  streets(c,s,entry){
    const {tile:t,data}=entry;
    c.save();c.translate(t.west,-t.north);
    const zoom=clamp(Math.sqrt(s/16000),.5,2);
    const blocks=this.images.get(t.id);
    if(this.view.layers.buildings&&blocks?.image&&s>14500){
      c.save();
      c.globalAlpha*=this.fade(blocks)*clamp((s-14500)/6500,0,1);
      c.drawImage(blocks.image,0,0,t.span,t.north-t.south);
      c.restore();
    }
    const weights=[1.9,1.36,.86,.58,.46],colors=['#ffbf50','#ffe299','#fff2c9','#fff8e6da','#e3ebd7b0'];
    const scale=clamp(s*t.span/300,.76,1.25)*Math.max(1,zoom);
    for(let i=data.lines.length-1;i>=0;i--){
      const path=data.lines[i];
      if(!path)continue;
      const width=weights[i]*scale;
      if(i===4)c.setLineDash([2/s,2.5/s]);
      c.strokeStyle=i<3?'#231909a6':'#232f315e';c.lineWidth=(width+.82)/s;c.stroke(path);
      c.strokeStyle=colors[i];c.lineWidth=width/s;c.stroke(path);
      if(i===4)c.setLineDash([]);
    }
    c.restore();
  }
  roads(c,s,fallback){
    const visible=this.parts.filter(t=>t.roads);
    if(!visible.length){fallback();return}
    c.save();c.beginPath();c.rect(-180,-90,360,180);
    for(const {area:t} of visible)c.rect(t.west,-t.north,t.span,t.north-t.south);
    c.clip('evenodd');fallback();c.restore();
    c.lineJoin='round';c.lineCap='round';
    for(const {area,roads} of visible){
      c.save();this.clip(c,area);
      const f=this.fade(roads),parent=f<1&&this.parent(roads.tile,'roads');
      if(parent){
        c.globalAlpha=1-f;this.streets(c,s,parent);c.globalAlpha=f;
      }
      this.streets(c,s,roads);
      c.restore();
    }
  }
}
