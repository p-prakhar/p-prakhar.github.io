'use strict';
const $=id=>document.getElementById(id);
const icon=name=>`<svg class="ic" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
// External SVG <use> references can bypass the offline cache in Chromium.
async function loadIcons(){
  const source=await (await fetchOK('icons.svg')).text();
  const sprite=new DOMParser().parseFromString(source,'image/svg+xml').documentElement;
  sprite.setAttribute('width','0');
  sprite.setAttribute('height','0');
  sprite.setAttribute('aria-hidden','true');
  sprite.style.position='absolute';
  document.body.prepend(sprite);
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const number=n=>Math.round(n).toLocaleString('en-US');
const dist=d=>d<1?number(d*1000)+' m':number(d)+' km';
function offsetNote(r){
  if(r.km<=25)return 'Bullseye!';
  const [x,y]=places[r.id].pos;
  const vertical=r.pin[1]-y,horizontal=wrap(r.pin[0]-x)*Math.cos((y+r.pin[1])*rad/2);
  const dir=['N','NE','E','SE','S','SW','W','NW'][(Math.round(Math.atan2(horizontal,vertical)*4/Math.PI)+8)%8];
  return 'Pin was '+dir;
}
const flag=code=>code==='JP'?'<span class="jp" aria-hidden="true"></span>':`<span class="flag" aria-hidden="true">${[...code].map(k=>String.fromCodePoint(127397+k.charCodeAt(0))).join('')}</span>`;
const action=(name,txt,cls='primary')=>`<button class="${cls}" data-action="${name}">${txt}</button>`;
const btn=(name,label,ic)=>`<button class="icon" title="${label}" aria-label="${label}" data-action="${name}">${icon(ic)}</button>`;
const modal=$('modal'),key='terrainstinct.game.v1';
const labels={borders:'Country borders',grid:'Coordinate grid',terrain:'Terrain relief',roads:'Road network',buildings:'3D buildings',sound:'Sound effects'};
function layerOptions(obj){
  const streets=obj.mapMode==='dynamic'&&!stream?.noWorker&&typeof Worker!=='undefined'&&typeof OffscreenCanvas!=='undefined';
  return toggles(['roads'],obj)+(streets?`<div class="buildings" ${obj.roads?'':'hidden'}>${toggles(['buildings'],obj)}</div>`:'')+
    toggles(['borders','terrain','grid'],obj);
}
function refreshRoads(){
  if(!db.settings.roads||atlas.roads)return;
  loadRoads().then(()=>world.schedule()).catch(()=>{
    if(!db.settings.roads)return;
    if(db.settings.mapMode==='dynamic'){toast('Built-in roads unavailable. Online roads are still enabled.');return}
    db.settings.roads=false;
    for(const input of document.querySelectorAll('[data-option="roads"]'))input.checked=false;
    toast('Roads unavailable. Reconnect and try again.');
    save();
  });
}
const toggles=(list,obj)=>list.map(k=>`<label class="switchrow">${labels[k]}<input type="checkbox" role="switch" data-option="${k}" ${obj[k]?'checked':''}></label>`).join('');
let db=initialState(),places=[],countries,world,heatmap,draft,activeDialog,activated=false,installPrompt,toastTimer,ctx,storageFail=false;
const session=()=>db[db.mode],current=()=>places[session().ids[session().index]],result=()=>session().results[session().index];
let stream,hintTimer;
const inspiration='<p class="inspiration">Unlimited practice inspired by <a href="https://pinstinct.tomjwatson.com/" target="_blank" rel="noopener noreferrer">Pinstinct</a>.</p>';
function updateMapChoices(){
  const reason=stream.pauseReason;
  const notice=modal.querySelector('[data-map-pause]');
  if(!notice)return;
  notice.hidden=!reason;
  notice.textContent=reason?reason+'. Dynamic will use the built-in map for now.':'';
  const choice=db.settings.mapMode||(reason?'static':'dynamic');
  for(const option of modal.querySelectorAll('.mapOption')){
    const selected=option.dataset.action===choice;
    option.dataset.suggested=selected;
    const badge=option.querySelector('.mapPick');
    if(badge)badge.hidden=!selected;
  }
}
function updateMapInfo(){
  const active=db.settings.mapMode==='dynamic';
  const reason=stream.pauseReason;
  const roads=active&&stream.parts.some(t=>t.roads);
  const terrain=active&&stream.parts.some(t=>t.terrain);
  $('tileCredits').hidden=!roads&&!terrain;
  $('roadCredits').hidden=!roads;
  $('reliefCredits').hidden=!terrain;
  $('layers').classList.toggle('onlineDetail',roads||terrain);
  $('layers').title='Map layers · '+(active?'Dynamic':'Static')+' · '+stream.status;
  // Leave fast tile hits silent. Show slower work beside the layer control.
  const hint=$('mapHint'),waiting=stream.status.endsWith('…');
  const message=!active?'':reason?reason+' · built-in map':
    stream.status.includes('retrying')?stream.status:waiting?stream.status:'';
  clearTimeout(hintTimer);
  if(!message)hint.hidden=true;
  else{
    const showHint=()=>{if(hint.textContent!==message)hint.textContent=message;hint.hidden=false};
    if(waiting&&hint.hidden)hintTimer=setTimeout(showHint,350);else showHint();
  }
  if(roads&&$('toast').textContent==='Zoom in for more detail')$('toast').hidden=true;
  for(const el of document.querySelectorAll('[data-action="streets"]'))el.hidden=!db.settings.roads||!!reason;
  if(stream.noWorker)for(const el of document.querySelectorAll('.buildings'))el.hidden=true;
  if(modal.open)updateMapChoices();
  for(const el of document.querySelectorAll('[data-map-status]'))el.textContent=stream.status;
}
function chooseMap(){
  const mode=db.settings.mapMode;
  const option=(id,ic,title,detail)=>`<button class="mapOption" data-action="${id}" aria-pressed="${mode===id}">
    <span class="mapMark">${icon(ic)}</span>
    <span><strong>${title}${mode===id?icon('check'):!mode?'<span class="mapPick" hidden>Suggested</span>':''}</strong><small>${detail}</small></span>
    ${icon('chevron-down')}</button>`;
  show('maps','Choose your map',`<p class="note" role="status" data-map-pause hidden></p>
    <div class="mapOptions">
    ${option('dynamic','route','Dynamic','Zoom from highways to streets and buildings. Uses mobile data or Wi-Fi.')}
    ${option('static','cloud-off','Static','Built-in map with optional main roads. Play offline after the first download.')}
    </div>
    <p class="note">Dynamic mode requests visible map areas from OpenFreeMap and AWS.</p>
    <p class="choiceFoot">${icon('layers')}Change anytime in Layers or Settings.</p>
    ${inspiration}`);
  updateMapChoices();
}
function setMapMode(settings,mode){
  if(mode==='dynamic'&&!settings.triedDynamic){
    settings.roads=settings.terrain=true;
    settings.triedDynamic=true;
  }
  settings.mapMode=mode;
}
function applyMapMode(mode){
  setMapMode(db.settings,mode);
  closeModal();syncUI();save();
  if(mode==='dynamic')toast(stream.pauseReason||(world.s<24?'Zoom in for more detail':'Dynamic map enabled'));
}
function terrainCredits(){
  show('sources','Terrain credits',`<p>Shaded relief is calculated from <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer">Mapzen Terrain Tiles on AWS</a>.</p>
    <ul class="sourceList">
      <li>ArcticDEM uses DigitalGlobe imagery with support from the National Science Foundation, awards 1043681, 1559691 and 1542736.</li>
      <li>Australia © Commonwealth of Australia (Geoscience Australia) 2017.</li>
      <li>Austria © offene Daten Österreichs, Digitales Geländemodell (DGM) Österreich.</li>
      <li>Canada includes information under the Open Government Licence – Canada.</li>
      <li>EU-DEM uses EU-funded Copernicus information.</li>
      <li>Global ETOPO1 from NOAA. Global GMTED2010, SRTM and US 3DEP courtesy of the U.S. Geological Survey.</li>
      <li>Mexico, INEGI Continental relief, 2016.</li>
      <li>New Zealand © 2011 Crown copyright, Land Information New Zealand and the New Zealand Government. All rights reserved.</li>
      <li>Norway © Kartverket.</li>
      <li>United Kingdom © Environment Agency copyright and/or database right 2015. All rights reserved.</li>
    </ul>
    <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener noreferrer">Terrain data licenses</a>`);
}

function toast(msg){
  clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,2500);
}
function save(){
  try{localStorage.setItem(key,JSON.stringify(db))}catch{
    if(!storageFail){storageFail=true;toast('Storage unavailable. Progress will only last for this visit.')}
  }
}
function tone(seq){
  if(!db.settings.sound||!window.AudioContext)return;
  try{
    ctx??=new AudioContext();if(ctx.state==='suspended')ctx.resume();
    seq.forEach((f,i)=>{
      const t=ctx.currentTime+i*.085,o=ctx.createOscillator(),g=ctx.createGain();
      o.frequency.value=f;o.type='sine';
      g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(.068,t+.012);g.gain.exponentialRampToValueAtTime(.0001,t+.35);
      o.connect(g);g.connect(ctx.destination);o.start(t);o.stop(t+.36);
    })
  }catch{}
}
function makeRose(){
  const spokes=Array.from({length:36},(_,i)=>`<path d="M50 18v${i%3?2:4}" transform="rotate(${10*i} 50 50)" stroke="#95bace" stroke-width=".8"/>`).join('');
  const points=Array.from({length:8},(_,i)=>`<g transform="rotate(${45*i} 50 50) scale(1)"><path d="M50 50L45 45L50 ${i%2?28:15}Z" fill="${i===0?'#ffcf48':i%2?'#66869a':'#ccdeea'}"/><path d="M50 50L55 45L50 ${i%2?28:15}Z" fill="${i===0?'#bc8722':i%2?'#375469':'#66869a'}"/></g>`).join('');
  $('rose').innerHTML=`<svg aria-hidden="true" viewBox="0 0 100 100"><circle cx="50" cy="50" r="32" stroke="#84a3b8" fill="none" stroke-width=".65"/><circle cx="50" cy="50" r="26" stroke="#6f91ab" fill="none" stroke-width=".5"/>${spokes}${points}<circle cx="50" cy="50" r="4" fill="#0c2132" stroke="#a9c4d9"/><g text-anchor="middle" font-family="Mono" font-size="12" fill="#adcadc"><text x="50" y="11" fill="#ffcf48">N</text><text x="50" y="98">S</text><text x="6" y="54">W</text><text x="94" y="54">E</text></g></svg>`;
}
function syncUI(){
  const {difficulty,category,sound}=db.settings;
  $('modeLabel').textContent=friendMode()?
    (db.mode==='daily'?'Daily':'Challenge')+(session().vs?' · Beat '+number(opponentTotal(session())):''):
    db.mode==='study'?'Review':db.mode==='photos'?'Photos · '+LEVELS[db.settings.photoDifficulty-1]:(CATEGORIES[category]||'Mixed')+' · '+LEVELS[difficulty-1];
  $('mode').title='Game settings · '+$('modeLabel').textContent;
  $('mode').setAttribute('aria-label',$('mode').title);
  $('audio').innerHTML=icon(sound?'volume-2':'volume-x');$('audio').title=sound?'Mute sound':'Turn on sound';$('audio').setAttribute('aria-label',$('audio').title);
  const due=reviewDue(db).length;
  $('reviewCount').hidden=!due;$('reviewCount').textContent=due>99?'99+':due;
  for(const el of document.querySelectorAll('nav button')){
    const active=el.dataset.action===({regular:'play',study:'review',photos:'photos',daily:'daily'})[db.mode];
    el.classList.toggle('active',active);if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
  }
  world.layers=db.settings;world.updateZoomLimit?.();refreshRoads();world.schedule();
}
function showRound(){
  const s=session(),p=current();
  const mystery=photoSet(db)&&!result();
  $('kind').textContent=mystery?'Pin the landmark':'Find the '+KINDS[p.kind].toLowerCase();
  $('name').textContent=mystery?'':p.name;
  $('name').className=(p.name.length>=18?'longer':p.name.length>=9?'long':'')+' pop';
  $('region').innerHTML=mystery?'':flag(p.code)+' '+esc(countries[p.code]);
  renderPostcard();
  $('roundLabel').textContent=({study:'Review',duel:'Duel',daily:'Daily'})[db.mode]||'Round';
  $('round').textContent=s.index+1;$('total').textContent='/ '+s.ids.length;
  $('points').textContent=number(totalScore(s));
  $('steps').innerHTML=s.ids.map((_,i)=>`<span class="${s.results[i]?(s.results[i].km<=250?'hit':'past'):i===s.index?'current':''}"></span>`).join('');
  if(result())world.result(s.pin,p.pos,p.name);
  else world.present(s.pin);
  syncUI();dock();save();
}
function dock(){
  const d=$('dock'),s=session(),r=result();
  if(r){
    const final=s.index===s.ids.length-1;
    d.innerHTML=`<div class="resultInfo pop"><div><strong>${dist(r.km)}</strong><span class="subtext">${offsetNote(r)}</span></div><div><strong class="earned">+${number(r.points)}</strong><span class="subtext">Points</span></div></div>`+action('next',final?'Results':'Next round');
  }else{
    let left=s.pin?`<div class="pindetail">${btn('undo','Remove pin','undo-2')}<span class="pininfo">${coord(s.pin).replace('  ',innerWidth<490?'\n':'  ')}</span></div>`:`<div id="instruction">${icon('mouse-pointer-click')}<span>${matchMedia('(pointer:coarse)').matches||innerWidth<651?'Tap':'Click'} the map to place a pin</span></div>`;
    d.innerHTML=left+action('guess',icon('map-pin')+'Guess');
    d.querySelector('[data-action=guess]').disabled=!s.pin;
  }
}
function setPin(pos){
  if(!activated||result())return;
  if(!pos){toast('Choose a point inside the world map.');return}
  session().pin=pos;world.pin=pos;world.schedule();$('toast').hidden=true;
  const [x,y]=world.locate(pos);
  if(y<Math.min(195,world.h*.26)||y>world.h-95||x<24||x>world.w-24){
    world.defaultView=false;world.moveTo(...pos,Math.max(world.s,world.home*1.25));
  }
  dock();save();tone([650]);
}
function guess(){
  if(result())return;
  if(!session().pin){toast('Place your pin on the map first.');return}
  const row=recordGuess(db,places);
  if(finished(session()))keepResult(db,utcDay(row.date));
  tone(row.km<=25?[523,659,784,1047]:row.km<=250?[523,784,988]:[494,392]);
  showRound();
}
function advance(){
  if(!result())return;
  const s=session();
  if(s.index===s.ids.length-1){resultSummary();return}
  s.index++;s.pin=null;showRound();
}
function closeLayers(){
  const panel=$('layerPanel');
  if(panel.contains(document.activeElement))$('layers').focus({preventScroll:true});
  panel.hidden=true;$('layers').setAttribute('aria-expanded','false');
}
function closeModal(){
  if(activeDialog==='maps')queueMicrotask(checkInvite);
  if(activeDialog==='invite')clearInvite();
  if(activeDialog==='maps'&&!db.settings.mapMode){db.settings.mapMode='static';syncUI();save();toast('Static map selected. Change it in Layers.')}
  modal.close();activeDialog='';if(heatmap){heatmap.observe.disconnect();heatmap=null}}
function show(name,title,html,wide=false){
  if(activeDialog==='invite'&&name!=='invite')clearInvite();
  closeLayers();activeDialog=name;
  if(heatmap){heatmap.observe.disconnect();heatmap=null}
  modal.classList.toggle('wide',wide);$('title').textContent=title;$('inside').innerHTML=html;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
function run(mode='regular',fresh=false){
  closeLayers();
  closeModal();db.mode=mode;
  if(fresh||!db[mode])db[mode]=newSet(db,places,mode==='study',mode==='photos');
  if(!db[mode].ids.length){db[mode]=null;db.mode='regular'}
  showRound();
}
function rows(list,review=false){
  return list.map(r=>{
    const p=places[r.id];
    const when=r.date&&r.showDate?' · '+new Date(r.date).toLocaleDateString('en-GB',{day:'numeric',month:'short'}):'';
    return `<div class="historyRow"><div class="rowRegion">${flag(p.code)}</div><div><b>${esc(p.name)}</b><small>${esc(countries[p.code])}${when}</small></div><div><b class="${r.km<=250?'clean':''}">${review?esc(r.due):number(r.points)+' pts'}</b><small>${r.km!=null?dist(r.km):'Review'}${review&&r.km!=null?' last time':''}</small></div></div>`;
  }).join('');
}
function reviewDialog(){
  const ids=Object.keys(db.review).map(Number).sort((a,b)=>db.review[a].time-db.review[b].time);
  const due=reviewDue(db),study=db.study;
  const resume=study&&study.results.length<study.ids.length;
  const back=db.mode==='study'?action('play','Back to play','secondary'):action('close','Keep playing','secondary');
  if(!ids.length&&!resume){
    show('review','Review',`<div class="empty">${icon('target')}<h3>No misses to review</h3><p>Places you miss by more than 250 km will appear here for another try.</p></div><div class="actions">${back}</div>`);return
  }
  const all=[...new Set([...due,...ids])];
  let list=all.map(id=>{
    const left=db.review[id].time-Date.now();
    return {id,km:db.history.findLast(r=>r.id===id)?.km,due:due.includes(id)?'Due now':left>DAY?'In '+Math.ceil(left/DAY)+' days':left>3600000?'In '+Math.ceil(left/3600000)+' hr':'In '+Math.ceil(left/60000)+' min'};
  });
  show('review','Review',`<p><strong>${due.length} due now</strong> · ${ids.length} in training</p>
  <p class="note">A miss returns after 5 more guesses or 10 minutes. Get within 250 km to space reviews out by 1, 3 and 7 days. Four good recalls retire the place.</p>
  <div id="historyList">${rows(list,true)}</div>
  <div class="actions stick">${back}${action(resume?'resume':'study',resume?'Resume review':due.length?'Review now':'Practice early')}</div>`);
}
function stats(){
  const h=db.history;
  if(!h.length){
    show('stats','Your stats',`<div class="empty">${icon('chart-no-axes-column')}<h3>Your map starts here</h3><p>Make your first guess to start tracking distance, points and accuracy by location.</p></div><div class="actions">${action('close','Play')}</div>`);return
  }
  const mean=number(h.reduce((a,b)=>a+b.points,0)/h.length);
  const hit=Math.round(100*h.filter(i=>i.km<=250).length/h.length);
  show('stats','Your stats',`<div class="metrics"><div><b>${number(db.total)}</b><span>Guesses</span></div><div><b>${mean}</b><span>Avg. points</span></div><div><b>${hit}%</b><span>Within 250 km</span></div></div>
  ${db.scorecards?.length?action('latestCard',icon('share-2')+'Share last result · '+number(totalScore(db.scorecards[0]))+' pts','secondary wfull lastResult'):''}
  ${db.streak?.day>=utcDay()-1?dailyNote(db.streak):''}
  ${pausedChallenge()?action('resumeDuel',icon('play')+'Resume friend challenge','secondary wfull lastResult'):''}
  <h3>Accuracy map</h3>
  <canvas id="heat" role="img" aria-label="Average points by target location. Green is closest, orange is farthest."></canvas>
  <div class="legend"><small style="--clr:#ff775f"><i></i>0–2,999</small><small style="--clr:#ffce47"><i></i>3,000–4,499</small><small style="--clr:#64edba"><i></i>4,500–5,000</small></div>
  <p class="note">Average points per place${h.length>=3000?' over your last 3,000 guesses':''}. ${db.best?'Best set: '+number(db.best)+' / 25,000.':''}</p>
  <h3>Recent guesses</h3>
  <div id="historyList">${rows(h.slice(-20).reverse().map(r=>({...r,showDate:true})))}</div>
  ${h.length>20?action('more','Show earlier guesses','link'):''}
  <p class="note">Progress is saved in this browser. History keeps the last 3,000 guesses.</p>`,true);
  heatmap=new World($('heat'),{heat:h.map(r=>({...r,pos:places[r.id].pos})),layers:{}});
}
function settings(){
  draft={...db.settings};
  const photos=db.mode==='photos';
  const choice=(list,key,offset)=>`<div class="choices" id="${key}">${list.map((x,i)=>`<button data-field="${key}" data-value="${i+offset}" aria-pressed="${draft[key]===i+offset}">${x}</button>`).join('')}</div>`;
  const categories=friendMode()?'<p>The places in this challenge are fixed. Choose a difficulty in Play or Photos.</p>':photos?'':'<h3>Places</h3>'+choice(['Mixed',...CATEGORIES],'category',-1);
  show('settings',photos?'Photo settings':'Game settings',`${categories}
  ${friendMode()?'':'<h3>Difficulty</h3>'+choice(LEVELS,photos?'photoDifficulty':'difficulty',1)}<p id="pool" class="note"></p>
  <h3>Map detail</h3>
  <div class="choices" id="mapSetting">${['dynamic','static'].map(m=>`<button data-map-choice="${m}" aria-pressed="${draft.mapMode===m}">${m==='dynamic'?'Dynamic':'Static'}</button>`).join('')}</div>
  <p class="note" role="status" data-map-pause hidden></p>
  <p class="note">Dynamic loads the viewed area from OpenFreeMap and AWS. Static uses the built-in map.</p>
  <h3>Map & sound</h3><div id="layerSettings">${layerOptions(draft)}</div>${toggles(['sound'],draft)}
  <p id="warning" class="note warn" hidden></p>
  <div class="actions">${action('close','Cancel','secondary')}${action('apply','Save settings')}</div>`);
  updateMapChoices();updateDraft();
}
function changedSet(){
  if(friendMode())return false;
  return db.mode==='photos'?draft.photoDifficulty!==db.settings.photoDifficulty:
    draft.category!==db.settings.category||draft.difficulty!==db.settings.difficulty;
}
function updateDraft(){
  if(friendMode())return;
  const photos=db.mode==='photos',set=photos?db.photos:db.regular;
  const size=photos?photoPool(places,draft.photoDifficulty).length:poolFor(places,draft.category,draft.difficulty).length;
  $('pool').textContent=photos?number(size)+' landmark photos · Tap a picture to see it full size.':number(size)+' places · '+['Familiar names and famous sights.','A mix of well-known and less familiar places.','Includes small towns and remote locations.'][draft.difficulty-1];
  $('warning').hidden=!changedSet()||!(set.results.length||set.pin);
  $('warning').textContent='This starts a new set. Your past guesses stay in Stats.';
  modal.querySelector('[data-action="apply"]').textContent=changedSet()?'New set':'Save settings';
}
function help(){
  const tip=(ic,txt)=>`<div class="hintRow">${icon(ic)}<p>${txt}</p></div>`;
  show('help','How to play',inspiration+tip('map-pin','<strong>Find the place at the top.</strong> Tap or click the map to drop a pin. Tap again to adjust it, then choose <strong>Guess</strong>.')+
    tip('landmark','<strong>Photos</strong> gives you five landmarks with the names and countries hidden. Tap a photo to enlarge it. Switch back to Play to resume your other set.')+
    tip('move','<strong>Drag to pan.</strong> Scroll or use + and − to zoom. In <strong>Layers</strong>, choose Dynamic for streets and terrain. Zoom in to see buildings where mapped. Heights are estimates.')+
    tip('compass','<strong>After a guess, tap the clue</strong> to explore the area. Distances to nearby cities are measured in a straight line.')+
    tip('calendar-days','<strong>Daily</strong> gives everyone the same five places. Finish a set each day to build a streak. A new set arrives at midnight UTC.')+
    tip('share-2','<strong>Challenge a friend.</strong> Use Share before or after a set. A result link lets friends play the same places, then compare scores. Your last 12 sets are remembered here for replies.')+
    tip('target','<strong>Get within 25 km for 5,000 points.</strong> Your pin is yellow. The answer is mint green. Scores decrease with distance.')+
    tip('infinity','<strong>Play as many sets as you like.</strong> Each has five places. Open Review for misses over 250 km, or change categories in Settings.')+
    `<details><summary>Keyboard controls</summary><p>Use the arrow keys to place or move a pin. Hold Shift for larger steps. + and − zoom, 0 resets the view, Enter confirms or advances, and Escape clears your pin.</p></details>
    <details><summary>Install on your phone</summary><p>In Chrome, open the browser menu and choose Install app or Add to Home screen. In Safari, use Share, then Add to Home Screen. Open it online once to cache the map.</p>${installPrompt?action('install','Install TerraInstinct','link'):''}</details>
    <details><summary>Map, photo & data credits</summary><p class="note">Natural Earth geography, populated places and <a href="https://www.naturalearthdata.com/downloads/10m-cultural-vectors/roads/">generalized roads</a>, QGIS world map boundaries and <a href="licenses/basemap.txt">Basemap shaded relief</a>. Dynamic roads and building footprints via <a href="https://openfreemap.org/">OpenFreeMap</a>, <a href="https://openmaptiles.org/">© OpenMapTiles</a> and <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>. <button class="sourceLink" data-action="terrainCredits">Terrain credits</button>. Map features are approximate. Landmark photographs from Wikimedia Commons. See <a href="licenses/photos.html" target="_blank" rel="noopener">all photographers and licenses</a>.</p><p class="note">Icons by <a href="licenses/lucide.txt">Lucide</a>. Type by <a href="licenses/dm-sans.txt">DM Sans</a>, <a href="licenses/space-grotesk.txt">Space Grotesk</a>, <a href="licenses/dm-mono.txt">DM Mono</a> and <a href="licenses/flags.txt">Noto Emoji</a>. QR code generator by <a href="qr/qrcode-LICENSE.txt">Kazuhiko Arase</a>.</p></details>
    <div class="credits"><span>Made by <a href="https://p-prakhar.github.io/">Prakhar Pandey</a></span><a href="https://github.com/p-prakhar/p-prakhar.github.io/tree/jekyll/terra" target="_blank" rel="noopener noreferrer">Source on GitHub</a></div>
    ${action('close','Got it','primary wfull')}`);
}
async function shareGame(){
  const url=document.querySelector('link[rel="canonical"]').href;
  if(navigator.share){
    try{await navigator.share({title:'TerraInstinct',url});return}
    catch(error){if(error.name==='AbortError')return}
  }
  try{
    await navigator.clipboard.writeText(url);
    toast('Game link copied');
  }catch{
    show('share','Share TerraInstinct',`<p>Copy this link to share the game.</p><input id="gameLink" class="shareLink" aria-label="Game link" value="${esc(url)}" readonly>`);
    $('gameLink').select();
  }
}
const actions={
  ...socialActions,
  chooseMap,terrainCredits,
  dynamic:()=>applyMapMode('dynamic'),static:()=>applyMapMode('static'),
  postcard:openPostcard,
  focusPlace:()=>{
    closeModal();
    if(result()){
      world.defaultView=false;
      world.moveTo(...current().pos,Math.max(45,world.fit*12));
    }
  },
  photos:async()=>{
    if(db.mode==='photos')return;
    if(!photoPool(places,db.settings.photoDifficulty).length){
      toast('Loading landmark photos…');
      try{await openAlbum()}catch{toast('Photos unavailable. Reconnect and try again.');return}
      if(modal.open||!$('load').hidden)return;
      $('toast').hidden=true;
    }
    run('photos');
  },
  play:()=>{if(db.mode!=='regular')run();else closeModal()},
  review:reviewDialog,stats,settings,help,close:closeModal,
  audio:()=>{db.settings.sound=!db.settings.sound;syncUI();save();tone([440,660])},
  guess,next:advance,
  undo:()=>{if(result())return;session().pin=world.pin=null;world.schedule();dock();save()},
  streets:()=>{
    closeLayers();
    const point=world.answer||world.pin||[world.lon,world.lat];
    world.defaultView=false;
    world.moveTo(...point,Math.max(world.s,40000));
    $('world').focus({preventScroll:true});
  },
  layers:()=>{
    $('toast').hidden=true;
    const panel=$('layerPanel');
    panel.hidden=!panel.hidden;
    $('layers').setAttribute('aria-expanded',!panel.hidden);
    if(!panel.hidden){
      const mode=db.settings.mapMode==='dynamic'?'Dynamic':'Static';
      panel.innerHTML=`<button class="changeMap" data-action="chooseMap">
        <strong>${mode} map</strong>${icon('chevron-down')}
        <span data-map-status></span></button>`+layerOptions(db.settings)+
        (mode==='Dynamic'?`<button class="streets" data-action="streets">${icon('route')}${result()?'Streets near answer':world.pin?'Streets near pin':'Streets at map center'}</button>`:'');
      updateMapInfo();
    }
  },
  plus:()=>world.zoom(1.75),minus:()=>world.zoom(1/1.75),fit:()=>world.reset(true,true),
  apply:()=>{
    const reset=changedSet();db.settings=draft;
    if(reset)run(db.mode==='photos'?'photos':'regular',true);else{closeModal();syncUI();save()}
  },
  study:()=>run('study',true),resume:()=>run('study'),again:()=>run(db.mode==='photos'?'photos':'regular',true),
  more:()=>{
    const start=$('historyList').children.length,end=Math.min(db.history.length,start+50);
    $('historyList').insertAdjacentHTML('beforeend',rows(db.history.slice(-end,-start).reverse().map(r=>({...r,showDate:true}))));
    if(end>=db.history.length)modal.querySelector('[data-action="more"]').hidden=true;
    $('historyList').children[start]?.scrollIntoView({block:'nearest'});
  },
  install:()=>{if(installPrompt){installPrompt.prompt();installPrompt=null;closeModal()}}
};
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if(e.target===modal){let r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal()}
  if(!b)return;
  if(b.dataset.action==='retry'){location.reload();return}
  if(!activated)return;
  if(b.dataset.mapChoice){
    setMapMode(draft,b.dataset.mapChoice);
    for(const item of b.parentNode.children)item.setAttribute('aria-pressed',item===b);
    $('layerSettings').innerHTML=layerOptions(draft);
    return;
  }
  if(b.dataset.field){
    draft[b.dataset.field]=+b.dataset.value;
    for(const item of b.parentNode.children)item.setAttribute('aria-pressed',item===b);
    updateDraft();return
  }
  if(b.dataset.action==='next'||b.dataset.action==='guess')$('world').focus({preventScroll:true});
  actions[b.dataset.action]?.();
  if(b.id==='layers'&&!e.detail&&!$('layerPanel').hidden)$('layerPanel').querySelector('button').focus();
});
modal.addEventListener('cancel',e=>{e.preventDefault();closeModal()});
document.addEventListener('pointerdown',e=>{
  if($('layerPanel').hidden||e.target.closest('#layerPanel,#layers'))return;
  closeLayers();
  if(e.target===$('world'))e.stopPropagation();
},true);
document.addEventListener('change',e=>{
  const field=e.target.dataset.option;if(!field)return;
  if(field==='roads'){
    const sub=e.target.closest('#layerPanel,#layerSettings')?.querySelector('.buildings');
    if(sub)sub.hidden=!e.target.checked||!!stream.noWorker;
  }
  if(modal.open)draft[field]=e.target.checked;
  else{db.settings[field]=e.target.checked;syncUI();updateMapInfo();save()}
});
document.addEventListener('keydown',e=>{
  if(!activated||modal.open||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.target.closest('input,button,a')&&[' ','Enter'].includes(e.key))return;
  if(e.key!=='Escape'&&e.target.closest('#layerPanel'))return;
  let f;
  if(e.key==='Enter'&&!e.repeat)f=result()?advance:guess;
  if(e.key==='Escape')f=$('layerPanel').hidden?actions.undo:closeLayers;
  if(['+','='].includes(e.key))f=actions.plus;
  if(e.key==='-')f=actions.minus;
  if(e.key==='0')f=actions.fit;
  if(e.key.startsWith('Arrow')&&!result()){
    const [x,y]=session().pin||[world.lon,world.lat],n=e.shiftKey?18:2;
    const dx=(e.key==='ArrowLeft'?-n:e.key==='ArrowRight'?n:0)/world.s;
    const dy=(e.key==='ArrowDown'?-n:e.key==='ArrowUp'?n:0)/world.sy;
    f=()=>setPin([wrap(x+dx),clamp(y+dy,-59,84)]);
  }
  if(f){e.preventDefault();f()}
});
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e});
window.addEventListener('resize',()=>{if(activated)dock()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&activated)syncUI()});
async function start(){
  for(const elem of document.querySelectorAll('[data-icon]'))elem.outerHTML=icon(elem.dataset.icon);
  makeRose();
  const [[c,all]]=await Promise.all([fetchOK('data/places.json').then(r=>r.json()),loadAtlas(),loadIcons()]);
  countries=c;places=all.map(([name,code,x,y,kind,level],id)=>({name,code,id,pos:[x,y],kind,level}));
  try{
    const saved=JSON.parse(localStorage.getItem(key));
    if(saved&&saved.regular?.ids.every(id=>places[id])&&saved[saved.mode])db=saved;
  }catch{}
  db.settings={...baseOptions,...db.settings};
  if(db.mode==='daily'&&finished(db.daily)&&db.daily.day!==utcDay())db.daily=dailySet(places);
  const photos=openAlbum();
  if(db[db.mode]&&photoSet(db)){
    try{await photos}catch{db.mode='regular';toast('Photos unavailable. Your photo set is saved.')}
  }else{
    photos.then(()=>{if(activated&&result())renderPostcard()}).catch(()=>{});
  }
  stream=new MapStream(updateMapInfo);
  world=new World($('world'),{place:setPin,layers:db.settings,stream});
  if(!db.regular)db.regular=newSet(db,places);
  activated=true;$('load').hidden=true;showRound();
  window.addEventListener('hashchange',checkInvite);
  if(!db.settings.mapMode)chooseMap();else checkInvite();
  geometry('detail').then(m=>{atlas.detail=m;world.schedule()}).catch(()=>{});
  document.fonts.ready.then(()=>world.schedule());
  if('serviceWorker' in navigator&&window.isSecureContext&&window.top===window){
    const service=navigator.serviceWorker;
    // Save state on each action. When a release takes over, load its whole shell together.
    let controlled=Boolean(service.controller);
    service.addEventListener('controllerchange',()=>{
      if(controlled)location.reload();
      controlled=true;
    });
    service.register('./sw.js',{scope:'./',updateViaCache:'none'}).then(registration=>{
      let checked=Date.now();
      document.addEventListener('visibilitychange',()=>{
        if(!document.hidden&&Date.now()-checked>3600000){
          checked=Date.now();
          registration.update().catch(()=>{});
        }
      });
    }).catch(()=>{});
  }
}
start().catch(e=>{console.error(e);$('load').innerHTML='The atlas couldn’t load. <button data-action="retry" class="link">Try again</button>'});
