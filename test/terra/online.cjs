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
    assert.deepEqual(errors,[]);
  }finally{await context.close()}
};

// Regional transition over Lake Chad, with roads on and terrain off.
module.exports.regional=async(browser,url)=>{
  const context=await browser.newContext({viewport:{width:390,height:744},deviceScaleFactor:1.75,isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const page=await context.newPage();
  try{
    await page.goto(url);
    await page.locator('[data-action="dynamic"]').tap();
    await page.waitForFunction(()=>!!atlas.roads&&!!atlas.detail);
    await page.evaluate(()=>{
      db.settings.terrain=false;
      session().ids[0]=places.find(p=>p.name==='Algiers').id;
      showRound();
    });
    for(const [lon,lat,s,name] of [[16.5,15.5,20,'wide'],[16.5,15.5,28,'near'],[16.5,15.5,45,'closer'],
      [16.5,15.5,80,'district'],[16.5,15.5,145,'area'],[16.5,15.5,240,'local'],
      [8,49,28,'europe'],[8,49,80,'urban'],[8,49,145,'close'],[16.5,12.2,380,'sparse9'],[77.2,28.6,80,'delhi']]){
      await page.evaluate(([x,y,scale])=>{
        world.defaultView=false;
        world.moveTo(x,y,scale,false);
      },[lon,lat,s]);
      await page.waitForFunction(()=>!world.moving&&!stream.running.size&&!stream.queue.length);
      const result=await page.evaluate(()=>{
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
        let coverage=0,built=0,current=0;
        for(let i=3;i<a.length;i+=4){
          if(b[i]>64)current++;
          if(a[i]<=64)continue;
          built++;
          if(b[i]>64)coverage++;
        }
        return {z:stream.tiles[0]?.z,tiles:stream.tiles.length,loaded:stream.tiles.filter(t=>t.roads).length,
          built,current,coverage:Math.round(100*coverage/built),lengths:stream.tiles.map(t=>Math.round(t.roads?.roadLength*10)/10)};
      });
      console.log('REGIONAL',name,JSON.stringify(result));
      await page.screenshot({path:'proofs/region-'+name+'.png'});
    }
  }finally{await context.close()}
};
