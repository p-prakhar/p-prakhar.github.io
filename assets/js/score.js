// The desk engraving is 1536 × 1024. Each pair marks the top and foot
// of a white-key boundary, following the perspective of the drawing.
(() => {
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
  const scale = [0, 2, 4, 5, 7, 9, 11];
  const midi = index => 48 + scale[index % 7] + 12 * Math.floor(index / 7);
  const keys = boundaries.slice(1).map(([x,y,u,v], index) => {
    const [a,b,c,d] = boundaries[index];
    const key = document.createElementNS(keyboard.namespaceURI, "polygon");
    key.setAttribute("points", [a,b,x,y,u,v,c,d].join(" "));
    key.dataset.key = index;
    keyboard.appendChild(key);
    return key;
  });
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
  function strike(index, time, destination, level) {
    const hz = noteFrequency(midi(index));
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

  function light(index) {
    const key = keys[index];
    clearTimeout(timers.get(key));
    key.classList.add("struck");
    timers.set(key, setTimeout(() => key.classList.remove("struck"), 185));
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
    keys.forEach(key => key.classList.remove("struck"));
  }

  function perform(index) {
    stop();
    ready();
    strike(index, audio.currentTime, output, .125);
    light(index);
  }

  // Eight bars, a new voicing for each edition. Audio runs on the
  // audio clock. Animation frames only synchronise the printed keys.
  function start() {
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
        strike(index, time, bus, eighth ? .046 : .085);
        events.push({ index, time });
        if (eighth === 0 || (eighth === 5 && measure !== 7)) {
          const lead = melody[measure] + (eighth ? 2 : 0);
          strike(lead, time, bus, .09);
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
      while (events.length && events[0].time <= audio.currentTime) light(events.shift().index);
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
  cover.querySelector(".key-hint").hidden = false;
  button.addEventListener("click", () => play(sequence ? stop : start));
  keyboard.addEventListener("pointerdown", event => {
    if (event.target.dataset.key != null) play(() => perform(+event.target.dataset.key));
  });
  keyboard.addEventListener("pointerover", event => {
    if (event.pointerType === "mouse" && event.buttons === 1 && event.target.dataset.key != null) {
      play(() => perform(+event.target.dataset.key));
    }
  });
  // Single-letter shortcuts only operate with focus inside the instrument.
  cover.addEventListener("keydown", event => {
    if (event.key === "Escape") stop();
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = "asdfghjk".indexOf(event.key.toLowerCase());
    if (key >= 0) play(() => perform(key + 7));
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  window.addEventListener("pagehide", stop);
})();
