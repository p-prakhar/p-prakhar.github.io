// Opt-in smoke test with the real providers. Run with TERRA_LIVE_MAP=1.
// The ordinary PR suite stays deterministic and never needs outside tile servers.
const assert=require("node:assert/strict");
module.exports=async (browser,url)=>{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:"reduce"});
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  page.on("requestfailed",req=>console.log(req.url(),req.failure()?.errorText));
  const shot=name=>page.screenshot({path:"proofs/online-"+name+".png"});
  try{
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,"connection",{value:{downlink:9.8,effectiveType:"4g"}});
    });
    await page.goto(url);
    await page.locator('[data-action="dynamic"]').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await shot("startup");
    await page.locator('[data-action="dynamic"]').tap();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.waitForFunction(()=>!!atlas.roads);
    for(const [lon,lat,zoom,name] of [[135.75,35,420,"kyoto"],[86.93,27.99,660,"himalayas"]]){
      await page.evaluate(([lon,lat,s])=>{
        world.defaultView=false;
        world.moveTo(lon,lat,s,false);
      },[lon,lat,zoom]);
      await page.waitForFunction(()=>!world.moving&&stream.key&&stream.tiles.length>0&&!stream.queue.length&&!stream.running.size,
        null,{timeout:30000});
      await page.evaluate(()=>document.fonts.ready);
      const details=await page.evaluate(()=>({
        status:stream.status,tiles:stream.tiles.length,
        terrain:stream.tiles.filter(t=>t.terrain).length,
        roads:stream.tiles.filter(t=>t.roads?.lines.some(Boolean)).length,
        coverage:stream.tiles.filter(t=>!!t.roads).length
      }));
      await shot(name);
      console.log("Real map",name,JSON.stringify(details));
      assert.ok(details.terrain>0&&details.coverage>0);
      if(name==="kyoto"){
        assert.ok(details.roads>0);
        await page.locator('#layers').tap();
        await shot("layers");
        await page.locator('#layers').tap();
      }
    }
    assert.deepEqual(errors,[]);
  }finally{await context.close()}
};
