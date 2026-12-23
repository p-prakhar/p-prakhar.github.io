'use strict';
const DAY=86400000;
const KINDS=['City','Landmark','Mountain','Natural feature'],CATEGORIES=['Cities','Landmarks','Mountains','Nature'],LEVELS=['Easy','Medium','Hard'];
const baseOptions={difficulty:2,photoDifficulty:2,category:-1,borders:true,terrain:true,roads:false,grid:true,sound:true};
function initialState(){return {settings:{...baseOptions},review:{},history:[],total:0,best:0,regular:null,photos:null,study:null,mode:'regular',recent:[]}}
function scoreFor(km){
  return km<=25?5000:Math.min(4999,Math.round(5000*Math.exp(-(km-25)/1600)));
}
function reviewDue(data,now=Date.now()){
  return Object.keys(data.review).filter(id=>{
    const card=data.review[id];
    return card.time<=now||(card.after!=null&&data.total>=card.after);
  }).map(Number).sort((a,b)=>data.review[a].time-data.review[b].time);
}
function scheduleReview(data,id,km,now=Date.now()){
  const prev=data.review[id];
  if(km>250){
    data.review[id]={stage:0,time:now+600000,after:data.total+5};
  }else if(prev){
    if(prev.stage>=3)delete data.review[id];
    else data.review[id]={stage:prev.stage+1,time:now+[1,3,7][prev.stage]*DAY,after:null};
  }
}
function pick(a){return a[Math.floor(Math.random()*a.length)]}
function poolFor(places,category,difficulty){
  return places.filter(p=>(category<0||p.kind===category)&&p.level<=difficulty);
}
function photoPool(places,level){
  return places.filter(p=>p.kind===1&&p.photo&&p.level<=level);
}
function newSet(data,places,practice=false,photos=false){
  let ids=[];
  if(practice){
    const all=Object.keys(data.review).map(Number).sort((a,b)=>data.review[a].time-data.review[b].time);
    ids=[...new Set([...reviewDue(data),...all])].slice(0,5);
  }else{
    const {difficulty,photoDifficulty}=data.settings;
    const category=photos?1:data.settings.category;
    const pool=photos?photoPool(places,photoDifficulty):poolFor(places,category,difficulty);
    if(pool.length<5)throw Error('Not enough places for a full set');
    const recent=new Set(data.recent.slice(-Math.min(100,Math.floor(pool.length*.6))));
    const due=reviewDue(data).find(id=>pool.includes(places[id])&&!data.recent.slice(-4).includes(id));
    const first=pool.find(p=>p.name==='Kyoto'&&p.code==='JP');
    if(!data.total&&first)ids.push(first.id);
    while(ids.length<5){
      if(ids.length===2&&due!=null&&!ids.includes(due)){ids.push(due);continue}
      let candidates=pool.filter(p=>!ids.includes(p.id)&&!recent.has(p.id));
      if(!candidates.length)candidates=pool.filter(p=>!ids.includes(p.id));
      let kind=category;
      if(kind===-1){
        let mix=[0,0,1,2,3];ids.forEach(id=>{const ix=mix.indexOf(places[id].kind);if(ix>=0)mix.splice(ix,1)});
        kind=pick(mix);
      }
      const byKind=candidates.filter(p=>p.kind===kind);
      if(byKind.length)candidates=byKind;
      const varied=candidates.filter(p=>!ids.some(id=>places[id].code===p.code));
      if(varied.length)candidates=varied;
      ids.push(pick(candidates).id);
    }
  }
  return {ids,index:0,results:[],pin:null};
}
function totalScore(s){return s.results.reduce((sum,r)=>sum+r.points,0)}
function recordGuess(data,places,now=Date.now()){
  const s=data[data.mode];
  if(!s.pin||s.results[s.index])return;
  const id=s.ids[s.index],km=kmBetween(s.pin,places[id].pos);
  const row={id,pin:s.pin,km,points:scoreFor(km),date:now,practice:data.mode==='study',photo:photoSet(data)};
  s.results.push(row);data.total++;
  data.history.push(row);data.history=data.history.slice(-3000);
  data.recent.push(id);data.recent=data.recent.slice(-120);
  scheduleReview(data,id,km,now);
  if(s.results.length===5&&data.mode!=='study')data.best=Math.max(data.best,totalScore(s));
  if(finished(s))keepResult(data,utcDay(now));
  return row;
}
