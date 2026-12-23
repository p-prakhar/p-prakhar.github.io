'use strict';
// Both services use Web Mercator XYZ. Our canvas uses degrees and grows
// southward. Convert the sampled heights and the vector vertices separately.
const tileLatitude=t=>Math.atan(Math.sinh(Math.PI*(1-2*t)))/rad;
const tileRow=lat=>(1-Math.asinh(Math.tan(clamp(lat,-85.05112878,85.05112878)*rad))/Math.PI)/2;

function visibleTiles(w,quality){
  const left=w.lon-w.w/(2*w.s),right=w.lon+w.w/(2*w.s);
  const top=tileRow(w.lat+w.mid/w.sy);
  const bottom=tileRow(Math.max(-60,w.lat+(w.mid-w.h)/w.sy));
  // Bound both mobile data use and allocation on very wide or polar views.
  const target=Math.log2(w.s*360/(quality===2?252:465));
  const budget=quality===2?18:9;
  for(let z=clamp(Math.round(target),5,13);z>=5;z--){
    const n=2**z,span=360/n;
    const x0=Math.floor((left+180)/span),x1=Math.ceil((right+180)/span);
    const y0=Math.max(0,Math.floor(top*n)),y1=Math.min(n,Math.ceil(bottom*n));
    if((x1-x0)*(y1-y0)>budget)continue;
    const items=[];
    for(let y=y0;y<y1;y++)for(let i=x0;i<x1;i++){
      const x=((i%n)+n)%n,north=tileLatitude(y/n),south=tileLatitude((y+1)/n);
      const dx=((i+.5)*span-180-w.lon)*w.s,dy=(w.lat-(north+south)*.5)*w.sy;
      items.push({z,x,y,n,west:x*span-180,north,south,span,id:z+'/'+x+'/'+y,priority:dx*dx+dy*dy});
    }
    return items.sort((a,b)=>a.priority-b.priority);
  }
  return [];
}

// Read road classes and water outlines from the same OpenMapTiles response.
// No place names or label layers reach the canvas.
function vectorPaths(buffer,tile){
  const bytes=new Uint8Array(buffer),text=new TextDecoder();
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
        reader.at+=wire===1?8:4;
        if(reader.at>reader.end)invalid();
      }else invalid();
    }
  }
  const str=r=>text.decode(bytes.subarray(r.at,r.end));
  const levels={motorway:0,trunk:0,primary:1,secondary:1,tertiary:2,minor:2,busway:2,service:3};
  const lines=[null,null,null,null];
  let water;
  function draw(range,p,extent){
    const r={...range};
    const delta=()=>{const u=integer(r);return (u>>>1)^-(u&1)};
    let a=0,b=0;
    while(r.at<r.end){
      const command=integer(r),op=command&7,count=command>>>3;
      if(op===7&&count===1){p.closePath();continue}
      if((op!==1&&op!==2)||!count||count>(r.end-r.at)/2)invalid();
      for(let i=0;i<count;i++){
        a+=delta();b+=delta();
        const x=tile.west+a*tile.span/extent,y=-tileLatitude((tile.y+b/extent)/tile.n);
        if(op===1)p.moveTo(x,y);else p.lineTo(x,y);
      }
    }
  }
  fields({at:0,end:bytes.length},(key,range)=>{
    if(key!==3)return;
    const keys=[],values=[],features=[];
    let name='',extent=4096;
    fields(range,(k,v)=>{
      if(k===1)name=str(v);
      if(name!=='transportation'&&name!=='water'&&name!=='')return;
      if(k===2)features.push(v);
      if(k===3)keys.push(str(v));
      if(k===4)values.push(v);
      if(k===5)extent=v;
    });
    if(name!=='transportation'&&name!=='water')return;
    if(!(extent>0&&extent<=65536))invalid();
    const classKey=keys.indexOf('class'),classes=values.map(v=>{
      let tier;
      fields(v,(k,entry)=>{if(k===1)tier=levels[str(entry)]});
      return tier;
    });
    for(const feature of features){
      let type,tags,geometry;
      fields(feature,(k,v)=>{
        if(k===2)tags=v;
        if(k===3)type=v;
        if(k===4)geometry=v;
      });
      if(name==='water'){
        if(type===3&&geometry)draw(geometry,water??=new Path2D(),extent);
        continue;
      }
      if(type!==2||!tags||!geometry)continue;
      while(tags.at<tags.end){
        const field=integer(tags),value=integer(tags);
        if(field===classKey){
          const tier=classes[value];
          if(Number.isInteger(tier)&&(tier<3||tile.z>=12))draw(geometry,lines[tier]??=new Path2D(),extent);
          break;
        }
      }
    }
  });
  return {lines,water};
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
