'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
const wrap=x=>((x+180)%360+360)%360-180;
const rad=Math.PI/180;
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const kmBetween=([x1,y1],[x2,y2])=>{
  let a=Math.sin((y2-y1)*rad/2)**2+Math.cos(y1*rad)*Math.cos(y2*rad)*Math.sin((x2-x1)*rad/2)**2;
  return 12742.0176*Math.asin(Math.sqrt(clamp(a,0,1)));
};
const coord=([x,y])=>Math.abs(y).toFixed(2)+'°'+(y>=0?'N':'S')+'  '+Math.abs(x).toFixed(2)+'°'+(x>=0?'E':'W');
const fetchOK=async p=>{let res=await fetch(p);if(!res.ok)throw Error(p);return res};
const atlas={};
async function geometry(name){
  // Little-endian, three layers: coastline rings, lakes, shared borders.
  const data=new DataView(await (await fetchOK('data/'+name+'.bin')).arrayBuffer());
  let pos=0;
  function u32(){let v=data.getUint32(pos,true);pos+=4;return v}
  function u16(){let v=data.getUint16(pos,true);pos+=2;return v}
  return [0,1,2].map(layer=>{
    const path=new Path2D(),n=u32();
    for(let i=0;i<n;i++){
      const count=u32();
      for(let j=0;j<count;j++){
        const x=u16()/180-180,y=90-u16()/360;
        if(j===0)path.moveTo(x,y);else path.lineTo(x,y);
      }
      if(layer!==2)path.closePath();
    }
    return path;
  });
}
async function terrain(key){
  const img=new Image();img.src='data/'+key+'.webp';await img.decode();atlas[key]=img;
}
async function loadAtlas(){
  await Promise.all([geometry('overview').then(m=>atlas.overview=m),terrain('shelf').catch(()=>{}),terrain('terrain').catch(()=>{})]);
}
// Read the compact, little-endian paths built by docs/terra/roads.py. Bounds
// include crossing routes so they remain continuous when a bucket is culled.
function decodeRoads(buffer){
  const view=new DataView(buffer),tiers=[[],[],[]];
  let pos=0;
  const uint=()=>{const value=view.getUint16(pos,true);pos+=2;return value};
  const byte=()=>view.getInt8(pos++);
  for(let n=uint();n;n--){
    const tier=byte(),path=new Path2D();
    let west=180,east=-180,north=-90,south=90;
    for(let i=uint();i;i--){
      const count=uint();
      let a=uint(),b=uint();
      for(let j=0;j<count;j++){
        if(j){
          const dx=byte();
          if(dx===-128){a=uint();b=uint()}
          else{a+=dx;b+=byte()}
        }
        const x=a/180-180,y=90-b/360;
        west=Math.min(west,x);east=Math.max(east,x);
        north=Math.max(north,y);south=Math.min(south,y);
        // Bounds use geographic latitude. The map canvas has south as +Y.
        if(j)path.lineTo(x,-y);else path.moveTo(x,-y);
      }
    }
    tiers[tier].push({path,west,east,south,north});
  }
  if(pos!==view.byteLength||tiers.some(t=>!t.length))throw Error('Invalid road data');
  return tiers;
}
async function loadRoads(){
  if(!atlas.roads){
    atlas.roadRequest??=fetchOK('data/roads.bin').then(res=>res.arrayBuffer()).then(decodeRoads);
    try{atlas.roads=await atlas.roadRequest}finally{atlas.roadRequest=null}
  }
}
function line(c,x,y,xx,yy){c.beginPath();c.moveTo(x,y);c.lineTo(xx,yy);c.stroke()}
function circle(c,x,y,r,fill,stroke,width=1){
  c.beginPath();c.arc(x,y,r,0,2*Math.PI);
  if(fill){c.fillStyle=fill;c.fill()}
  if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke()}
}
class World {
  constructor(canvas,options){
    this.canvas=canvas;
    this.ctx=canvas.getContext('2d',{alpha:false});
    this.layers=options.layers;
    this.stream=options.stream;
    this.place=options.place;
    this.heat=options.heat;
    this.pin=null;this.answer=null;this.defaultView=true;
    this.resize();
    this.observe=new ResizeObserver(()=>this.resize());
    this.observe.observe(canvas);
    if(!this.heat)this.bind();
  }
  resize(){
    const w=this.canvas.clientWidth,h=this.canvas.clientHeight;
    if(!w||!h)return;
    const old=this.s/this.home;
    this.w=w;this.h=h;
    this.pixel=Math.min(devicePixelRatio||1,2.25);
    this.canvas.width=Math.round(w*this.pixel);this.canvas.height=Math.round(h*this.pixel);
    const compact=h<465,phone=w<650,mini=this.heat;
    const top=mini?4:compact?56:phone?135:clamp(h*.185,106,175);
    const low=mini?3:compact?49:phone?113:clamp(h*.15,82,138);
    this.ratio=mini?1:phone?1.2:.97;
    this.mid=(top+h-low)/2;
    this.startLon=mini?0:phone&&!compact?15:10.3;
    this.fit=Math.max(.4,Math.min(w*(mini?.975:phone?.965:w<950?.89:.925)/360,(h-top-low)/144/this.ratio));
    this.home=phone&&!compact&&!mini?Math.min(w*1.30/360,(h-top-low)/144/this.ratio):this.fit;
    this.home=Math.max(this.fit,this.home);
    this.updateZoomLimit();
    if(this.answer)this.result(this.pin,this.answer,this.title,false);
    else if(!this.s||this.defaultView)this.reset(false);
    else this.set(this.lon,this.lat,old*this.home);
  }
  updateZoomLimit(){
    this.max=this.stream&&this.layers.mapMode==='dynamic'?65536:Math.max(160,this.fit*52);
    if(this.s>this.max)this.set(this.lon,this.lat,this.max);
  }
  set(x,y,s){
    this.s=clamp(s,this.fit,this.max);
    this.sy=this.s*this.ratio;
    this.lon=wrap(x);this.lat=clamp(y,-57,82);
    this.schedule();
    if(this.heat)return;
    clearTimeout(this.idleTimer);
    this.moving=true;
    this.idleTimer=setTimeout(()=>{this.moving=false;if(this.s>=6)this.schedule()},120);
  }
  schedule(){
    if(!this.frame)this.frame=requestAnimationFrame(()=>{this.frame=null;this.draw()});
  }
  moveTo(x,y,s,animate=true){
    this.zoomTarget=null;
    this.motion=(this.motion||0)+1;
    if(!animate||reduced()||!this.s){this.set(x,y,s);return}
    const start=performance.now(),id=this.motion,dx=wrap(x-this.lon),dy=y-this.lat,X=this.lon,Y=this.lat,S=this.s;
    const tick=now=>{
      if(id!==this.motion)return;
      const t=1-(1-clamp((now-start)/420,0,1))**3;
      this.set(X+dx*t,Y+dy*t,S*((s/S)**t));
      if(t<1)requestAnimationFrame(tick);
    };requestAnimationFrame(tick);
  }
  reset(animate=true,fit=false){
    this.defaultView=!fit;
    this.moveTo(this.startLon,13.6,fit?this.fit:this.home,animate);
  }
  locate([x,y]){return [this.w/2+wrap(x-this.lon)*this.s,this.mid+(this.lat-y)*this.sy]}
  unproject(x,y){return [wrap(this.lon+(x-this.w/2)/this.s),clamp(this.lat-(y-this.mid)/this.sy,-85,85)]}
  zoom(factor,x,y,animate=true){
    this.defaultView=false;
    // Rapid taps accumulate against the last destination, not a half-drawn frame.
    const button=x===undefined;
    const next=clamp((button&&this.zoomTarget||this.s)*factor,this.fit,this.max);
    const move=(a,b)=>{
      this.moveTo(a,b,next,animate);
      if(button&&animate&&!reduced())this.zoomTarget=next;
    };
    if(button){
      const point=this.pin&&this.locate(this.pin);
      if(point&&point[0]>0&&point[0]<this.w&&point[1]>0&&point[1]<this.h&&factor>1){
        move(...this.pin);return;
      }
      x=this.w/2;y=this.mid;
    }
    if(next===this.fit&&factor<1){this.reset(animate,true);return}
    const ratio=1-this.s/next;
    move(this.lon+(x-this.w/2)/this.s*ratio,this.lat-(y-this.mid)/this.sy*ratio);
  }
  result(pin,answer,title,animate=true){
    this.pin=pin;this.answer=answer;this.title=title;this.defaultView=false;
    const [x,y]=answer,dx=pin?wrap(pin[0]-x):0,dy=pin?pin[1]-y:0;
    const available=Math.max(74,this.h-(this.w<650?465:this.h<470?205:370));
    const scale=clamp(Math.min((this.w*.63)/Math.max(1,Math.abs(dx)),Math.min(available,this.h*.45)/this.ratio/Math.max(1,Math.abs(dy))),this.fit,Math.max(24,this.fit*10));
    this.moveTo(x+dx/2,y+dy/2,scale,animate);
  }
  present(pin){
    this.answer=null;this.pin=pin;
    this.reset(false);if(pin)this.moveTo(...pin,Math.max(this.home,10),false);
  }
  // On the move, reuse one transparent land layer instead of clipping 200k vertices every frame.
  paintLand(c,detail,resolution){
    const [land,water,borders]=detail,layers=this.layers;
    c.lineJoin='round';c.lineCap='round';
    c.fillStyle=this.heat?'#264856':'#4e927d';c.fill(land,'evenodd');
    if(layers.terrain&&atlas.terrain&&!this.heat){
      c.save();c.clip(land,'evenodd');c.imageSmoothingQuality=resolution<12?'medium':'low';c.drawImage(atlas.terrain,-180,-90,360,180);
      if(resolution>=24)this.stream?.terrain(c,resolution);
      c.restore();
    }
    c.strokeStyle=this.heat?'#476a76':'rgba(175,234,226,.60)';
    c.lineWidth=(this.heat?.35:resolution>12?.87:.56)/resolution;c.stroke(land);
    c.fillStyle=this.heat?'#061a2c':'#164769';c.fill(water,'evenodd');
    if(resolution>=24&&layers.roads)this.stream?.combined(c,resolution);
    if(layers.borders&&!this.heat){c.strokeStyle='rgba(12,42,52,.83)';c.lineWidth=(resolution>16?1.1:.81)/resolution;c.stroke(borders)}
  }
  cachedLand(){
    const key=[this.layers.terrain,this.layers.borders,!!(this.layers.roads&&atlas.roads),this.s<6].join(':');
    if(this.cacheKey===key)return this.landCache;
    const cv=this.landCache??=document.createElement('canvas');
    cv.width=2880;cv.height=1200;
    const c=cv.getContext('2d');c.setTransform(8,0,0,8,1440,720);
    this.paintLand(c,atlas.overview,4.1);
    if(this.layers.roads&&atlas.roads&&this.s<6)this.paintRoads(c,4.1);
    this.cacheKey=key;return cv;
  }
  paintRoads(c,s,ox,oy){
    const overview=ox===undefined;
    const west=-ox/s-1,east=(this.w-ox)/s+1,south=(oy-this.h)/this.sy-1,north=oy/this.sy+1;
    c.lineCap='round';c.lineJoin='round';
    for(let tier=s<8?0:s<19?1:2;tier>=0;tier--){
      const visible=atlas.roads[tier].filter(t=>overview||
        (t.east>=west&&t.west<=east&&t.north>=south&&t.south<=north));
      const width=overview?.58:clamp(Math.sqrt(s/26),.68,1.65)*[1.16,.86,.61][tier];
      const stroke=(color,weight)=>{
        c.strokeStyle=color;c.lineWidth=weight/s;
        for(const t of visible)c.stroke(t.path);
      };
      stroke(overview?'#28170e8a':'#251b1b9e',width+(overview?.54:.85));
      stroke(overview?'#ffd575d4':['#ffcb67','#ffe7ab','#fff4c9c9'][tier],width);
    }
  }
  draw(){
    const {ctx:c,w,h,pixel,s,sy,lon,lat,mid,layers}=this;
    if(!atlas.overview)return;
    this.stream?.update(this);
    const detail=(s>=6&&atlas.detail)||atlas.overview;
    const cached=!this.heat&&(s<6||this.moving);
    const x0=w/2-lon*s,y0=mid+lat*sy;
    c.setTransform(pixel,0,0,pixel,0,0);c.fillStyle='#061a2c';c.fillRect(0,0,w,h);
    const copies=[x0],full=s*360;
    const left=(w-full)/2,right=left+full;
    if(lon<0&&x0-full/2>0)copies.push(x0-full);
    if(lon>0&&x0+full/2<w)copies.push(x0+full);
    const nearHome=Math.abs(lon-this.startLon)<.05&&Math.abs(lat-13.6)<.1&&s<=this.home*1.001;
    if(!this.heat)this.canvas.parentNode.classList.toggle('zoomed',!nearHome);
    c.save();c.beginPath();c.rect(left,y0-90*sy,full,150*sy);c.clip();
    if(atlas.shelf&&!this.heat){
      for(const ox of copies)c.drawImage(atlas.shelf,ox-180*s-.2,y0-90*sy,full+.4,180*sy);
      for(const [x,y,X,Y] of [[0,y0+60*sy,0,y0+54*sy],[0,y0-90*sy,0,y0-80*sy],[left,0,left+6*s,0],[right,0,right-6*s,0]]){
        const g=c.createLinearGradient(x,y,X,Y);g.addColorStop(0,'#061a2c');g.addColorStop(1,'#061a2c00');
        c.fillStyle=g;c.fillRect(0,0,w,h);
      }
    }
    c.restore();
    if(layers.grid&&!this.heat)this.grid(x0,y0);
    c.save();c.beginPath();c.rect(left,y0-90*sy,full,150*sy);c.clip();
    for(const ox of copies){
      if(cached){c.imageSmoothingQuality='low';c.drawImage(this.cachedLand(),ox-180*s-.1,y0-90*sy,full+.2,150*sy)}
      else{c.save();c.translate(ox,y0);c.scale(s,sy);this.paintLand(c,detail,s);c.restore()}
      if(cached&&s>=24&&this.stream?.parts.length){
        c.save();c.translate(ox,y0);c.scale(s,sy);
        if(layers.terrain)this.stream.terrain(c,s);
        if(layers.roads)this.stream.combined(c,s);
        c.restore();
      }
      if(!this.heat&&layers.roads&&s>=6){
        c.save();c.translate(ox,y0);c.scale(s,sy);
        const fallback=()=>{if(atlas.roads)this.paintRoads(c,s,ox,y0)};
        if(this.stream)this.stream.roads(c,s,fallback);
        else fallback();
        c.restore();
      }
    }
    c.restore();
    if(this.heat){this.drawHeat();return}
    if(layers.grid&&(w>650?s>this.home*1.5:s>=24))this.scaleBar();
    if(this.answer)this.solution();
    else if(this.pin)this.marker(this.locate(this.pin),'#ffcf48');
  }
  grid(ox,oy){
    const {ctx:c,w,h,s,sy}=this;
    const step=s<2.4?45:s<5.4?30:s<10?15:s<21?10:s<45?5:s<90?2:1;
    const dx=s*step,dy=sy*step;
    c.save();c.lineWidth=.85;c.strokeStyle='rgba(144,206,238,.115)';
    const lx=ox%dx,ly=oy%dy;
    for(let x=lx;x<w;x+=dx)line(c,x,0,x,h);
    for(let y=ly;y<h;y+=dy)line(c,0,y,w,y);
    c.strokeStyle='rgba(146,212,237,.24)';c.lineWidth=1;
    for(let x=lx;x<w;x+=dx)for(let y=ly;y<h;y+=dy){
      line(c,x-2.4,y,x+2.4,y);line(c,x,y-2.4,x,y+2.4);
    }
    if(w>780&&h>500){
      c.fillStyle='#88afc57f';c.font='12px Mono,monospace';c.textAlign='left';
      for(let y=ly;y<h;y+=dy){
        const lat=Math.round((oy-y)/sy);
        if(y>144&&y<h-205&&Math.abs(lat)<90)c.fillText(Math.abs(lat)+'°'+(lat>0?'N':lat<0?'S':''),13,y-7);
      }
    }
    c.restore();
  }
  scaleBar(){
    const {ctx:c,h,s,lat}=this;
    if(h<420)return;
    const ratio=Math.cos(lat*rad)*111.195/s;
    const k=[.01,.02,.05,.1,.2,.5,1,2,5,10,20,50,100,200,500,1000,2000,5000,10000].filter(v=>v<ratio*92).pop();
    if(!k)return;
    const x=18,y=h-(this.w<=650&&h>465?166:11);
    const label=k<1?Math.round(k*1000)+' m':k+' km';
    c.save();c.font='12px Mono';
    c.fillStyle='#061a2cce';c.beginPath();
    c.roundRect(x-6,y-21,Math.max(k/ratio,c.measureText(label).width)+12,26,5);c.fill();
    c.fillStyle=c.strokeStyle='#f2f8ff';c.lineWidth=1.4;
    c.fillText(label,x,y-6);line(c,x,y,x+k/ratio,y);line(c,x,y,x,y-4);line(c,x+k/ratio,y,x+k/ratio,y-4);c.restore();
  }
  marker([x,y],color,small=false){
    const c=this.ctx;c.save();c.translate(x,y);
    circle(c,0,0,9,color+'38',color+'a0');
    circle(c,0,0,4,color,'#0a1b29',1.8);
    if(!small){
      c.shadowColor='#0008';c.shadowBlur=7;c.shadowOffsetY=3;
      c.beginPath();c.moveTo(0,0);c.bezierCurveTo(-4,-7,-15,-17,-15,-26);c.arc(0,-26,15,Math.PI,Math.PI*2);
      c.bezierCurveTo(15,-17,4,-7,0,0);c.closePath();c.fillStyle=color;c.fill();
      c.shadowColor='transparent';c.strokeStyle='#101e2a';c.lineWidth=1.7;c.stroke();circle(c,0,-26,5.5,'#11283a');
    }
    c.restore();
  }
  solution(){
    const a=this.locate(this.answer),b=this.pin&&this.locate(this.pin),c=this.ctx;
    c.save();
    if(b){
      let dx=b[0]-a[0],dy=b[1]-a[1],width=this.s*360;
      if(Math.abs(dx)>width/2)dx-=Math.sign(dx)*width;
      for(const off of [0,-width,width]){
        let x=a[0]+off,y=a[1];c.strokeStyle='#051020aa';c.lineWidth=4;line(c,x,y,x+dx,y+dy);
        c.setLineDash([6,5]);c.strokeStyle='#fff';c.lineWidth=2;line(c,x,y,x+dx,y+dy);c.setLineDash([]);
      }
      this.marker(b,'#ffcf48',Math.hypot(dx,dy)<35);
    }
    this.marker(a,'#68e4bd');
    const below=b&&Math.abs(a[0]-b[0])<200&&b[1]>a[1];
    c.font='bold 15px DM,sans-serif';c.textAlign='center';c.textBaseline='middle';
    let width=Math.min(c.measureText(this.title).width+24,this.w-40);
    let x=clamp(a[0],width/2+7,this.w-width/2-7),y=a[1]+(below?-66:27);
    if(a[0]>-1&&a[0]<this.w+1){
      c.fillStyle='#071724ee';c.beginPath();c.roundRect(x-width/2,y-15,width,30,9);c.fill();c.fillStyle='#9affdc';c.fillText(this.title,x,y,width-20);
    }
    c.restore();
  }
  drawHeat(){
    const c=this.ctx,seen=new Map();
    for(const r of this.heat){const key=r.id;let item=seen.get(key)||{count:0,points:0,pos:r.pos};item.points+=r.points;item.count++;seen.set(key,item)}
    for(const {count,points,pos} of seen.values()){
      const [x,y]=this.locate(pos),v=points/count;
      const col=v>=4500?'#64edba':v>=3000?'#ffce47':'#ff775f';
      const r=10+Math.min(15,Math.sqrt(count)*3);
      let g=c.createRadialGradient(x,y,1,x,y,r);g.addColorStop(0,col+'bb');g.addColorStop(1,col+'00');circle(c,x,y,r,g);circle(c,x,y,2.3,col);
    }
  }
  bind(){
    const el=this.canvas,ptr=new Map();let down,drag=false,pinch;
    const pos=e=>{let box=el.getBoundingClientRect();return [e.clientX-box.left,e.clientY-box.top]};
    const pair=()=>{const [[x,y],[xx,yy]]=[...ptr.values()];return [(x+xx)/2,(y+yy)/2,Math.max(1,Math.hypot(x-xx,y-yy))]};
    const startPan=()=>{const [x,y]=[...ptr.values()][0];down={x,y,lon:this.lon,lat:this.lat}};
    el.addEventListener('pointerdown',e=>{
      if(e.button!==0||ptr.size>=2)return;
      this.motion++;this.zoomTarget=null;el.setPointerCapture(e.pointerId);ptr.set(e.pointerId,pos(e));
      if(ptr.size===1){startPan();drag=false}
      else{drag=true;let [x,y,dist]=pair();pinch={dist,s:this.s,p:this.unproject(x,y)}}
    });
    el.addEventListener('pointermove',e=>{
      if(!ptr.has(e.pointerId))return;
      const [x,y]=pos(e);ptr.set(e.pointerId,[x,y]);
      if(ptr.size===2){
        const [a,b,d]=pair();const s=clamp(pinch.s*d/pinch.dist,this.fit,this.max);
        this.defaultView=false;this.set(pinch.p[0]-(a-this.w/2)/s,pinch.p[1]+(b-this.mid)/s/this.ratio,s);return
      }
      if(!drag&&Math.hypot(x-down.x,y-down.y)>6)drag=true;
      if(drag){this.defaultView=false;el.classList.add('dragging');this.set(down.lon-(x-down.x)/this.s,down.lat+(y-down.y)/this.sy,this.s)}
    });
    const end=e=>{
      if(!ptr.delete(e.pointerId))return;
      if(ptr.size){startPan();return}
      el.classList.remove('dragging');
      if(!drag&&e.type==='pointerup'&&!this.answer){
        let [x,y]=pos(e);
        if(Math.abs(x-this.w/2)>180*this.s||this.lat-(y-this.mid)/this.sy>88||this.lat-(y-this.mid)/this.sy< -60){
          this.place(null);return
        }
        this.place(this.unproject(x,y));
      }
    };
    for(const event of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(event,end);
    el.addEventListener('wheel',e=>{
      e.preventDefault();this.zoom(Math.exp(clamp(-e.deltaY*(e.deltaMode? .045:e.ctrlKey?.012:.0028),-.66,.66)),...pos(e),false);
    },{passive:false});
  }
}
