'use strict';
// Photos are local, separately credited WebP files in one offline download.
// Keep a single object URL per photo for the lifetime of this page.
let albumRequest;
function openAlbum(){
  if(!albumRequest){
    albumRequest=Promise.all([
      fetchOK('data/postcards.json').then(r=>r.json()),
      fetchOK('data/photos.bin').then(r=>r.arrayBuffer())
    ]).then(([records,bytes])=>{
      const photos=new Map();
      for(const record of records){
        const {name,offset,length}=record;
        if(!Number.isInteger(offset)||!Number.isInteger(length)||length<1||offset<0||offset+length>bytes.byteLength)throw Error('Bad photograph');
        const blob=new Blob([new Uint8Array(bytes,offset,length)],{type:'image/webp'});
        photos.set(name,{...record,src:URL.createObjectURL(blob)});
      }
      if(places.some(p=>p.kind===1&&!photos.has(p.name)))throw Error('Incomplete album');
      for(const p of places)if(p.kind===1)p.photo=photos.get(p.name);
      if(db.photos&&!db.photos.ids.every(id=>places[id]?.photo)){
        db.photos=null;
        if(db.mode==='photos')db.mode='regular';
      }
    }).catch(error=>{albumRequest=null;throw error});
  }
  return albumRequest;
}

// Use a familiar city as a reference for the next attempt. Prefer an anchor
// in the same country, but keep island and border locations useful too.
function referencePoint(p,all){
  if(p.anchor)return p.anchor;
  let best=null,score=Infinity;
  for(const city of all){
    if(city.kind!==0||city.id===p.id||city.name===p.name)continue;
    const km=kmBetween(city.pos,p.pos);
    if(km<1)continue;
    const cost=km+(city.level===1?0:city.level===2?145:360)+(city.code===p.code?0:240);
    if(cost>=score)continue;
    score=cost;best={city,km};
  }
  const {city,km}=best;
  const [x,y]=city.pos,lat=p.pos[1]*rad,dl=wrap(p.pos[0]-x)*rad;
  const east=Math.sin(dl)*Math.cos(lat);
  const north=Math.cos(y*rad)*Math.sin(lat)-Math.sin(y*rad)*Math.cos(lat)*Math.cos(dl);
  const direction=['N','NE','E','SE','S','SW','W','NW'][(Math.round(Math.atan2(east,north)*4/Math.PI)+8)%8];
  const name=city.name+(city.code===p.code?'':', '+countries[city.code]);
  return p.anchor=km<12?'Near '+name:dist(km)+' '+direction+' of '+name;
}

function nearbyPhoto(p){
  if(p.kind===1)return p.photo;
  if(p.kind!==0)return;
  let radius=32,photo;
  for(const landmark of places){
    if(!landmark.photo||landmark.code!==p.code)continue;
    const distance=kmBetween(p.pos,landmark.pos);
    if(distance<radius){radius=distance;photo=landmark.photo}
  }
  return photo;
}

function renderPostcard(){
  const p=current(),card=$('postcard'),answered=!!result();
  const quiz=db.mode==='photos'&&!answered;
  $('question').classList.toggle('picture',quiz);
  $('question').classList.toggle('answered',answered);
  card.hidden=!(answered||quiz);
  card.innerHTML='';
  if(card.hidden)return;
  const photo=nearbyPhoto(p);
  const expand=icon('maximize-2');
  if(quiz){
    card.setAttribute('aria-label','Enlarge the mystery landmark photo');
    card.innerHTML=`<img src="${photo.src}" alt="">${expand}`;
    return;
  }
  const clue=p.kind===1&&photo?photo.cue:referencePoint(p,places);
  const label=photo&&p.kind===0?`<b>${esc(photo.name)}</b>`:'';
  card.setAttribute('aria-label',`${label?photo.name+'. ':''}${clue}. Open place details`);
  const thumbnail=photo?`<img src="${photo.src}" alt="">`:icon('compass');
  card.innerHTML=`${thumbnail}<span>${label}${esc(clue)}</span>${expand}`;
}

function openPostcard(){
  const p=current(),photo=nearbyPhoto(p),quiz=db.mode==='photos'&&!result();
  const link=(href,label)=>`<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  const figure=photo?`<figure class="photoFrame">
    <img class="photoLarge" src="${photo.src}" alt="${quiz?'Mystery landmark':esc(photo.name)}">
    <figcaption>${link(photo.source,quiz?'Photo':photo.name)} · <bdi>${esc(photo.author)}</bdi> · ${link(photo.licenseUrl,photo.license)} · Resized to WebP</figcaption>
    </figure>`:'';
  if(quiz){
    show('photo','Where is this landmark?',`${figure}
      <p class="note">Pin its location on the map. The name and country appear after your guess.</p>
      ${action('close','Back to the map','primary wfull')}`,true);
    return;
  }
  if(!result())return;
  const photoDetails=photo?`${figure}<p class="memory">${esc(photo.cue)}</p>`:'';
  show('postcard',p.name,`${photoDetails}
    <div class="anchor">${flag(p.code)} <span>${esc(countries[p.code])} · ${esc(referencePoint(p,places))}</span></div>
    <p class="note coords">${coord(p.pos)}</p>
    <div class="actions">${action('close','Close','secondary')}${action('focusPlace',icon('zoom-in')+'Zoom to place')}</div>`,true);
}
