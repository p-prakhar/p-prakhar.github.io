'use strict';
// Everything on the exported card is local. Draw a fixed landscape instead
// of the interactive canvas, which could expose a target, guess or map tiles.
function stampLandscape(c){
  c.save();
  c.fillStyle='#0e3047';c.fillRect(0,0,1080,1350);
  c.translate(720,440);c.scale(11,11);c.translate(-65,13);
  if(atlas.shelf)c.drawImage(atlas.shelf,-180,-90,360,180);
  const [land,lakes,borders]=atlas.overview;
  c.fillStyle='#44776d';c.fill(land,'evenodd');
  if(atlas.terrain){
    c.save();c.clip(land,'evenodd');c.drawImage(atlas.terrain,-180,-90,360,180);c.restore();
  }
  c.strokeStyle='#b5e1c9';c.lineWidth=.14;c.stroke(land);
  c.strokeStyle='#273c46';c.stroke(borders);
  c.fillStyle='#0f344c';c.fill(lakes,'evenodd');
  c.restore();
  c.fillStyle='#08213746';c.fillRect(0,0,1080,1350);
  c.strokeStyle='#b6ced941';c.lineWidth=1.4;c.beginPath();
  for(let x=60;x<1080;x+=120){c.moveTo(x,0);c.lineTo(x,1000)}
  for(let y=70;y<1000;y+=120){c.moveTo(0,y);c.lineTo(1080,y)}
  c.stroke();
  for(const [x,y] of [[1080,0],[0,900]]){
    const g=c.createLinearGradient(0,0,x,y);
    g.addColorStop(0,x?'#061625ec':'#061625bc');
    g.addColorStop(.32,x?'#061625ca':'#071a2b18');
    g.addColorStop(.64,x?'#0616259a':'#061625b8');
    g.addColorStop(1,x?'#08162508':'#061625');
    c.fillStyle=g;c.fillRect(0,0,1080,1350);
  }
}
function drawCode(c,qr){
  const n=qr.getModuleCount(),step=Math.floor(284/(n+8)),size=step*(n+8);
  const x=862-Math.floor(size/2),y=1150-Math.floor(size/2);
  c.fillStyle='#fff';c.fillRect(x,y,size,size);c.fillStyle='#071523';
  for(let r=0;r<n;r++)for(let col=0;col<n;col++){
    if(qr.isDark(r,col))c.fillRect(x+(col+4)*step,y+(r+4)*step,step,step);
  }
}
async function drawScorecard(canvas,s,url){
  const [{default:makeQR}]=await Promise.all([import('./qr/qrcode.js'),
    document.fonts.load('700 64px Space'),document.fonts.load('32px Mono'),
    document.fonts.load('700 40px DM'),document.querySelector('.brand img').decode()]);
  const qr=makeQR(0,'M');qr.addData(url,'Byte');qr.make();
  canvas.width=1080;canvas.height=1350;
  const c=canvas.getContext('2d'),ink='#071a2b',gold='#ffcf48',soft='#c0d7e3';
  const text=(line,x,y,font,color='#fff',width=960,align='left')=>{
    c.fillStyle=color;c.font=font;c.textAlign=align;c.fillText(line,x,y,width);
  };
  const ring=(x,y,r,color,w,fraction=1)=>{
    c.beginPath();c.arc(x,y,r,-Math.PI/2,Math.PI*(2*fraction-.5));
    c.lineWidth=w;c.strokeStyle=color;c.stroke();
  };
  stampLandscape(c);
  c.drawImage(document.querySelector('.brand img'),53,61,86,86);
  text('TerraInstinct',148,126,'700 65px Space');
  text(setTitle(s).toUpperCase(),1010,116,'34px Mono',gold,420,'right');
  text(s.streak>1?'MY SCORE  /  '+s.streak+' DAY STREAK':'MY SCORE',72,304,'40px Mono',soft,750);
  text(number(totalScore(s)),61,502,'700 218px Space',gold,660);
  text('/ '+number(5000*s.ids.length),754,499,'700 59px Space','#fff',266);
  const hits=s.results.filter(r=>r.km<=250).length;
  const best=Math.min(...s.results.map(r=>r.km));
  text(hits+' within 250 km    ·    Closest pin '+dist(best),70,596,'700 44px DM','#fff',942);
  c.lineCap='round';
  const step=944/s.results.length;
  s.results.forEach((r,i)=>{
    const x=68+step*(i+.5),color=scoreColor(r.points);
    ring(x,774,63,'#ffffff25',13);
    ring(x,774,63,color,13,Math.max(.008,r.points/5000));
    text(String(i+1),x,791,'700 48px Space','#fff',110,'center');
    text(number(r.points),x,919,'40px Mono',color,166,'center');
  });
  c.fillStyle='#fff9e9';c.fillRect(0,980,1080,370);
  c.fillStyle=ink;
  for(let x=0;x<=1080;x+=36){c.beginPath();c.arc(x,980,8,0,Math.PI*2);c.fill()}
  text(totalScore(s)===s.ids.length*5000?'Can you match it?':'Can you beat it?',66,1100,'700 75px Space',ink,632);
  text('Scan to play the same '+(s.quiz?'photos':s.ids.length===1?'place':'places'),70,1170,'700 39px DM','#30495a',622);
  text('p-prakhar.github.io/terra',70,1254,'35px Mono',ink,624);
  text('Made by Prakhar Pandey',70,1303,'30px DM','#30495a',600);
  drawCode(c,qr);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Image unavailable')),'image/png'));
}
