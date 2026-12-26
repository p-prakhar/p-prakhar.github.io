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
    await page.goto(url);
    await page.locator('[data-action="dynamic"]').waitFor();
    await page.evaluate(()=>document.fonts.ready);
    await shot("startup");
    await page.locator('[data-action="dynamic"]').tap();
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    await page.waitForFunction(()=>!!atlas.roads);
    for(const [lon,lat,zoom,name] of [[135.75,35,420,"kyoto"],[135.75,35,4096,"street"],
      [135.75,35,44000,"blocks"],[77.5946,12.9716,54000,"bengaluru"],[86.93,27.99,660,"himalayas"]]){
      await page.evaluate(([lon,lat,s])=>{
        world.defaultView=false;
        world.moveTo(lon,lat,s,false);
      },[lon,lat,zoom]);
      await page.waitForFunction(()=>!world.moving&&stream.key&&stream.tiles.length>0&&!stream.queue.length&&!stream.running.size,
        null,{timeout:30000});
      await page.waitForFunction(()=>!stream.drawing);
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const details=await page.evaluate(()=>({
        status:stream.status,z:stream.tiles[0].z,tiles:stream.tiles.length,
        terrain:stream.tiles.filter(t=>t.terrain).length,
        roads:stream.tiles.filter(t=>t.roads?.lines.some(Boolean)).length,
        coverage:stream.tiles.filter(t=>!!t.roads).length,
        paths:stream.tiles.filter(t=>t.roads?.lines[4]).length,
        layers:stream.tiles.filter(t=>t.roads?.blocks).length,
        buildings:stream.tiles.reduce((n,t)=>n+(stream.images.get(t.id)?.count||0),0),
        streets:stream.parts.filter(t=>!!t.roads).length,workerBlocked:!!stream.noWorker
      }));
      await shot(name);
      console.log("Real map",name,JSON.stringify(details));

      assert.ok(details.terrain>0&&details.coverage>0);
      if(name==="blocks"||name==="bengaluru"){
        assert.ok(details.paths>0&&details.buildings>0&&!details.workerBlocked);
      }
      if(name==="blocks"){
        await page.locator('#layers').tap();
        await shot('close-controls');
        await page.locator('[data-option="buildings"]').tap({timeout:2500});
        await page.locator('#layers').tap();
        await shot('no-buildings');
        await page.locator('#layers').tap();
        await page.locator('[data-option="buildings"]').tap();
        await page.locator('#layers').tap();
      }
      if(name==="kyoto"){
        assert.ok(details.roads>0);
        await page.locator('#layers').tap();
        await shot("layers");
        await page.locator('#layers').tap();
        // Hold external requests until the intermediate frame has been captured.
        await page.evaluate(()=>{
          const send=window.fetch;
          const frozen=new Promise(resolve=>window.releaseTiles=resolve);
          window.fetch=async (...args)=>{
            if(String(args[0]).startsWith('https://'))await frozen;
            return send(...args);
          };
          window.unpause=()=>{window.fetch=send;window.releaseTiles()};
        });
        await page.evaluate(()=>world.moveTo(135.75,35,840,false));
        await page.waitForFunction(()=>!world.moving&&stream.key&&stream.tiles.length&&stream.queue.length+stream.running.size>0);
        const transition=await page.evaluate(()=>({
          active:stream.parts.filter(t=>t.roads).length,need:stream.tiles.length,
          exact:stream.tiles.filter(t=>t.roads).length,zoom:stream.tiles[0].z}));
        console.log('Roads at a level change',transition);
        assert.ok(transition.active===transition.need&&transition.exact===0);
        await shot('refining');
        await page.evaluate(()=>window.unpause());
        await page.waitForFunction(()=>!stream.running.size&&!stream.queue.length);
      }
    }
    // Match the phone view where whole routes vanished after loading.
    await page.evaluate(()=>{db.settings.terrain=false;syncUI()});
    for(const s of [28,45,80,240]){
      await page.evaluate(s=>world.moveTo(16.5,15.5,s,false),s);
      await page.waitForFunction(()=>!world.moving&&stream.tiles.length&&!stream.queue.length&&!stream.running.size);
      const {built,current,retained}=await page.evaluate(require('./adaptive.cjs').roadCoverage);
      const loaded=await page.evaluate(()=>stream.tiles.filter(t=>!!t.roads).length);
      console.log('Lake Chad',s,{built,current,retained,loaded});
      await shot('chad-'+s);
      assert.ok(loaded>0&&built>500&&retained>.95);
    }
    assert.deepEqual(errors,[]);
  }finally{await context.close()}
};
