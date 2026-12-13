// Run after a production Jekyll build. Only inspect the personal site.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const press = require("../assets/js/resume.js");
const read = path => fs.readFileSync("_site/" + path, "utf8");
const home = read("index.html");
const work = read("work/index.html");
const news = read("now/index.html");
const resume = read("resume/index.html");
const data = JSON.parse(resume.match(/id="resume-data">([\s\S]+?)<\/script>/)[1]);

assert.match(home, /data-score/);
assert.match(home, /id="key-guide"/);
for (const page of [home, work, news, read("about/index.html")]) {
  for (const match of page.matchAll(/data-card="(.*?)"/g)) {
    assert.ok(page.includes('<dialog id="' + match[1] + '"'));
  }
}
assert.match(home, /data-card="iitg"/);
assert.match(home, /data-card="nutanix"/);
assert.match(resume, /press-fonts\.js/);
assert.match(home, /<a[^>]+href="\/resume\/"/);
assert.match(news, /data-items="news"/);
assert.match(work, /data-items="projects"/);
assert.match(read("assets/css/style.css"), /\.desk-keys/);
assert.ok(data.projects.length);
assert.equal(work.match(/class="project-row"/g).length, data.projects.length);
for (const item of data.projects) {
  assert.ok(item.id && item.title && item.description);
  assert.match(item.url, /^https:\/\//);
}
for (const focus of ["systems", "research", "apps", "full"]) {
  const selection = press.defaults(data, focus);
  const pages = press.layout(data, selection);
  assert.equal(pages.length, focus === "full" ? 2 : 1, focus);
  for (const sheet of pages) {
    for (const item of sheet) {
      assert.ok(item.y > 0 && item.y <= press.height - 30, JSON.stringify(item));
      if (item.text) assert.ok(item.x + item.w <= press.width - 30, item.text);
    }
  }
  const pdf = press.pdf(pages);
  assert.ok(pdf.includes(data.author.name) && pdf.includes("Open Source"));
  assert.ok(pdf.endsWith("%%EOF\n"));
  console.log(focus, pages.length, "A4 page(s)");
}
