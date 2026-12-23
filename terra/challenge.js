'use strict';
// UTC keeps the daily set identical across time zones. Version 1 uses the
// original 6,884 entries in their saved-game order. Append new IDs at the end.
const utcDay=(now=Date.now())=>Math.floor(now/DAY);
function dailySet(all,day=utcDay()){
  let seed=Math.imul(day,2654435761)>>>0;
  const ids=[],seen=new Set();
  for(const [kind,level] of [[0,1],[1,2],[3,2],[0,2],[2,2]]){
    const options=all.filter(p=>p.id<6884&&p.kind===kind&&p.level<=level&&!seen.has(p.code));
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    const chosen=options[Math.floor(options.length*seed/4294967296)];
    seen.add(chosen.code);
    ids.push(chosen.id);
  }
  return {ids,day,index:0,results:[],pin:null};
}
const finished=s=>!!s&&s.results.length===s.ids.length;
const photoSet=(data)=>data.mode==='photos'||!!data[data.mode]?.quiz;
const pointsOf=s=>s.results.map(r=>r.points);
const three=n=>n.toString(36).padStart(3,'0');
function setKey(s){
  if(s.day)return 'd'+s.day.toString(36);
  return (s.quiz?'p':'m')+s.ids.map(three).join('');
}
// A fragment travels with the invitation, without being sent to Pages.
// Only the game type, question IDs (or UTC day) and optional scores belong
// here. Friends can edit these values. They are never local score records.
function challengeHash(s,withScore=finished(s)){
  return '#v1'+setKey(s)+(withScore?'.'+pointsOf(s).map(three).join(''):'');
}
function readChallenge(hash,all,today=utcDay()){
  if(hash==='#daily')return dailySet(all,today);
  if(hash.length>36)return null;
  const match=/^#v1([mpd])([a-z0-9]{3,15})(?:\.([a-z0-9]{3,15}))?$/.exec(hash);
  if(!match)return null;
  const [,type,body,scores]=match;
  const unpack=str=>str.match(/.{3}/g).map(n=>parseInt(n,36));
  let s;
  if(type==='d'){
    const day=parseInt(body,36);
    if(day<20000||day>today||body!==day.toString(36))return null;
    s=dailySet(all,day);
  }else{
    if(body.length%3)return null;
    const ids=unpack(body),quiz=type==='p';
    if(new Set(ids).size!==ids.length||ids.some(id=>!all[id]||(quiz&&all[id].kind!==1)))return null;
    s={ids,quiz,index:0,pin:null,results:[]};
  }
  if(scores){
    if(scores.length!==3*s.ids.length)return null;
    s.vs=unpack(scores);
    if(s.vs.some(n=>n>5000))return null;
  }
  return s;
}
function scoreSnapshot(data){
  const s=data[data.mode];
  const streak=s.day&&s.day===data.streak?.day?data.streak.count:undefined;
  return {ids:s.ids.slice(),day:s.day,streak,quiz:photoSet(data),
    results:s.results.map(({points,km})=>({points,km}))};
}
function keepResult(data,day=utcDay()){
  const s=scoreSnapshot(data);
  if(!finished(s))return;
  if(s.day===day&&data.streak?.day!==day){
    const count=data.streak?.day===day-1?data.streak.count+1:1;
    data.streak={day,count};s.streak=count;
  }
  const recent=data.scorecards||[];
  data.scorecards=[s,...recent.filter(r=>setKey(r)!==setKey(s))].slice(0,12);
}
const opponentTotal=s=>s.vs.reduce((a,b)=>a+b,0);
const scoreColor=n=>n>=4500?'#68e4bd':n>=3000?'#ffcf48':'#ff9075';
const scoreBlocks=s=>pointsOf(s).map(n=>n===5000?'🎯':n>=4500?'🟩':n>=3000?'🟨':'🟥').join('');
const dayLabel=day=>new Date(day*DAY).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:'UTC'})+' UTC';
const setTitle=s=>s.day?'Daily · '+dayLabel(s.day):s.quiz?'Landmark photos':s.ids.length+' '+(s.ids.length===1?'place':'places');
const dare=s=>totalScore(s)===5000*s.ids.length?'Can you match a perfect score?':'Can you beat my score?';
function shareWords(s){
  const title='TerraInstinct · '+setTitle(s)+(s.streak>1?' · '+s.streak+' day streak':'');
  if(!finished(s))return title+'\n'+(s.ids.length===1?'One pin each. Who gets closer?':'Same places. Who gets closer?');
  return title+'\n'+scoreBlocks(s)+'  '+number(totalScore(s))+' / '+number(5000*s.ids.length)+'\n'+dare(s);
}
