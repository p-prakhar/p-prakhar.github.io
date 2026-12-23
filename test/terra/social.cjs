// Two independent players. Intercept sharing locally. Never open a social app.
const assert=require('node:assert/strict');
module.exports=async(browser,url)=>{
  const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const desktop=await browser.newContext({viewport:{width:1280,height:888},reducedMotion:'reduce'});
  const errors=[];
  const action=(p,name)=>p.locator('[data-action="'+name+'"]:visible').last().click();
  const snap=(page,name)=>page.screenshot({path:'proofs/terra-'+name+'.png'});
  const visit=(p,link)=>p.goto(url+new URL(link).hash);
  const close=p=>p.locator('.dialogHead button').click();
  const playSet=async(p,offsets)=>{
    for(const delta of offsets){
      await p.evaluate(n=>setPin([wrap(current().pos[0]+n),current().pos[1]]),delta);
      await action(p,'guess');await action(p,'next');
    }
  };
  try{
    const a=await phone.newPage(),b=await desktop.newPage();
    for(const p of [a,b]){
      p.setDefaultTimeout(10000);
      p.on('pageerror',err=>errors.push(err.message));
      p.on('request',r=>{if(r.url().startsWith('https://'))errors.push(r.url())});
      await p.addInitScript(native=>{
        Object.defineProperties(navigator,{
          share:{value:native?async data=>{window.sent=data.files?data.files[0].type:data}:undefined},
          canShare:{value:data=>!!data.files},
          clipboard:{value:{writeText:async value=>{window.copied=value}}}
        });
      },p===a);
    }
    await a.goto(url);await action(a,'static');
    await a.waitForFunction(()=>!!navigator.serviceWorker.controller);
    for(const [width,height] of [[320,568],[360,800],[390,844],[651,710],[768,816],[920,780],[1280,900],[390,844]]){
      await a.setViewportSize({width,height});
      assert.ok(await a.evaluate(()=>{
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        return rect('.utilities').right<=innerWidth&&rect('nav').right<=innerWidth&&
          (rect('nav').top>=rect('.brand').bottom||
          (rect('nav').left>=rect('.brand').right&&rect('nav').right<=rect('.utilities').left));
      }),'Navigation overlaps at '+width);
    }
    await phone.setOffline(true);
    await action(a,'share');await snap(a,'invite-menu');await action(a,'copyChallenge');
    const invite=await a.evaluate(()=>window.copied);
    assert.match(invite,/#v1m\w{15}$/);
    await close(a);
    const ids=await a.evaluate(()=>session().ids);
    await playSet(a,[0,2,55,8,0]);
    await snap(a,'share-results');
    await action(a,'sendScore');
    const sent=await a.evaluate(()=>window.sent);
    assert.ok(sent.url.startsWith(invite+'.'));
    assert.ok(sent.text.includes('🎯')&&!sent.text.includes('Kyoto'));
    assert.equal(new URL(await a.locator('.whatsapp').getAttribute('href')).searchParams.get('text'),sent.text+'\n'+sent.url);
    await action(a,'copyChallenge');assert.equal(await a.evaluate(()=>window.copied),sent.url);
    await action(a,'makeCard');await a.waitForSelector('#shareCard:visible');
    await snap(a,'card-preview');
    await action(a,'sendCard');assert.equal(await a.evaluate(()=>window.sent),'image/png');
    const download=a.waitForEvent('download');
    await action(a,'saveCard');
    await (await download).saveAs('proofs/terra-scorecard.png');
    console.log('TerraInstinct QR target',sent.url);
    await close(a);await action(a,'next');await action(a,'again');
    await a.locator('#world').click();
    const saved=await a.evaluate(()=>JSON.stringify(db.regular));
    await visit(b,sent.url);await action(b,'static');
    await b.waitForSelector('.inviteIntro');await snap(b,'accept');
    await action(b,'acceptInvite');
    assert.deepEqual(await b.evaluate(()=>session().ids),ids);
    await playSet(b,[0,0]);await b.reload();await b.waitForSelector('#round');
    await b.waitForFunction(()=>activated&&db.mode==='duel'&&session().index===2);
    await playSet(b,[0,0,0]);
    assert.match(await b.locator('.versus strong').innerText(),/You won/);
    await snap(b,'head-to-head');
    await action(b,'sendScore');
    const reply=await b.evaluate(()=>window.copied.split('\n').at(-1));
    await visit(a,reply);await a.waitForSelector('.versus');
    assert.match(await a.locator('.versus strong').innerText(),/You lost/);
    assert.equal(await a.evaluate(()=>JSON.stringify(db.regular)),saved);
    await snap(a,'reply');
    await close(a);await close(b);
    await action(b,'photos');await b.waitForSelector('#postcard img');
    await action(b,'share');await action(b,'copyChallenge');
    await visit(a,await b.evaluate(()=>window.copied));
    await action(a,'acceptInvite');await a.waitForSelector('#postcard img');
    assert.equal(await a.locator('#name').textContent(),'');
    assert.equal(await a.locator('#region').textContent(),'');
    await playSet(a,[1,1,1,1,1]);await action(a,'copyChallenge');
    assert.match(await a.evaluate(()=>window.copied),/#v1p/);
    await action(a,'play');assert.equal(await a.evaluate(()=>JSON.stringify(db.regular)),saved);
    await close(b);
    await action(a,'daily');await visit(b,url+'#daily');
    await b.waitForFunction(()=>db.mode==='daily');
    assert.deepEqual(await a.evaluate(()=>session().ids),await b.evaluate(()=>session().ids));
    await playSet(a,[4,2,5,1,9]);await action(a,'copyChallenge');
    const daily=await a.evaluate(()=>window.copied);
    assert.match(daily,/#v1d/);
    await snap(a,'daily');
    await close(a);await action(a,'daily');
    assert.equal(await a.evaluate(()=>db.streak.count),1);
    assert.equal(await a.locator('#title').innerText(),'Daily complete');
    await visit(b,daily);await action(b,'acceptInvite');await playSet(b,[0,0,0,0,0]);
    assert.ok(await b.locator('.versus').isVisible());
    await close(a);await action(a,'stats');await action(a,'latestCard');
    await a.waitForSelector('#shareCard:visible');
    await close(a);await action(a,'daily');await action(a,'newMatch');await close(a);
    await a.locator('#world').click();
    const paused=await a.evaluate(()=>JSON.stringify(db.duel));
    await action(a,'daily');await action(a,'newMatch');
    assert.equal(await a.locator('#title').innerText(),'Unfinished challenge');
    await action(a,'resumeDuel');
    assert.equal(await a.evaluate(()=>JSON.stringify(db.duel)),paused);
    await visit(a,url+'#v1mzzz.001');
    await a.waitForFunction(()=>!location.hash);
    assert.equal(await a.evaluate(()=>JSON.stringify(db.duel)),paused);
    await b.evaluate(()=>navigator.clipboard.writeText=async()=>{throw Error('No clipboard')});
    await action(b,'copyChallenge');
    assert.match(await b.locator('#shareStatus textarea').inputValue(),/#v1d/);
    assert.deepEqual(errors,[]);
    console.log('TerraInstinct cross-device comparison, offline PNG, text and link sharing, photos, streak and daily set passed');
  }finally{await phone.close();await desktop.close()}
};
