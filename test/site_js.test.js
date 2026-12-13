"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  utcDayKey,
  hashString,
  dailyIndex,
  normalizeTheme,
  noteFrequency,
  hasEditorSession,
  editionName,
} = require("../assets/js/site.js");

test("UTC day key ignores local timezone presentation", () => {
  assert.equal(utcDayKey(new Date("2026-07-30T23:59:59Z")), "2026-07-30");
  assert.equal(utcDayKey(new Date("2026-07-31T00:00:00Z")), "2026-07-31");
});

test("daily music selection is stable and bounded", () => {
  const tracks = ["a", "b", "c", "d"];
  const date = new Date("2026-07-30T12:00:00Z");
  const first = dailyIndex(tracks, date);

  assert.equal(first, dailyIndex(tracks, date));
  assert.ok(first >= 0 && first < tracks.length);
  assert.equal(dailyIndex([], date), -1);
});

test("hash is deterministic", () => {
  assert.equal(hashString("2026-07-30"), hashString("2026-07-30"));
  assert.notEqual(hashString("2026-07-30"), hashString("2026-07-31"));
});

test("theme accepts only light and dark", () => {
  assert.equal(normalizeTheme("light"), "light");
  assert.equal(normalizeTheme("dark"), "dark");
  assert.equal(normalizeTheme("sepia"), null);
  assert.equal(normalizeTheme(null), null);
});

test("MIDI note 69 is concert A", () => {
  assert.equal(noteFrequency(69), 440);
});

test("owner tools appear only with an editor session", () => {
  const storage = (values) => ({ getItem: (key) => values[key] ?? null });
  assert.equal(hasEditorSession(storage({})), false);
  assert.equal(hasEditorSession(storage({ "sveltia-cms.user": "{}" })), true);
  assert.equal(hasEditorSession(null), false);
  assert.equal(
    hasEditorSession({ getItem() { throw new Error("blocked"); } }),
    false
  );
});

test("the dateline names the edition after the theme", () => {
  assert.equal(editionName("light"), "Morning edition");
  assert.equal(editionName("dark"), "Night edition");
});

const press = require("../assets/js/resume.js");
const sample = {
  author: {name:"Test Person", email:"person@example.org", github:"sample", linkedin:"sample"},
  location:"City", experience:[], education:{schools:[], coursework:["Mathematics"]},
  leadership:[], honors:[], skills:[],
  contributions:[{name:"library", url:"https://example.org", summary:"An upstream fix.", links:[]}],
  projects:[{id:"xv6", title:"Threads (x86)", description:"A small kernel.", url:"https://example.org/code"}],
};

test("résumé presets retain open source, selected projects and valid PDF offsets", () => {
  const sheets = press.layout(sample, press.defaults(sample, "systems"));
  assert.equal(sheets.length, 1);
  const pdf = press.pdf(sheets);
  assert.match(pdf, /Open Source/);
  assert.equal(pdf.match(/\/FontFile2 /g).length,4);
  assert.equal(pdf.match(/\/ToUnicode /g).length,4);
  assert.equal(sheets[0][0].font,3);
  assert.equal(sheets[0][0].x + sheets[0][0].w/2,press.width/2);
  assert.ok(pdf.includes("Threads \\050x86\\051"));
  assert.match(pdf, /\/Subtype \/Link/);
  const start = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(start, start + 4), "xref");
  for (const [index, entry] of [...pdf.matchAll(/^(\d{10}) 00000 n /gm)].entries()) {
    assert.ok(pdf.slice(Number(entry[1])).startsWith((index + 1) + " 0 obj"));
  }
});

test("custom selections exclude unchecked content and keep long entries on the page", () => {
  const data = {...sample, projects:Array.from({length:60}, (_,i) => ({
    id:String(i), title:"Research " + i, description:"longword".repeat(60)
  }))};
  const choice = press.defaults(data, "full");
  choice.sections = [];
  choice.projects.pop();
  const sheets = press.layout(data, choice);
  assert.ok(sheets.length > 1);
  const lines = sheets.flat().filter(row => row.text);
  assert.equal(lines.filter(row => row.text.startsWith("Research ")).length, 59);
  assert.ok(!lines.some(row => row.text === "Open Source" || row.text === "Research 59"));
  assert.ok(lines.every(row => row.y < press.height - 30 && row.x + row.w < press.width - 30));
});

const {pianoMidi, whiteMidi, pitchName} = require("../assets/js/score.js");

test("the two keyboard rows cover thirteen consecutive pitches with two natural gaps", () => {
  const letters = "awsedftgyhujk";
  assert.deepEqual([...letters].map(pianoMidi),Array.from({length:13},(_,i) => 60+i));
  assert.deepEqual([..."WETYU"].map(key => pitchName(pianoMidi(key))),["C♯4","D♯4","F♯4","G♯4","A♯4"]);
  assert.deepEqual([..."asdfghjk"].map(pianoMidi),Array.from({length:8},(_,i) => whiteMidi(7+i)));
  for (const key of ["q","r","i","Tab","Escape","as",""]) assert.equal(pianoMidi(key),null);
  assert.equal(noteFrequency(pianoMidi("h")),440);
});
