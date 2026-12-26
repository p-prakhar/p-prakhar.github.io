'use strict';
const mapSources={
  roads:id=>'https://tiles.openfreemap.org/planet/latest/'+id+'.pbf',
  terrain:id=>'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/'+id+'.png'
};

class MapStream {
  constructor(onStatus){
    this.onStatus=onStatus;
    this.net=navigator.connection;
    this.timings=[];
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
    let previous=this.pauseReason;
    this.wake=()=>{
      // Browser estimates fluctuate during downloads. Only a change to
      // offline or Data Saver should interrupt the queue or reset retries.
      const reason=this.pauseReason;
      if(previous===reason)return;
      previous=reason;
      this.key='';
      this.timings.length=0;
      if(reason)this.stop();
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
  get pauseReason(){
    if(navigator.onLine===false)return 'Offline';
    return this.net?.saveData?'Data Saver is on':'';
  }
  recordDownload(ms){
    this.timings.push({ms,at:performance.now()});
    if(this.timings.length>5)this.timings.shift();
  }
  get requestLimit(){
    // Four slow replies out of the last five reduce concurrency only.
    // Always keep the same detail level and forget old delays after a pause.
    const cutoff=performance.now()-30000;
    return this.timings.filter(t=>t.at>cutoff&&t.ms>2200).length>=4?2:4;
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
    const reason=this.pauseReason,{mapMode,terrain,roads,buildings}=view.layers;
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
    const tiles=visibleTiles(view,this.tiles[0]?.z);
    const key=[roads,terrain,buildings&&view.s>=16000,...tiles.map(t=>t.id).sort()].join('|');
    if(this.key===key)return;
    this.key=key;this.tiles=tiles;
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
    if(this.queue.length)this.delay=setTimeout(()=>this.pump(),55);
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
    this.setStatus(this.queue.length||this.running.size?(ready?'Refining map…':'Loading details…'):
      failed?(ready?'Partial detail · retrying':'Built-in map · retrying'):
      this.drawing&&this.view.layers.buildings&&this.view.layers.roads&&this.view.s>=16000?'Drawing buildings…':'High detail');
  }
  pump(){
    while(this.queue.length&&this.running.size<this.requestLimit){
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
      const data=layer==='roads'?vectorPaths(buffer,tile):await reliefImage(buffer,tile);
      if(signal.aborted)throw Error('View changed');
      this.recordDownload(elapsed);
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
    // Keep the same route the same width when a different tile level wins.
    const scale=(.64+.36*clamp(Math.log2(s/24)/4,0,1))*Math.max(1,zoom);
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
    // A valid regional tile may have only a few highways, or no roads.
    // Keep the atlas underneath those tiles longer. Where the network is
    // dense, retire the coarser geometry early to avoid double highways.
    // Length is measured in tile widths. The two fade ranges are disjoint,
    // so all partially faded rectangles share the same opacity each frame.
    const sparse=({roads})=>roads.tile.z<=9&&roads.data.roadLength<8;
    const denseFade=clamp((110-s)/70,0,1);
    const sparseFade=clamp((360-s)/120,0,1);
    const opacity=t=>sparse(t)?sparseFade:denseFade;
    const covered=visible.filter(t=>opacity(t)<1);
    if(!covered.length)fallback();
    else{
      // Clip once per opacity, never redraw the entire atlas per tile.
      const draw=(parts,alpha,outside)=>{
        c.save();c.beginPath();
        if(outside)c.rect(-180,-90,360,180);
        for(const {area:t} of parts)c.rect(t.west,-t.north,t.span,t.north-t.south);
        c.clip('evenodd');c.globalAlpha=alpha;fallback();c.restore();
      };
      draw(covered,1,true);
      const fading=covered.filter(t=>opacity(t)>0);
      if(fading.length)draw(fading,opacity(fading[0]),false);
    }
    c.lineJoin='round';c.lineCap='round';
    for(const part of visible){
      const {area,roads}=part;
      c.save();this.clip(c,area);
      const f=this.fade(roads),parent=f<1&&this.parent(roads.tile,'roads');
      if(parent){
        c.globalAlpha=1-f;this.streets(c,s,parent);c.globalAlpha=f;
      }else if(opacity(part)===1)c.globalAlpha=f;
      this.streets(c,s,roads);
      c.restore();
    }
  }
}
