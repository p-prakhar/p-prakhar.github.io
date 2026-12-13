"use strict";

// One chromatic octave from middle C. Leave a gap over E–F and B–C.
const pianoLetters = "awsedftgyhujk";
const pianoMidi = letter => {
  const semitone = pianoLetters.indexOf(letter.toLowerCase());
  return semitone >= 0 && letter.length === 1 ? 60 + semitone : null;
};
const whiteMidi = i => 48 + [0,2,4,5,7,9,11][i % 7] + 12 * Math.floor(i/7);
const pitchName = n => ["C","C♯","D","D♯","E","F","F♯","G","G♯","A","A♯","B"][n%12] + (Math.floor(n/12)-1);
if (typeof module !== "undefined") module.exports = {pianoMidi, whiteMidi, pitchName};

// The desk engraving is 1536 × 1024. Each pair marks the top and foot
// of a white-key boundary, following the perspective of the drawing.
if (typeof document !== "undefined") (() => {
  const cover = document.querySelector("[data-cover]");
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (!cover || !Audio) return;
  const button = cover.querySelector("[data-score]");
  const label = button.querySelector("[data-score-label]");
  const elapsed = cover.querySelector("[data-elapsed]");
  const status = cover.querySelector("[data-score-status]");
  const keyboard = cover.querySelector("[data-keyboard]");
  const bars = [...cover.querySelectorAll(".sound-wave i")];
  const boundaries = [
    [281,859,137,967],[301,855,206,972],[357,850,280,974],
    [398,845,357,973],[465,839,438,969],[526,832,522,965],
    [587,826,605,960],[646,820,689,954],[710,811,766,949],
    [776,804,839,942],[837,796,915,936],[903,788,980,927],
    [958,780,1052,915],[1010,771,1114,903],[1060,764,1169,891],
    [1113,751,1220,879],[1163,740,1270,863],[1211,729,1311,848],
    [1252,716,1350,830],[1284,703,1382,813],[1316,690,1408,796],
    [1342,677,1434,778],
  ];
  // Trace the black keys separately, above the whites in hit-test order.
  const sharps = [
    [282,857,317,852,262,925,218,927], [335,850,382,847,340,921,298,922],
    [454,839,492,834,471,914,428,916], [516,833,549,829,548,910,505,912],
    [571,826,604,823,624,905,582,907],
    [663,817,698,812,751,897,709,899], [727,808,762,805,825,887,785,892],
    [818,798,852,794,941,871,904,877], [887,789,920,783,1009,861,976,866],
    [941,781,974,777,1066,850,1035,856],
    [1021,772,1054,765,1151,831,1127,837], [1064,762,1099,755,1196,819,1171,825],
    [1164,743,1195,737,1293,784,1272,791], [1199,735,1220,729,1324,773,1306,778],
    [1223,728,1246,722,1351,761,1334,766]
  ];
  const keys = new Map();
  function trace(note, points) {
    const key = document.createElementNS(keyboard.namespaceURI, "polygon");
    key.setAttribute("points", points.join(" "));
    key.dataset.note = note;
    keyboard.append(key);
    keys.set(note, [key]);
  }
  boundaries.slice(1).forEach(([x,y,u,v], index) => {
    const [a,b,c,d] = boundaries[index];
    trace(whiteMidi(index), [a,b,x,y,u,v,c,d]);
  });
  sharps.forEach((points, i) => trace(48 + 12*Math.floor(i/5) + [1,3,6,8,10][i%5], points));

  const toggle = cover.querySelector(".key-hint");
  const guide = cover.querySelector("#key-guide");
  const strip = guide.querySelector(".manual-keys");
  const crt = cover.querySelector(".crt");
  const pitch = crt.querySelector("[data-pitch]");
  const frequency = crt.querySelector("[data-hertz]");
  let whites = 0;
  for (const letter of pianoLetters) {
    const note = pianoMidi(letter);
    const key = document.createElement("button");
    key.type = "button";
    key.dataset.note = note;
    key.textContent = letter.toUpperCase();
    key.setAttribute("aria-label", pitchName(note).replace("♯", " sharp ") + ", " + key.textContent);
    key.setAttribute("aria-keyshortcuts", letter);
    if (pitchName(note).includes("♯")) {
      key.className = "sharp";
      key.style.left = (whites * 12.5) + "%";
    } else whites++;
    strip.append(key);
    keys.get(note).push(key);
  }
  let screenTimer, phrase = "";
  let audio, output, sequence, frame;
  const timers = new Map();

  function ready() {
    audio ||= new Audio();
    if (!output) {
      output = audio.createDynamicsCompressor();
      output.connect(audio.destination);
    }
    if (audio.state === "suspended") audio.resume().catch(stop);
  }

  // Slightly inharmonic overtones and a faster decay on higher partials.
  function strike(note, time, destination, level) {
    const hz = noteFrequency(note);
    for (const [ratio, gain, decay] of [[1,1,1.55], [2.002,.32,.65], [3.01,.12,.3]]) {
      const oscillator = audio.createOscillator();
      const envelope = audio.createGain();
      oscillator.frequency.value = hz * ratio;
      envelope.gain.setValueAtTime(0, time);
      envelope.gain.linearRampToValueAtTime(level * gain, time + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + decay);
      oscillator.connect(envelope).connect(destination);
      oscillator.start(time);
      oscillator.stop(time + decay + .01);
    }
  }

  function light(note) {
    for (const key of keys.get(note)) {
      clearTimeout(timers.get(key));
      key.classList.add("struck");
      timers.set(key, setTimeout(() => key.classList.remove("struck"), 185));
    }
    pitch.textContent = pitchName(note);
    frequency.textContent = Math.round(noteFrequency(note)) + " Hz";
    crt.classList.add("lit");
    clearTimeout(screenTimer);
    screenTimer = setTimeout(() => crt.classList.remove("lit"), 950);
  }

  function stop() {
    if (!sequence) return;
    cancelAnimationFrame(frame);
    const bus = sequence.bus;
    bus.gain.setTargetAtTime(0, audio.currentTime, .015);
    setTimeout(() => bus.disconnect(), 100);
    sequence = null;
    cover.classList.remove("sounding");
    button.setAttribute("aria-pressed", "false");
    label.textContent = "Play the illustration";
    elapsed.textContent = "0:16";
    bars.forEach(bar => bar.classList.remove("past"));
    cover.querySelectorAll(".struck").forEach(key => key.classList.remove("struck"));
    crt.classList.remove("lit");
  }

  function perform(note) {
    stop();
    ready();
    strike(note, audio.currentTime, output, .125);
    light(note);
    // First five digits of pi as scale degrees, starting on C.
    phrase = (phrase + (pianoLetters[note - 60] || " ")).slice(-5);
    if (phrase === "dafag") {
      pitch.textContent = "π";
      frequency.textContent = "3.14159265…";
      clearTimeout(screenTimer);
      screenTimer = setTimeout(() => crt.classList.remove("lit"), 2400);
    }
  }

  // Eight bars, a new voicing for each edition. Audio runs on the
  // audio clock. Animation frames only synchronise the printed keys.
  function start() {
    phrase = "";
    ready();
    const night = document.documentElement.dataset.theme === "dark";
    const roots = night ? [5,3,0,4,5,3,1,5] : [0,4,5,3,0,1,4,0];
    const melody = night ? [16,14,12,11,9,10,9,7] : [11,13,14,16,18,16,15,14];
    const bus = audio.createGain();
    bus.connect(output);
    const first = audio.currentTime + .045;
    const events = [];
    roots.forEach((root, measure) => {
      [root,root+4,root+7,root+9,root+4,root+7,root+9,root+7].forEach((index, eighth) => {
        if (measure === 7 && eighth > 3) return;
        const time = first + measure * 2 + eighth / 4;
        strike(whiteMidi(index), time, bus, eighth ? .046 : .085);
        events.push({ index, time });
        if (eighth === 0 || (eighth === 5 && measure !== 7)) {
          const lead = melody[measure] + (eighth ? 2 : 0);
          strike(whiteMidi(lead), time, bus, .09);
          events.push({ index: lead, time });
        }
      });
    });
    sequence = {bus};
    button.setAttribute("aria-pressed", "true");
    label.textContent = "Stop playing";
    cover.classList.add("sounding");
    let last = -1;
    function tick() {
      const position = Math.max(0, audio.currentTime - first);
      if (position >= 16) return stop();
      while (events.length && events[0].time <= audio.currentTime) light(whiteMidi(events.shift().index));
      const step = Math.floor(position * bars.length / 16);
      if (step !== last) {
        bars[step].classList.add("past");
        last = step;
      }
      elapsed.textContent = "0:" + String(Math.floor(position)).padStart(2, "0");
      frame = requestAnimationFrame(tick);
    }
    tick();
  }

  function play(action) {
    try { action(); }
    catch {
      stop();
      status.classList.remove("visually-hidden");
      status.textContent = "Sound is unavailable on this device.";
    }
  }

  button.hidden = false;
  cover.querySelector(".manual").hidden = false;
  button.addEventListener("click", () => play(sequence ? stop : start));
  function showGuide(open) {
    guide.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.querySelector("span").textContent = open ? "Hide piano" : "Play it yourself";
  }
  toggle.addEventListener("click", () => showGuide(guide.hidden));
  // Track fingers separately so chords and glissandi both work on touch screens.
  for (const surface of [keyboard, strip]) {
    const contacts = new Map();
    function hit(event, key) {
      const note = key?.dataset.note;
      if (note && note !== contacts.get(event.pointerId)) play(() => perform(+note));
      contacts.set(event.pointerId, note);
    }
    surface.addEventListener("pointerdown", event => {
      if (event.button !== 0 || !event.target.dataset.note) return;
      event.preventDefault();
      if (!cover.contains(document.activeElement)) toggle.focus({preventScroll:true});
      surface.setPointerCapture(event.pointerId);
      hit(event, event.target);
    });
    surface.addEventListener("pointermove", event => {
      if (!contacts.has(event.pointerId)) return;
      const key = document.elementFromPoint(event.clientX, event.clientY);
      hit(event, surface.contains(key) ? key : null);
    });
    surface.addEventListener("lostpointercapture", event => contacts.delete(event.pointerId));
  }
  strip.addEventListener("click", event => {
    if (event.detail === 0 && event.target.dataset.note) play(() => perform(+event.target.dataset.note));
  });
  // Single-character shortcuts are local to the instrument.
  cover.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      stop();
      if (!guide.hidden) { showGuide(false); toggle.focus(); }
      return;
    }
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const note = pianoMidi(event.key);
    if (note !== null) play(() => perform(note));
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  window.addEventListener("pagehide", stop);
})();
