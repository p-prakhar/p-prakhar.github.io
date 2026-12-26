// Browser tests use tiny local fixtures, including a primary road crossing
// a tile diagonally. No request in this suite reaches a tile provider.
const assert=require('node:assert/strict');
const road=Buffer.from("GjZ4AgoOdHJhbnNwb3J0YXRpb24SEBICAAAYAiIICQAACoBAgEAaBWNsYXNzIgkKB3ByaW1hcnk=","base64");

// Ten parallel primary roads, each crossing the full tile.
const dense=Buffer.from("Gn54AgoOdHJhbnNwb3J0YXRpb24SWBICAAAYAiJQCQCABAqAQAAJAIAGCv8/AAkAgAYKgEAACQCABgr/PwAJAIAGCoBAAAkAgAYK/z8ACQCABgqAQAAJAIAGCv8/AAkAgAYKgEAACQCABgr/PwAaBWNsYXNzIgkKB3ByaW1hcnk=","base64");

// A track plus two buildings grouped in one feature, one with a courtyard.
// The shared render_min_height and render_height are 3 m and 38 m.
const block=Buffer.from('GjR4AgoOdHJhbnNwb3J0YXRpb24SEBICAAAYAiIICQAACoBAgEAaBWNsYXNzIgcKBXRyYWNrGnF4AgoIYnVpbGRpbmcSORIEAAABARgDIi8JgBCAEBqAIAAAgCD/HwAPCYAI/xcaAIAQgBAAAP8PDwmAEAAagAQAAIAE/wMADxoNcmVuZGVyX2hlaWdodBoRcmVuZGVyX21pbl9oZWlnaHQiAigmIgIoAw==','base64');

module.exports=async (browser,url)=>{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  const page=await context.newPage(),requests=[],errors=[];
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  const click=s=>page.locator(s).click();
  const ready=()=>page.waitForFunction(()=>!world.moving&&stream.key&&!stream.running.size&&!stream.queue.length&&stream.tiles.length);
  const network=overrides=>page.evaluate(props=>{
    Object.assign(navigator.connection,props);
    navigator.connection.dispatchEvent(new Event("change"));
  },overrides);
  const move=(lon,lat,s)=>page.evaluate(([a,b,k])=>{
    world.defaultView=false;
    world.moveTo(a,b,k,false);
  },[lon,lat,s]);
  let png,fail=false,hold,release,regionalRoads;
  try{
    await page.addInitScript(()=>{
      if(sessionStorage.getItem('noNetworkInfo')){
        Object.defineProperty(navigator,'connection',{value:undefined});
        return;
      }
      // A pessimistic browser hint used to disable Dynamic even on fast tiles.
      Object.defineProperty(navigator,'connection',{value:Object.assign(new EventTarget(),{
        downlink:.35,saveData:false,effectiveType:'2g',rtt:850
      })});
    });
    await page.route('https://**/*',async route=>{
      const target=new URL(route.request().url());
      const terrain=target.hostname==='s3.amazonaws.com';
      requests.push(target);
      if(hold)await hold;
      const streets=regionalRoads??(target.pathname.includes('/latest/14/')?block:road);
      await route.fulfill({body:terrain?png:streets,status:fail?503:200,
        headers:{'Access-Control-Allow-Origin':'*'},contentType:terrain?'image/png':'application/vnd.mapbox-vector-tile'});
    });
    await page.goto(url);
    await page.locator('[data-action="dynamic"]').waitFor();
    const suggested=()=>page.locator('.mapOption[data-suggested=true]').getAttribute('data-action');
    assert.equal(await suggested(),'dynamic');
    assert.doesNotMatch(await page.locator('#inside').innerText(),/Mbps|slow connection|limited bandwidth/i);
    await network({saveData:true});
    assert.equal(await suggested(),'static');
    assert.match(await page.locator('[data-map-pause]').innerText(),/Data Saver/);
    await network({saveData:false});
    assert.equal(await suggested(),'dynamic');
    assert.ok(await page.locator('[data-map-pause]').isHidden());
    const wrapped=await page.evaluate(()=>visibleTiles({w:390,h:844,lon:179.97,lat:36,s:420,sy:504,mid:420})
      .map(t=>t.x===0||t.x===t.n-1));
    assert.ok(wrapped.filter(Boolean).length>=2);
    assert.equal(requests.length,0);
    png=Buffer.from(await page.evaluate(()=>{
      const c=document.createElement('canvas');
      c.width=c.height=256;
      const ctx=c.getContext('2d');
      ctx.fillStyle='rgb(131, 64, 1)';ctx.fillRect(0,0,256,256);
      return c.toDataURL('image/png').split(',')[1];
    }),'base64');
    await click('[data-action="dynamic"]');
    await page.waitForFunction(()=>db.settings.mapMode==='dynamic'&&!!atlas.roads);
    await page.reload();
    await page.locator('#dock [data-action=guess]').waitFor();
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.equal(requests.length,0);
    await move(135.75,35,420);
    await ready();
    const high=await page.evaluate(()=>[stream.requestLimit,stream.tiles[0].z,stream.tiles.length]);
    assert.ok(high[0]===4&&high[1]===9&&high[2]<=18);
    assert.equal(requests.length,high[2]*2);
    assert.ok(await page.evaluate(()=>stream.tiles.every(t=>t.roads.lines[1]&&t.terrain)));
    assert.ok(await page.locator('#tileCredits').isVisible());
    assert.ok(requests.every(r=>['s3.amazonaws.com','tiles.openfreemap.org'].includes(r.hostname)&&!r.search));
    // Freeze the network at a level boundary. The original regression
    // dropped every road between the end of the pinch and the first reply.
    hold=new Promise(done=>release=done);
    await move(135.75,35,840);
    await page.waitForFunction(()=>!world.moving&&stream.running.size>0);
    const coverage=await page.evaluate(()=>({
      wanted:stream.tiles.length,exact:stream.tiles.filter(t=>t.roads).length,
      retained:stream.parts.filter(t=>t.roads?.data.lines[1]&&t.terrain).length,
      previous:stream.parts.every(t=>t.roads.tile.z<stream.tiles[0].z)
    }));
    assert.ok(coverage.previous&&coverage.exact===0&&coverage.retained===coverage.wanted&&coverage.wanted>0);
    assert.ok(await page.locator('#tileCredits').isVisible());
    const started=requests.length;
    await network({effectiveType:'slow-2g',downlink:.05,rtt:2000});
    await move(135.75001,35,840);
    await page.waitForFunction(()=>!world.moving);
    assert.equal(requests.length,started,'network estimate or tiny pan reissued active downloads');
    release();hold=null;
    await ready();
    assert.ok(await page.evaluate(()=>stream.tiles.every(t=>t.roads&&t.terrain)));

    // Two quick zoom presses must accumulate even during an animation.
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>{actions.plus();actions.plus()});
    await page.waitForFunction(()=>Math.abs(world.s-840*1.75**2)<.001&&!world.moving);
    await ready();
    await page.emulateMedia({reducedMotion:'reduce'});

    // At street level the same responses provide paths and footprints.
    await page.locator('#layers').focus();
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('[data-action=chooseMap]').evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Escape');
    assert.ok(await page.locator('#layers').evaluate(el=>el===document.activeElement));
    await click('#layers');
    await click('[data-action=streets]');
    await ready();
    await page.waitForFunction(()=>stream.images.size&&!stream.drawing);
    assert.ok(await page.evaluate(()=>stream.tiles.every(t=>t.z===14&&t.roads.lines[4]&&stream.images.get(t.id)?.count===2)));
    const pixels=await page.evaluate(()=>{
      const {image}=stream.images.get(stream.tiles[0].id);
      const c=new OffscreenCanvas(128,128).getContext('2d');
      c.drawImage(image,0,0,128,128);
      return [40,64,116].map(x=>c.getImageData(x,51,1,1).data[3]);
    });
    assert.deepEqual(pixels,[255,0,255],'expected two roofs and a clear courtyard');
    const closeCount=requests.length;
    await click('#layers');
    await click('[data-option=buildings]');
    await click('#layers');
    assert.equal(requests.length,closeCount);
    assert.ok(await page.evaluate(()=>!db.settings.buildings&&!session().pin));
    hold=new Promise(done=>release=done);
    await move(135.75,35,6500);
    await page.waitForFunction(()=>!world.moving&&stream.running.size>0);
    assert.ok(await page.evaluate(()=>stream.tiles[0].z===13&&stream.parts.some(t=>t.roads?.tile.z===14)),
      'zooming out should retain available child tiles');
    release();hold=null;
    await ready();
    await move(135.75,35,420);
    await ready();
    await network({effectiveType:'3g',downlink:1.4});
    // Delay a sequence of replies. Only the request limit should change.
    const limits=await page.evaluate(()=>{
      const result=[];
      for(const ms of [100,2400,2400,2400,2400,80,80]){
        stream.recordDownload(ms);
        world.draw();
        result.push(stream.requestLimit);
      }
      return result;
    });
    assert.deepEqual(limits,[4,4,4,4,2,2,4]);
    assert.ok(await page.evaluate(z=>stream.tiles[0].z===z&&stream.status==='High detail',high[1]));
    const count=requests.length;
    await network({saveData:true});
    await page.waitForFunction(()=>stream.status.includes('Data Saver'));
    await move(42,12,420);
    await page.waitForTimeout(620);
    assert.equal(requests.length,count);
    assert.ok(await page.locator('#tileCredits').isHidden());
    await network({saveData:false,downlink:.3,effectiveType:'2g'});
    await ready();
    assert.ok(requests.length>count);
    assert.ok(await page.evaluate(()=>stream.tiles.every(t=>t.roads&&t.terrain)));
    const resumed=requests.length;
    await context.setOffline(true);
    await page.waitForFunction(()=>stream.status.includes('Offline'));
    await move(-47,-23,420);
    await page.waitForFunction(()=>!world.moving);
    await network({downlink:7,effectiveType:'4g'});
    assert.equal(requests.length,resumed);
    fail=true;
    await context.setOffline(false);
    await page.waitForFunction(()=>stream.status.includes('retrying')&&!stream.running.size);
    assert.ok(requests.length>resumed&&requests.length<=resumed+6);
    await click('#world');
    const pin=await page.locator('.pininfo').textContent();
    await click('#layers');
    await click('[data-action=chooseMap]');
    await click('[data-action=static]');
    const after=requests.length;
    await move(-1,51,120);
    await page.waitForTimeout(650);
    assert.equal(requests.length,after);
    assert.equal(await page.locator('.pininfo').textContent(),pin);
    await click('header [data-action=settings]');
    assert.equal(await page.locator('[data-map-choice=static]').getAttribute('aria-pressed'),'true');
    await click('[data-map-choice=dynamic]');
    await click('.dialogHead [data-action=close]');
    assert.equal(await page.evaluate(()=>db.settings.mapMode),'static');
    await click('#dock [data-action=guess]');
    await page.locator('#dock [data-action=next]').waitFor();
    // A browser without the Network Information API must also get full detail.
    fail=false;
    await page.evaluate(()=>sessionStorage.setItem('noNetworkInfo','1'));
    await page.reload();
    await page.locator('#dock [data-action=next]').waitFor();
    await click('#layers');
    await click('[data-action=chooseMap]');
    await click('[data-action=dynamic]');
    await move(135.75,35,420);
    await ready();
    assert.ok(await page.evaluate(z=>!navigator.connection&&stream.tiles[0].z===z&&stream.tiles.every(t=>t.roads&&t.terrain),high[1]));
    // A successful tile response used to erase all atlas roads underneath it.
    // Reproduce the handoff over Lake Chad with sparse and empty tiles.
    await page.evaluate(()=>{db.settings.terrain=false;syncUI()});
    const empty=Buffer.alloc(0); // A valid tile with no road layer.
    for(const [s,fixture] of [[28,road],[45,empty],[80,road],[240,empty]]){
      regionalRoads=fixture;
      await move(16.5,15.5,s);
      await ready();
      assert.ok(await page.evaluate(hasRoad=>stream.tiles.every(t=>t.roads&&
        Math.abs(t.roads.roadLength-(hasRoad?Math.SQRT2:0))<.001),fixture===road));
      const {built,current,retained}=await page.evaluate(roadCoverage);
      assert.ok(built>500&&retained>.98, 'Lost regional routes at '+s+': '+retained);
      if(s===28)assert.ok(current>built,'No online roads added');
    }
    // At the same zoom, a dense replacement should not draw duplicate routes.
    regionalRoads=dense;
    await move(8,49,240);
    await ready();
    assert.ok(await page.evaluate(()=>stream.tiles.every(t=>t.roads?.roadLength===10)));
    const detail=await page.evaluate(roadCoverage);
    assert.ok(detail.built>500&&detail.current>500&&detail.retained<.2);
    console.log('TerraInstinct sparse, empty and dense regional tile checks passed');
    assert.deepEqual(errors,[]);
    console.log('TerraInstinct full detail on low estimates, adaptive requests, Save-Data, offline switch, provider outage and static recovery passed');
  }finally{release?.();await context.close()}
};

// Compare the rendered layers at the same camera, counting pixels above
// 25% opacity to ignore faint antialiasing around the road edges.
function roadCoverage(){
  const {w,h,lon,lat,s,sy,mid}=world,x=w/2-lon*s,y=mid+lat*sy;
  const draw=online=>{
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const c=canvas.getContext('2d');
    c.setTransform(s,0,0,sy,x,y);
    const atlasRoads=()=>world.paintRoads(c,s,x,y);
    if(online)stream.roads(c,s,atlasRoads);else atlasRoads();
    return c.getImageData(0,0,w,h).data;
  };
  const a=draw(false),b=draw(true);
  let overlap=0,built=0,current=0;
  for(let i=3;i<a.length;i+=4){
    if(b[i]>64)current++;
    if(a[i]<=64)continue;
    built++;
    if(b[i]>64)overlap++;
  }
  return {built,current,retained:overlap/built};
}
module.exports.roadCoverage=roadCoverage;
