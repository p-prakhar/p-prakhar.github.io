// A real loopback origin lets Chrome install the game worker and reload offline.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const types = {
  ".html":"text/html; charset=utf-8", ".js":"text/javascript", ".css":"text/css",
  ".json":"application/json", ".webmanifest":"application/manifest+json",
  ".svg":"image/svg+xml", ".png":"image/png", ".webp":"image/webp", ".ttf":"font/ttf",
};

function serve(req, res) {
  const url = new URL(req.url, "http://localhost");
  const file = url.pathname === "/terra/" ? "/terra/index.html" : url.pathname;
  if (!/^\/terra\/[\w./-]+$/.test(file) || file.includes("..")) {
    return res.writeHead(404).end();
  }
  fs.readFile(path.join("_site",file), (error, data) => {
    if (error) return res.writeHead(404).end();
    res.writeHead(200, {"Content-Type":types[path.extname(file)] || "application/octet-stream"});
    res.end(data);
  });
}

async function play(browser, url, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? {width:390, height:844} : {width:1320, height:900},
    hasTouch: mobile, isMobile: mobile, reducedMotion:"reduce",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    const outside = [];
    page.on("request", r => { if (r.url().startsWith("https:")) outside.push(r.url()); });
    page.on("pageerror", error => errors.push(error.message));
    const find = selector => page.locator(selector);
    const press = selector => mobile ? find(selector).tap() : find(selector).click();
    const next = '#dock [data-action="next"]';
    const guess = '#dock [data-action="guess"]';
    const variant = mobile ? "phone" : "desktop";
    const snap = name => page.screenshot({path:"proofs/"+variant+"-terra-"+name+".png"});
    const photoReady = () => page.waitForFunction(() => document.querySelector("#postcard img")?.naturalWidth > 0);
    const close = '.dialogHead [data-action="close"]';
    await page.addInitScript(useShare => {
      Object.defineProperty(navigator, "share", {value: useShare ? async data => { window.shared = data.url; } : undefined});
      Object.defineProperty(navigator, "clipboard", {value: {writeText: async text => { window.shared = text; }}});
    }, mobile);
    await page.goto(url);
    await find(guess).waitFor();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).scope), url);
    await page.evaluate(() => document.fonts.ready);
    await snap("choose");
    assert.equal(await find('.inspiration a').getAttribute('href'),'https://pinstinct.tomjwatson.com/');
    await press('[data-action="static"]');
    assert.ok(await find(guess).isDisabled());
    assert.equal(await find("#name").textContent(), "Kyoto");
    assert.equal(await find("a.creator").innerText(), "Made by Prakhar Pandey");
    assert.equal(await find("a.creator").getAttribute("href"), "https://p-prakhar.github.io/");
    assert.ok(await find("header").evaluate(el => el.scrollWidth <= innerWidth));
    await page.screenshot({path:"proofs/"+variant+"-terra.png"});
    await press('[data-action="share"]');
    await press('[data-action="shareHome"]');
    assert.equal(await page.evaluate(() => window.shared), "https://p-prakhar.github.io/terra/");
    await press('[data-action="help"]');
    assert.equal(await find('.credits a').last().getAttribute("href"),
      "https://github.com/p-prakhar/p-prakhar.github.io/tree/jekyll/terra");
    await snap('help');
    await press(close);
    await press("#layers");
    const roads = '#layerPanel [data-option="roads"]';
    assert.equal(await find(roads).isChecked(),false);
    await press(roads);
    await page.waitForFunction(() => !!atlas.roads);
    // Exercise both the cached overview and the viewport-culled detail
    // renderer. The mirrored area south of India is open ocean.
    const coverage = await page.evaluate(() => {
      const changes = (lon,lat) => {
        const [x,y]=world.locate([lon,lat]);
        const half=Math.floor(world.s*4*world.pixel);
        function patch(enabled) {
          world.layers.roads=enabled;
          world.draw();
          return world.ctx.getImageData(Math.floor(x*world.pixel)-half,
            Math.floor(y*world.pixel)-half,2*half,2*half).data;
        }
        const a=patch(false),b=patch(true);
        let count=0;
        for(let i=0;i<a.length;i+=4)if(Math.abs(a[i]-b[i])>4)count++;
        return count;
      };
      const result=[changes(78,23),changes(78,-23)];
      for(const lat of [23,-23]){
        world.moveTo(78,lat,30,false);
        world.moving=false;
        result.push(changes(78,lat));
      }
      world.reset(false);
      world.draw();
      return result;
    });
    assert.ok(coverage[0]>5 && coverage[1]===0 && coverage[2]>100 && coverage[3]===0,
      "Expected roads in India only, saw "+coverage);
    await snap("layers");
    // A tap outside the open Layers panel dismisses it without placing a pin.
    const point={position:{x:45,y:Math.round(page.viewportSize().height*.48)}};
    if(mobile)await find('#world').tap(point);
    else await find('#world').click(point);
    assert.ok(await find('#layerPanel').isHidden());
    assert.ok(await find(guess).isDisabled());
    for (let n=1; n<=5; n++) {
      assert.equal(await find("#round").textContent(), String(n));
      await press("#world");
      assert.ok(await find(guess).isEnabled());
      if(n===1)await snap("pin");
      await press(guess);
      await find(next).waitFor();
      if (n===1) {
        // Reload an existing v1 save that predates the building preference.
        const expected=await page.evaluate(()=>{
          const data=JSON.parse(localStorage.getItem(key));
          delete data.settings.buildings;
          localStorage.setItem(key,JSON.stringify(data));
          return data;
        });
        await context.setOffline(true);
        await page.reload();
        await find(next).waitFor();
        expected.settings.buildings=true;
        assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem(key))),expected);
        await photoReady();
        assert.ok(await find("#layers use").evaluate(el=>el.getBBox().width>0));
        assert.ok(await find('[data-action="share"] use').evaluate(el=>el.getBBox().width>0));
        assert.match(await find("#postcard").textContent(), /Fushimi Inari/);
        await snap("answer");
        await press("#postcard");
        await press('[data-action="focusPlace"]');
        await page.waitForFunction(() => !!atlas.roads && !world.moving && world.s >= 40);
        await snap("roads");
        await press("#layers");
        assert.ok(await find(roads).isChecked());
        await press(roads);
        await press("#layers");
        await press('nav [data-action="review"]');
        assert.match(await find("#historyList").textContent(), /Kyoto/);
        await press(close);
      }
      await press(next);
    }
    assert.equal(await find("#title").textContent(), "Set complete");
    assert.equal(await find("#inside .historyRow").count(), 5);
    await press('[data-action="again"]');
    await find(guess).waitFor();
    assert.equal(await find("#round").textContent(), "1");
    const play = 'nav [data-action="play"]', photos = 'nav [data-action="photos"]';
    const regular = await find("#name").textContent();
    await press(photos);
    await photoReady();
    await snap("quiz");
    await press("#postcard");
    assert.equal(await find("#title").textContent(),"Where is this landmark?");
    await find(".photoLarge").evaluate(img => img.decode());
    await snap("photo");
    await press(close);
    await press("#world");
    const saved = await find(".pininfo").textContent();
    await press(play);
    assert.equal(await find("#name").textContent(),regular);
    await press(photos);
    await page.reload();
    await photoReady();
    assert.equal(await find(".pininfo").textContent(),saved);
    const seen = new Set();
    for(let i=0; i<5; i++){
      await photoReady();
      assert.equal(await find("#name").textContent(),"");
      assert.equal(await find("#region").textContent(),"");
      if(i)await press("#world");
      await press(guess);
      await find(next).waitFor();
      const name = await find("#name").textContent();
      assert.ok(name && await find("#region").textContent());
      seen.add(name);
      if(!i){
        await press("#postcard");
        assert.equal(await find("#title").textContent(),name);
        assert.match(await find("figcaption a").first().getAttribute("href"),/^https:\/\/commons\.wikimedia\.org\//);
        await find(".photoLarge").evaluate(img => img.decode());
        await snap("postcard");
        await press(close);
      }
      await press(next);
    }
    assert.equal(seen.size,5);
    await press('[data-action="again"]');
    await photoReady();
    assert.equal(await find(photos).getAttribute("aria-current"),"page");
    await press(play);
    assert.equal(await find("#name").textContent(),regular);
    assert.deepEqual(outside,[]);
    assert.deepEqual(errors, []);
    console.log(variant, "TerraInstinct road layer, photo quiz, saved sets, offline review and replay passed");
  } finally { await context.close(); }
}

module.exports = async browser => {
  const server = http.createServer(serve);
  await new Promise((resolve,reject) => server.once("error",reject).listen(0,"127.0.0.1",resolve));
  try {
    const url = "http://127.0.0.1:"+server.address().port+"/terra/";
    if(process.env.TERRA_LIVE_MAP==="1"){
      await require("./online.cjs")(browser,url);
      return;
    }
    await require("./online.cjs")(browser,url).catch(e=>console.log("Provider check",e.stack));
    await play(browser,url,false);
    await play(browser,url,true);
    await require("./adaptive.cjs")(browser,url);
    await require("./social.cjs")(browser,url);
    // Temporary live tile measurement for this branch only.

  } finally { server.close(); }
};
