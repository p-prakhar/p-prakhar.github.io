// Run against the Jekyll build. Route the test origin to local files only.
const {chromium} = require("playwright-core");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

async function test(browser, mobile) {
  const variant = mobile ? "phone" : "desktop";
  const context = await browser.newContext({
    viewport: mobile ? {width:390, height:865} : {width:1320, height:1000},
    colorScheme: mobile ? "dark" : "light",
    hasTouch: mobile, isMobile: mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", err => errors.push(err.message));
  page.setDefaultTimeout(6000);
  const origin = "https://edition.test";
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const filename = path.join("_site",url.pathname,url.pathname.endsWith("/") ? "index.html" : "");
    return fs.existsSync(filename) ? route.fulfill({path:filename}) : route.abort();
  });
  const find = selector => page.locator(selector);
  const snap = (target,name) => target.screenshot({path:"proofs/"+variant+"-"+name+".png"});
  const pitch = () => find("[data-pitch]").textContent();
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  await find(".key-hint").click();
  assert.equal(await find(".manual-keys button").count(),13);
  assert.equal(await find("[data-keyboard] polygon").count(),36);
  const notes = ["C4","C♯4","D4","D♯4","E4","F4","F♯4","G4","G♯4","A4","A♯4","B4","C5"];
  for (const [i,letter] of [..."awsedftgyhujk"].entries()) {
    await page.keyboard.press(letter);
    assert.equal(await pitch(),notes[i]);
  }
  for (const key of ["r","q","i","Alt+e"]) {
    await page.keyboard.press(key);
    assert.equal(await pitch(),"C5");
  }
  await page.keyboard.type("dafag");
  assert.equal(await pitch(),"π");
  // Let the last chord fade before capturing a single key in the proof.
  await page.waitForTimeout(460);
  const key = find('.manual-keys [data-note="61"]');
  if (mobile) await key.tap();
  else await key.click();
  assert.equal(await pitch(),"C♯4");
  await snap(find(".home-intro"),"cover");
  await find(".desk-keys").scrollIntoViewIfNeeded();
  const box = await find(".desk-keys").boundingBox();
  const points = [[260,901],[315,913],[453,895],[526,898],[599,893],
                  [725,878],[798,874],[910,858],[978,841],[1033,834]];
  for (const [i,[x,y]] of points.entries()) {
    const point = [box.x+x*box.width/1536,box.y+y*box.height/1024];
    if (mobile) await page.touchscreen.tap(...point);
    else await page.mouse.click(...point);
    assert.equal(await pitch(),"CDFGA"[i%5]+"♯"+(i<5 ? 3 : 4),"engraved key "+i);
  }
  // Both a black and a white key can sound at the same time.
  await page.keyboard.down("a");
  await page.keyboard.down("t");
  const chord = await find(".manual-keys button.struck").evaluateAll(keys => keys.map(k => k.dataset.note));
  assert.ok(chord.includes("60") && chord.includes("66"));
  await page.keyboard.up("a");
  await page.keyboard.up("t");
  await find("[data-score]").click();
  await find(".sounding .past").first().waitFor();
  await page.keyboard.press("u");
  assert.equal(await find(".sounding").count(),0);
  await page.keyboard.press("Escape");
  assert.ok(await find("#key-guide").isHidden());
  for (const name of ["iitg","nutanix"]) {
    const trigger = find('[data-card="'+name+'"]').first();
    await trigger.click();
    const card = find("dialog[open]");
    assert.equal(await card.getAttribute("id"),name);
    await page.waitForTimeout(900);
    await snap(card,name);
    await page.keyboard.press("Escape");
    assert.equal(await card.count(),0);
    assert.equal(await trigger.evaluate(el => document.activeElement === el),true);
  }
  await page.emulateMedia({reducedMotion:"reduce"});
  for (const route of ["about","work","now"]) {
    await page.goto(origin+"/"+route+"/");
    await find('[data-card="nutanix"]').first().click();
    assert.equal(await find("dialog[open] .packet").first().evaluate(el => getComputedStyle(el).animationName),"none");
    await find("dialog[open] button").click();
    assert.equal(await find("dialog[open]").count(),0);
  }
  console.log(variant,"piano and postcards passed");
  await page.goto(origin+"/resume/");
  const sheets = find(".proof-pages svg");
  await sheets.first().waitFor();
  await page.evaluate(() => document.fonts.ready);
  const fonts = await page.evaluate(() => [...document.fonts].filter(f => f.family.startsWith("Press") && f.status === "loaded").length);
  assert.equal(fonts,4);
  await snap(find(".proof"),"resume");
  for (const focus of ["systems","research","apps","full"]) {
    await page.selectOption("#focus",focus);
    assert.equal(await sheets.count(),focus === "full" ? 2 : 1);
    const incoming = page.waitForEvent("download");
    await find("[data-pdf]").click();
    const download = await incoming;
    assert.equal(download.suggestedFilename(),"Prakhar-Pandey-"+focus+".pdf");
    assert.ok(fs.readFileSync(await download.path(),"ascii").includes("/FontFile2"));
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await find("[data-zoom]").click();
  await find(".print-all[type=reset]").click();
  await find(".proof-pages svg").nth(1).waitFor({state:"detached"});
  assert.equal(await sheets.count(),1);
  assert.deepEqual(errors,[]);
  console.log(variant,"résumé fonts, downloads and reset passed");
  await context.close();
}

(async () => {
  const browser = await chromium.launch({channel:"chrome"});
  try {
    await test(browser,false);
    await test(browser,true);
    await require("./terra/browser.cjs")(browser);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
