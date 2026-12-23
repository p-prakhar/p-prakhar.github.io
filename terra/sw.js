const VERSION='terra-instinct-pages-v4';
const files=['./','index.html','style.css','brand.svg','icons.svg','game.js','map.js','tiles.js','detail.js','postcards.js','challenge.js','card.js','social.js','qr/qrcode.js','app.js','manifest.webmanifest','icon-192.png','icon-512.png','fonts/DMSans_400Regular.ttf','fonts/DMSans_700Bold.ttf','fonts/DMMono_400Regular.ttf','fonts/SpaceGrotesk_700Bold.ttf','fonts/Flags.ttf','data/shelf.webp','data/terrain.webp','data/overview.bin','data/detail.bin','data/places.json','data/roads.bin','data/postcards.json','data/photos.bin','licenses/photos.html'];
const allow=new Set(files.map(path=>new URL(path,self.registration.scope).href));
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(VERSION);
  await Promise.all([...allow].map(async url=>{
    const res=await fetch(url,{cache:'reload'});
    if(!res.ok||res.redirected)throw Error('Unable to cache game');
    await cache.put(url,res);
  }));
  await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const id of await caches.keys())if(id.startsWith('terra-instinct-pages-')&&id!==VERSION)await caches.delete(id);
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  if(e.request.method!=='GET')return;
  let url=new URL(e.request.url);url.search='';
  if(!allow.has(url.href))return;
  e.respondWith((async()=>{
    const cache=await caches.open(VERSION);
    // Serve the shell and scripts from the same release, including offline launches.
    return (await cache.match(url.href))||fetch(e.request);
  })());
});
