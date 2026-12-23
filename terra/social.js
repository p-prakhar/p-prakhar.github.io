'use strict';
const homeLink=()=>document.querySelector('link[rel="canonical"]').href;
const challengeLink=s=>homeLink()+challengeHash(s);
const friendMode=()=>db.mode==='duel'||db.mode==='daily';
const pausedChallenge=()=>db.duel&&!finished(db.duel)&&db.mode!=='duel';
const sameSet=(a,b)=>a&&b&&setKey(a)===setKey(b);
const playLabel=s=>s.ids.length===1?'one place':s.ids.length+(s.quiz?' photos':' places');
let sharing,invitation,cardFile;

function shareStatus(message,manual=''){
  const feedback=$('shareStatus');
  if(!feedback){toast(message);return}
  feedback.textContent=message;
  if(manual){
    const input=document.createElement('textarea');
    input.className='shareLink';input.readOnly=true;input.rows=4;input.value=manual;
    input.setAttribute('aria-label','Text to copy');feedback.append(input);input.select();
  }
}
async function copyShare(text,success){
  try{await navigator.clipboard.writeText(text);shareStatus(success)}
  catch{shareStatus('Select and copy the text below.',text)}
}
async function sendShare(s){
  const link=challengeLink(s),words=shareWords(s);
  if(navigator.share){
    try{await navigator.share({title:'TerraInstinct',text:words,url:link});return}
    catch(error){if(error.name==='AbortError')return}
  }
  await copyShare(words+'\n'+link,finished(s)?'Score and challenge link copied':'Challenge copied');
}
function shareTools(s){
  const done=finished(s);
  const message=encodeURIComponent(shareWords(s)+'\n'+challengeLink(s));
  return `<div class="shareTools">
    ${action('sendScore',icon('share-2')+(done?'Share result':'Invite friends'),'primary')}
    <a class="whatsapp" href="https://wa.me/?text=${message}" target="_blank" rel="noopener noreferrer" aria-label="Share on WhatsApp">WhatsApp</a>
    ${action('copyChallenge',icon('copy')+'Copy link','textAction')}
    ${done?action('makeCard',icon('download')+'Scorecard','textAction'):''}
  </div><div id="shareStatus" role="status"></div>`;
}
function comparison(s){
  if(!s.vs)return '';
  const gap=totalScore(s)-opponentTotal(s);
  const words=gap===0?'A tie!':(gap>0?'You won by ':'You lost by ')+number(Math.abs(gap))+(Math.abs(gap)===1?' point':' points');
  const scoreLine=(title,line)=>`<div><small>${title}</small>${line.map(n=>`<b style="color:${scoreColor(n)}">${number(n)}</b>`).join('')}</div>`;
  return `<div class="versus"><strong>${words}</strong><small>Friend · ${number(opponentTotal(s))} pts</small>
    ${scoreLine('You',pointsOf(s))}${scoreLine('Friend',s.vs)}</div>`;
}
function shareHub(){
  const s=scoreSnapshot(db);
  if(finished(s)){resultSummary();return}
  sharing=s;
  const last=db.scorecards?.[0];
  const item=(go,ic,label,detail)=>action(go,icon(ic)+`<span><strong>${label}</strong><small>${detail}</small></span>`,'shareItem');
  show('shareHub','Challenge a friend',`<p>Send the same ${playLabel(s)} to your friends. Compare scores when they share back.</p>
    ${shareTools(s)}
    ${last?item('latestCard','trophy','Share last result',setTitle(last)+' · '+number(totalScore(last))+' points'):''}
    ${pausedChallenge()?item('resumeDuel','play','Resume challenge',db.duel.results.length+' of '+db.duel.ids.length+' played'):''}
    ${item('shareHome','globe','Share the game','Send a link to unlimited play')}`);
}
function showCard(s){
  sharing=s;cardFile=null;
  show('card','Share scorecard',`<div class="cardWrap">
    <canvas id="shareCard" role="img" aria-label="TerraInstinct · ${setTitle(s)} · ${number(totalScore(s))} points. Scan to play." hidden></canvas>
    <p id="cardWait">Preparing your scorecard…</p></div>
    <div class="actions" id="cardActions" hidden>
      ${action('saveCard',icon('download')+'Save PNG','secondary')}
      ${action('sendCard',icon('share-2')+'Share image')}
    </div>
    <div id="shareStatus" role="status"></div>
    <div class="cardLinks">${action('copyChallenge',icon('copy')+'Copy link','textAction')}
    ${action('sendScore',icon('share-2')+'Share result','textAction')}</div>`);
  const canvas=$('shareCard');
  drawScorecard(canvas,s,challengeLink(s)).then(blob=>{
    if(canvas!==$('shareCard'))return;
    cardFile=new File([blob],'TerraInstinct-'+totalScore(s)+'.png',{type:'image/png'});
    $('cardWait').hidden=true;canvas.hidden=false;$('cardActions').hidden=false;
    $('cardActions').querySelector('[data-action=sendCard]').hidden=
      !(navigator.share&&navigator.canShare?.({files:[cardFile]}));
  }).catch(()=>{
    if(canvas===$('shareCard'))$('cardWait').textContent='The image couldn’t load. You can still share the result link.';
  });
}
function saveCard(){
  if(!cardFile)return;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(cardFile);a.download=cardFile.name;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
async function sendCard(){
  if(!cardFile)return;
  try{await navigator.share({files:[cardFile],title:'TerraInstinct'})}
  catch(error){if(error.name!=='AbortError')shareStatus('Save the PNG to share it as a photo.')}
}
function dailyNote(s){
  if(!s.day)return '';
  const streak=db.streak?.day===s.day?' · '+db.streak.count+' day'+(db.streak.count===1?'':'s')+' in a row':'';
  return `<div class="dailyNote">${icon('calendar-days')}${dayLabel(s.day)}${streak}</div>`;
}
function playDaily(){
  const day=utcDay();
  if(db.daily?.day!==day)db.daily=dailySet(places,day);
  run('daily');
  if(finished(db.daily))resultSummary();
  else if(!db.daily.results.length)toast('Same five places for everyone · New set at 00:00 UTC');
}
function resultSummary(){
  const s=session(),review=db.mode==='study',duel=db.mode==='duel',daily=db.mode==='daily';
  const hits=s.results.filter(r=>r.km<=250).length;
  sharing=scoreSnapshot(db);
  const title=daily?'Daily complete':duel?'Challenge complete':review?'Review complete':'Set complete';
  const links=review?action('play','Back to play'):duel||daily?
    action('play','Back to play','secondary')+action('newMatch','New challenge'):
    action('review','Review misses','secondary')+action('again','Play again');
  show('summary',title,`<div class="summaryHero finish">${dailyNote(s)}
    <b class="totalValue">${number(totalScore(s))} <span>/ ${number(5000*s.ids.length)}</span></b>
    <p>${hits} of ${s.ids.length} within 250 km</p></div>
    ${comparison(s)}${shareTools(sharing)}
    ${rows(s.results)}
    <div class="actions stick">${links}</div>`);
}
function newMatch(){
  if(pausedChallenge()&&(db.duel.pin||db.duel.results.length)){
    show('replace','Unfinished challenge','<p>You have a friend challenge in progress. Starting a new one will replace it.</p><div class="actions">'+action('resumeDuel','Resume','secondary')+action('freshMatch','Start new')+'</div>');
    return;
  }
  freshMatch();
}
async function resumeDuel(){
  if(db.duel.quiz){
    try{await openAlbum()}catch{
      closeModal();toast('Photos unavailable. Reconnect and try again.');return;
    }
  }
  run('duel');
}
function freshMatch(){
  const next=newSet(db,places,false,!!session().quiz);
  next.quiz=!!session().quiz;
  db.duel=next;run('duel');shareHub();
}

// Keep incoming games separate from Play, Photos and Review. If friends send
// back a result for a saved set, compare immediately without another attempt.
function checkInvite(){
  if(!activated||activeDialog==='maps')return;
  const hash=location.hash;
  if(!hash||!(hash==='#daily'||hash.startsWith('#v')))return;
  const incoming=readChallenge(hash,places);
  if(!incoming){
    history.replaceState(null,'',location.pathname+location.search);
    toast('This challenge link is invalid or outdated.');return;
  }
  if(hash==='#daily'){
    history.replaceState(null,'',location.pathname+location.search);
    playDaily();return;
  }
  invitation=incoming;
  const saved=[db.daily,db.duel,...(db.scorecards||[]),scoreSnapshot(db)]
    .find(r=>sameSet(r,incoming)&&finished(r));
  if(saved){
    sharing={...saved,vs:incoming.vs};
    show('invite',incoming.vs?'Score comparison':'Already played',`<div class="summaryHero finish">${dailyNote(saved)}
      <b class="totalValue">${number(totalScore(saved))} <span>/ ${number(5000*saved.ids.length)}</span></b>
      <p>Your result · ${setTitle(saved)}</p></div>
      ${comparison(sharing)}${shareTools(sharing)}
      ${action('close','Back to the map','secondary wfull')}`);
    return;
  }
  const currentDaily=incoming.day===utcDay(),existing=currentDaily?db.daily:db.duel;
  const resume=sameSet(existing,incoming);
  const replace=!currentDaily&&!resume&&existing&&!finished(existing)&&(existing.pin||existing.results.length);
  const target=incoming.vs&&opponentTotal(incoming);
  const label=incoming.vs?(target===5000*incoming.ids.length?'Match this score':'Score to beat'):'Play together';
  show('invite','Friend challenge',`<div class="inviteIntro">
    ${icon('flag')}<small>${label}</small><strong>${incoming.vs?number(target)+' pts':setTitle(incoming)}</strong>
    <p>${incoming.day?'Daily · '+dayLabel(incoming.day)+' · ':''}${incoming.quiz?'Guess the landmarks from photos.':'Drop a pin for each place.'}</p>
    <div class="pinTrack">${incoming.ids.map((_,i)=>`<b>${i+1}</b>`).join('')}</div>
    <p class="note">${replace?'This replaces your unfinished friend challenge. ':''}Your regular and photo games stay saved.</p>
    <div id="inviteNotice" role="status"></div>
    <div class="actions">${action('close','Maybe later','secondary')}${action('acceptInvite',resume?'Resume':'Play now')}</div></div>`);
}
async function acceptInvite(){
  const incoming=invitation;
  if(!incoming)return;
  if(incoming.quiz){
    try{await openAlbum()}catch{
      if($('inviteNotice'))$('inviteNotice').textContent='Couldn’t load the photos. Reconnect and try again.';
      return;
    }
    if(activeDialog!=='invite'||invitation!==incoming)return;
  }
  const mode=incoming.day===utcDay()?'daily':'duel';
  if(!sameSet(db[mode],incoming))db[mode]=incoming;
  else if(incoming.vs)db[mode].vs=incoming.vs;
  run(mode);
}
function clearInvite(){
  invitation=null;
  if(location.hash.startsWith('#v'))history.replaceState(null,'',location.pathname+location.search);
}
const socialActions={
  share:shareHub,shareHome:()=>{closeModal();shareGame()},
  daily:playDaily,acceptInvite,resumeDuel,newMatch,freshMatch,
  sendScore:()=>sendShare(sharing),makeCard:()=>showCard(sharing),
  copyChallenge:()=>copyShare(challengeLink(sharing),'Challenge link copied'),
  latestCard:()=>showCard(db.scorecards[0]),saveCard,sendCard
};
