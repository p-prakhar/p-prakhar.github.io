'use strict';
// Both services use Web Mercator XYZ. Our canvas uses degrees and grows
// southward. Convert the sampled heights and the vector vertices separately.
const tileLatitude=t=>Math.atan(Math.sinh(Math.PI*(1-2*t)))/rad;
const tileRow=lat=>(1-Math.asinh(Math.tan(clamp(lat,-85.05112878,85.05112878)*rad))/Math.PI)/2;

function tileSpec(z,x,y){
  const n=2**z,span=360/n;
  return {z,x,y,n,span,west:x*span-180,north:tileLatitude(y/n),south:tileLatitude((y+1)/n),id:z+'/'+x+'/'+y};
}

function visibleTiles(w,previous){
  const left=w.lon-w.w/(2*w.s),right=w.lon+w.w/(2*w.s);
  const top=tileRow(w.lat+w.mid/w.sy);
  const bottom=tileRow(Math.max(-60,w.lat+(w.mid-w.h)/w.sy));
  // Bound both mobile data use and allocation on very wide or polar views.
  const target=Math.log2(w.s*360/252);
  const budget=18;
  // Hysteresis stops a pinch near a level boundary flipping between two grids.
  const preferred=Math.abs(target-previous)<.62?previous:Math.round(target);
  for(let z=clamp(preferred,5,14);z>=5;z--){
    const n=2**z,span=360/n;
    const x0=Math.floor((left+180)/span),x1=Math.ceil((right+180)/span);
    const y0=Math.max(0,Math.floor(top*n)),y1=Math.min(n,Math.ceil(bottom*n));
    if((x1-x0)*(y1-y0)>budget)continue;
    const items=[];
    for(let y=y0;y<y1;y++)for(let i=x0;i<x1;i++){
      const tile=tileSpec(z,((i%n)+n)%n,y);
      const dx=((i+.5)*span-180-w.lon)*w.s,dy=(w.lat-(tile.north+tile.south)*.5)*w.sy;
      tile.priority=dx*dx+dy*dy;items.push(tile);
    }
    return items.sort((a,b)=>a.priority-b.priority);
  }
  return [];
}

// Read road classes and water outlines from the same OpenMapTiles response.
// No place names or label layers reach the canvas.
function vectorPaths(buffer,tile,buildings){
  const bytes=new Uint8Array(buffer),text=new TextDecoder(),view=new DataView(buffer);
  const invalid=()=>{throw Error('Invalid vector tile')};
  function integer(reader){
    let value=0;
    for(let i=0;i<10&&reader.at<reader.end;i++){
      const byte=bytes[reader.at++];
      value+=(byte&127)*2**(i*7);
      if(byte<128)return value;
    }
    invalid();
  }
  function fields(range,visit){
    const reader={...range};
    while(reader.at<reader.end){
      const tag=integer(reader),wire=tag%8,key=Math.floor(tag/8);
      if(!key)invalid();
      if(wire===0)visit(key,integer(reader));
      else if(wire===2){
        const length=integer(reader),at=reader.at,end=at+length;
        if(end>reader.end)invalid();
        reader.at=end;
        visit(key,{at,end});
      }else if(wire===1||wire===5){
        const at=reader.at;
        reader.at+=wire===1?8:4;
        if(reader.at>reader.end)invalid();
        visit(key,wire===1?view.getFloat64(at,true):view.getFloat32(at,true));
      }else invalid();
    }
  }
  const str=r=>{
    if(!r||typeof r!=='object')invalid();
    return text.decode(bytes.subarray(r.at,r.end));
  };
  const levels={motorway:0,trunk:0,primary:1,secondary:1,tertiary:2,minor:2,busway:2,bus_guideway:2,service:3,track:4,path:4};
  const lines=[null,null,null,null,null];
  let water,blocks,roadLength=0;
  function draw(range,p,extent){
    const r={...range};
    // Measure regional linework in tile widths, independently of how many
    // vertices each route uses. Water, buildings and street tiles skip it.
    const measure=!buildings&&p!==water&&tile.z<=9;
    const delta=()=>{const u=integer(r);return (u>>>1)^-(u&1)};
    let a=0,b=0;
    while(r.at<r.end){
      const command=integer(r),op=command&7,count=command>>>3;
      if(op===7&&count===1){p.closePath();continue}
      if((op!==1&&op!==2)||!count||count>(r.end-r.at)/2)invalid();
      for(let i=0;i<count;i++){
        const dx=delta(),dy=delta();
        if(measure&&op===2)roadLength+=Math.sqrt(dx*dx+dy*dy)/extent;
        a+=dx;b+=dy;
        // Tile-local paths keep sub-metre positions even on float32 canvases.
        const x=buildings?a:a*tile.span/extent;
        const y=buildings?b:tile.north-tileLatitude((tile.y+b/extent)/tile.n);
        if(op===1)p.moveTo(x,y);else p.lineTo(x,y);
      }
    }
  }
  function layer(range){
    const keys=[],values=[],features=[];
    let name='',extent=4096;
    const use=()=>buildings?name==='building':name==='transportation'||name==='water';
    fields(range,(k,v)=>{
      if(k===1)name=str(v);
      if(name&&!use())return;
      if(k===2)features.push(v);
      if(k===3)keys.push(str(v));
      if(k===4)values.push(v);
      if(k===5)extent=v;
    });
    // Hold just the encoded footprints for a close view. No separate download.
    if(!buildings&&tile.z===14&&name==='building'){
      blocks=buffer.slice(range.at,range.end);
      return;
    }
    if(!use())return;
    if(!(extent>0&&extent<=65536))invalid();
    const props=values.map(v=>{
      let value;
      fields(v,(k,entry)=>{
        if(k===1)value=str(entry);
        else if(k===6)value=(entry>>>1)^-(entry&1);
        else if(k<=7)value=entry;
      });
      return value;
    });
    for(const feature of features){
      let type,tags,geometry;
      fields(feature,(k,v)=>{
        if(k===2)tags=v;
        if(k===3)type=v;
        if(k===4)geometry=v;
      });
      if(!geometry)continue;
      if(name==='water'){
        if(type===3)draw(geometry,water??=new Path2D(),extent);
        continue;
      }
      if(type!==(buildings?3:2))continue;
      let tier,base=0,height=0,flat=false;
      while(tags&&tags.at<tags.end){
        const field=keys[integer(tags)],value=props[integer(tags)];
        if(field==='class')tier=levels[value];
        if(field==='render_height')height=Number(value);
        if(field==='render_min_height')base=Number(value);
        if(field==='hide_3d')flat=value===1||value==='true';
      }
      if(buildings){
        buildings(extent,flat?0:height,base,path=>draw(geometry,path,extent));
      }else if(Number.isInteger(tier)&&(tier<4||tile.z>=13)){
        draw(geometry,lines[tier]??=new Path2D(),extent);
      }
    }
  }
  const all={at:0,end:bytes.length};
  if(buildings)layer(all);
  else fields(all,(key,range)=>{if(key===3)layer(range)});
  return {lines,water,blocks,roadLength};
}

// Oblique relief on a north-up map. Only the roofs move, never pin positions.
// Render once per tile off the input thread, including courtyards and parts.
function drawBlocks(buffer,latitude,canvas){
  const c=canvas.getContext('2d',{willReadFrequently:true}),size=canvas.width;
  const metres=40075016.686*Math.cos(latitude*Math.PI/180)/16384;
  const shapes=[];
  vectorPaths(buffer,null,(extent,height,base,read)=>{
    // A single MVT feature can combine thousands of buildings. Split it
    // into outer rings and their holes before constructing any canvas path.
    // Huge combined paths make both parsing and rasterization very slow.
    const lift=m=>Math.min(60,Math.max(0,m||0)*.65)*extent/metres;
    const top=lift(height),floor=Math.min(top,lift(base));
    let shape,ring;
    read({
      moveTo(x,y){ring=[[x,y]]},
      lineTo(x,y){if(!ring)throw Error('Bad footprint');ring.push([x,y])},
      closePath(){
        if(!ring||ring.length<3)return;
        let [x,y]=ring[ring.length-1],area=0,bottom=y;
        for(const [u,v] of ring){
          area+=x*v-u*y;bottom=Math.max(bottom,v);x=u;y=v;
        }
        if(area>0){
          shape={rings:[],bottom,top,floor,scale:size/extent};
          shapes.push(shape);
        }
        if(shape&&area)shape.rings.push(ring);
        ring=null;
      }
    });
  });
  shapes.sort((a,b)=>a.bottom-b.bottom||a.top-b.top);
  for(const {rings,top,floor,scale} of shapes){
    const path=new Path2D();
    for(const ring of rings){
      path.moveTo(...ring[0]);
      for(let i=1;i<ring.length;i++)path.lineTo(...ring[i]);
      path.closePath();
    }
    c.setTransform(scale,0,0,scale,0,0);
    if(top>floor){
      const light=new Path2D(),dark=new Path2D();
      for(const ring of rings){
        let [x,y]=ring[ring.length-1];
        for(const [u,v] of ring){
          // Outer rings run clockwise in tile coordinates. Cull back faces.
          if(u-x+.38*(v-y)<0){
            const side=v>y?dark:light;
            side.moveTo(x+.38*floor,y-floor);side.lineTo(u+.38*floor,v-floor);
            side.lineTo(u+.38*top,v-top);side.lineTo(x+.38*top,y-top);side.closePath();
          }
          x=u;y=v;
        }
      }
      c.fillStyle='#304e53';c.fill(dark);c.fillStyle='#668585';c.fill(light);
    }
    c.translate(.38*top,-top);
    c.fillStyle=top?'#c8d3c8':'#97aea2';c.fill(path,'evenodd');
    c.strokeStyle='#466362';c.lineWidth=.58/scale;c.stroke(path);
  }
  return shapes.length;
}

if(typeof document==='undefined'&&typeof self!=='undefined'){
  self.onmessage=({data:{buffer,latitude,size}})=>{
    try{
      const canvas=new OffscreenCanvas(size,size);
      const count=drawBlocks(buffer,latitude,canvas);
      const image=canvas.transferToImageBitmap();
      self.postMessage({image,count},[image]);
    }catch{self.postMessage({})}
  };
}

// Mapzen Terrarium encodes height in metres as R*256 + G + B/256 - 32768.
// Light the slopes from the northwest in ground metres to avoid flattening
// mountains at high latitude. No imagery or street labels are overlaid.
async function reliefImage(buffer,tile){
  const blob=new Blob([buffer],{type:'image/png'});
  let image;
  if(typeof createImageBitmap==='function'){
    image=await createImageBitmap(blob,{colorSpaceConversion:'none'});
  }else{
    image=new Image();
    const url=URL.createObjectURL(blob);
    try{image.src=url;await image.decode()}finally{URL.revokeObjectURL(url)}
  }
  if(image.width!==256||image.height!==256){image.close?.();throw Error('Unexpected terrain size')}
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=256;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);
  image.close?.();
  const pixels=ctx.getImageData(0,0,256,256),rgba=pixels.data,heights=new Float32Array(65536);
  for(let i=0,j=0;i<65536;i++,j+=4)heights[i]=rgba[j]*256+rgba[j+1]+rgba[j+2]/256-32768;
  const stops=[[0,57,132,110],[150,87,151,109],[500,153,166,111],[1100,198,175,120],
    [2300,176,146,110],[3700,159,143,128],[5000,218,232,230],[7000,251,253,254]];
  for(let row=0;row<256;row++){
    const lat=tile.north+(tile.south-tile.north)*(row+.5)/256;
    const y=clamp(Math.floor((tileRow(lat)*tile.n-tile.y)*256),0,255);
    const scale=40075016.686*Math.cos(lat*rad)/(tile.n*256);
    const gain=clamp(2.3+scale/240,2.3,10);
    const above=Math.max(0,y-1),below=Math.min(255,y+1);
    for(let x=0;x<256;x++){
      const i=y*256+x,h=heights[i],left=Math.max(0,x-1),right=Math.min(255,x+1);
      const dx=(heights[y*256+right]-heights[y*256+left])*gain/((right-left)*scale);
      const dy=(heights[below*256+x]-heights[above*256+x])*gain/((below-above)*scale);
      const sun=(.78+.44*dx+.44*dy)/Math.sqrt(1+dx*dx+dy*dy);
      const light=clamp(.35+.84*sun,.39,1.27);
      let k=1;
      while(k<stops.length-1&&h>stops[k][0])k++;
      const a=stops[k-1],b=stops[k],f=clamp((h-a[0])/(b[0]-a[0]),0,1),j=(row*256+x)*4;
      for(let c=0;c<3;c++)rgba[j+c]=(a[c+1]+(b[c+1]-a[c+1])*f)*light;
      rgba[j+3]=h< -30?0:255;
    }
  }
  ctx.putImageData(pixels,0,0);
  return canvas;
}
