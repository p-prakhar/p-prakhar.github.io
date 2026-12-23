// Browser tests use tiny local fixtures, including a primary road crossing
// a tile diagonally. No request in this suite reaches a tile provider.
const assert=require('node:assert/strict');
const road=Buffer.from("GjZ4AgoOdHJhbnNwb3J0YXRpb24SEBICAAAYAiIICQAACoBAgEAaBWNsYXNzIgkKB3ByaW1hcnk=","base64");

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
  let png,fail=false;
  try{
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'connection',{value:Object.assign(new EventTarget(),{downlink:8.6,saveData:false,effectiveType:'4g'})});
    });
    await page.route('https://**/*',async route=>{
      const target=new URL(route.request().url());
      const terrain=target.hostname==='s3.amazonaws.com';
      requests.push(target);
      await route.fulfill({body:terrain?png:road,status:fail?503:200,
        headers:{'Access-Control-Allow-Origin':'*'},contentType:terrain?'image/png':'application/vnd.mapbox-vector-tile'});
    });
    await page.goto(url);
    await page.locator('[data-action="dynamic"]').waitFor();
    const policies=await page.evaluate(()=>[
      mapConnection(undefined,true).quality, mapConnection(undefined,true,6).quality,
      mapConnection({downlink:10,saveData:true},true).quality,
      mapConnection({downlink:8},false).quality,
      mapConnection({downlink:8,rtt:800},true).quality
    ]);
    assert.deepEqual(policies,[1,2,0,0,1]);
    const wrapped=await page.evaluate(()=>visibleTiles({w:390,h:844,lon:179.97,lat:36,s:420,sy:504,mid:420},2)
      .map(t=>t.x===0||t.x===t.n-1));
    assert.ok(wrapped.filter(Boolean).length>=2);
    assert.match(await page.locator('[data-speed]').textContent(),/8.6 Mbps/);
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
    const high=await page.evaluate(()=>[stream.quality,stream.tiles[0].z,stream.tiles.length]);
    assert.ok(high[0]===2&&high[2]<=18);
    assert.equal(requests.length,high[2]*2);
    assert.ok(await page.evaluate(()=>stream.tiles.every(t=>t.roads.lines[1]&&t.terrain)));
    assert.ok(await page.locator('#tileCredits').isVisible());
    assert.ok(requests.every(r=>['s3.amazonaws.com','tiles.openfreemap.org'].includes(r.hostname)&&!r.search));
    await network({effectiveType:'3g',downlink:1.4});
    await ready();
    assert.ok(await page.evaluate(z=>stream.quality===1&&stream.tiles.length<=9&&stream.tiles[0].z<z,high[1]));
    const count=requests.length;
    await network({saveData:true});
    await page.waitForFunction(()=>stream.status.includes('Data Saver'));
    await move(42,12,420);
    await page.waitForTimeout(620);
    assert.equal(requests.length,count);
    assert.ok(await page.locator('#tileCredits').isHidden());
    await network({saveData:false,downlink:.3,effectiveType:'2g'});
    await page.waitForFunction(()=>stream.status.includes('Slow'));
    assert.equal(requests.length,count);
    await context.setOffline(true);
    await page.waitForFunction(()=>stream.status.includes('Offline'));
    await network({downlink:7,effectiveType:'4g'});
    assert.equal(requests.length,count);
    fail=true;
    await context.setOffline(false);
    await page.waitForFunction(()=>stream.status.includes('retrying')&&!stream.running.size);
    assert.ok(requests.length>count&&requests.length<=count+6);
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
    assert.deepEqual(errors,[]);
    console.log('TerraInstinct dynamic mode, bandwidth change, Save-Data, offline switch, provider outage and static recovery passed');
  }finally{await context.close()}
};
