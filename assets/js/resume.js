"use strict";

// One set of typesetting instructions drives the accessible SVG preview
// and the text-based PDF. Coordinates are in points from the top left.
const ResumePress = (() => {
  const width = 595.28, height = 841.89, margin = 36, right = width - margin;
  const fonts = ["Times-Roman", "Times-Bold", "Helvetica", "Helvetica-Bold"];
  // Advance widths for printable ASCII in the four PDF core fonts (1/1000 em).
  const widths = [
    [250,333,408,500,500,833,778,180,333,333,500,564,250,333,250,278,500,500,500,500,500,500,500,500,500,500,278,278,564,564,564,444,921,722,667,667,722,611,556,722,722,333,389,722,611,889,722,722,556,722,667,556,611,722,722,944,722,722,611,333,278,333,469,500,333,444,500,444,500,444,333,500,500,278,278,500,278,778,500,500,500,500,333,389,278,500,500,722,500,500,444,480,200,480,541],
    [250,333,555,500,500,1000,833,278,333,333,500,570,250,333,250,278,500,500,500,500,500,500,500,500,500,500,333,333,570,570,570,500,930,722,667,722,722,667,611,778,778,389,500,778,667,944,722,778,611,778,722,556,667,722,722,1000,722,722,667,333,278,333,581,500,333,500,556,444,556,444,333,500,556,278,333,556,278,833,556,500,556,556,444,389,333,556,500,722,500,500,444,394,220,394,520],
    [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
    [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584],
  ];
  const ink = "#201c18", quiet = "#534c45", red = "#862e20";
  const presets = {
    systems: ["xv6", "mini-c-compiler", "bachelors-thesis"],
    research: ["bachelors-thesis", "land_cover_mapping", "label_noise", "clustering_visualizer"],
    apps: ["intent", "paradime", "ccd_website", "movrev"],
  };
  function defaults(data, focus) {
    const sections = ["Experience", "Open source", "Skills", "Education", "Honors"];
    if (focus === "full") sections.push("Leadership", "Coursework");
    return { focus, sections, projects: presets[focus] || data.projects.map(p => p.id) };
  }

  const clean = value => String(value).replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-").replace(/\s+/g, " ").trim();
  function measure(text, font, size) {
    return [...text].reduce((sum, char) => sum + (widths[font][char.charCodeAt(0) - 32] || 650), 0) * size / 1000;
  }
  function wrap(text, space, font, size) {
    const lines = [];
    let line = "";
    for (let word of clean(text).split(" ")) {
      const next = line ? line + " " + word : word;
      if (measure(next, font, size) <= space) { line = next; continue; }
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (measure(line + char, font, size) > space) { lines.push(line); line = ""; }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function layout(data, choice) {
    const pages = [[]], full = choice.focus === "full";
    const {author} = data;
    let y = margin, page = pages[0];
    const place = (text, x, baseline, font, size, color = ink, url) => {
      const content = clean(text);
      page.push({text:content, x, y:baseline, font, size, color, url, w:measure(content, font, size)});
    };
    const rule = (x, baseline, end, color, thickness) => page.push({x, y:baseline, end, color, thickness});
    place(author.name, margin, y+21, 1, 28);
    place(data.location, right-measure(data.location, 2, 10), y+20, 2, 10, quiet);
    let contactX = margin;
    for (const [value, href] of [
      [author.email, "mailto:" + author.email],
      ["github.com/" + author.github, "https://github.com/" + author.github],
      ["linkedin.com/in/" + author.linkedin, "https://www.linkedin.com/in/" + author.linkedin + "/"],
    ]) {
      place(value, contactX, y+39, 2, 9.5, red, href);
      contactX += measure(value,2,9.5) + 21;
    }
    y += 48;
    rule(margin, y, right, ink, 1.5);
    const groups = [];
    function group(name, items) {
      if (items.length && (name === "Projects" || choice.sections.includes(name))) groups.push({name, items});
    }
    group("Experience", data.experience.map(job => ({
      title: job.company + "  /  " + job.role, date: job.period,
      bullets: job.highlights.slice(0, full ? undefined : 3)
    })));
    group("Open source", data.contributions.map(c => ({
      title:c.name, url:c.url, body:c.summary, links:c.links
    })));
    const projects = choice.projects.map(id => data.projects.find(p => p.id === id)).filter(Boolean);
    group("Projects", projects.map(p => ({title:p.title, body:p.description, url:p.url})));
    group("Skills", data.skills.map(s => ({
      inline: s.group + " - " + s.items.slice(0, full ? undefined : 6).join(", ")
    })));
    group("Education", data.education.schools.slice(0, full ? undefined : 1).map(s => ({
      title:s.institution, date:s.period, body:s.degree + "  ·  " + s.result
    })));
    group("Honors", data.honors.slice(0, full ? undefined : 2).map(h => ({
      inline:h.title + " (" + h.period + ") - " + h.description
    })));
    group("Leadership", data.leadership.map(item => ({
      title:item.role + ", " + item.organization, body:item.summary, date:item.period
    })));
    group("Coursework", [{inline:data.education.coursework.join(", ")}]);

    // Measure a whole entry before placing it. Keep a heading and its first
    // entry on the same sheet and repeat the heading after a page break.
    const lineHeight = full ? 11.85 : 12.5;
    for (const {name, items} of groups) {
      let heading = true;
      for (const item of items) {
        const label = clean(item.date || "");
        const links = item.links || [];
        const reserved = label ? measure(label,2,9)+14 :
          links.reduce((w,l) => w+measure(l.label,2,9)+12,0);
        const titles = wrap(item.title || "", right-margin-reserved,1,11.5);
        const lines = [];
        for (const paragraph of item.bullets || [item.body || item.inline]) {
          const indent = item.bullets ? 10 : 0;
          wrap(paragraph, right-margin-indent, 0, 10.5).forEach((text, i) => {
            lines.push({text, indent, bullet:indent && i === 0});
          });
        }
        const block = (titles.length + lines.length)*lineHeight + (titles.length ? (full ? 4 : 6) : (full ? 1 : 2));
        function nextPage() {
          page = [];
          pages.push(page);
          place(author.name, margin, margin+7, 1, 12);
          place("Page " + pages.length, right-32, margin+7, 2, 9, quiet);
          y = margin+14;
          rule(margin, y, right, ink, 1);
        }
        function section() {
          y += full ? 15 : 18;
          place(name.toUpperCase(), margin, y, 3, 9, red);
          rule(margin+measure(name.toUpperCase(),3,9)+9, y-3, right, "#b9b2a8", .55);
          y += full ? 5 : 7;
          heading = false;
        }
        if (y + block + (heading ? 25 : 0) > height-margin) { nextPage(); heading = true; }
        if (heading) section();
        if (label) place(label, right-reserved+14, y+10, 2, 9, quiet);
        let linkX = right-reserved;
        for (const link of links) {
          linkX += 12;
          place(link.label, linkX, y+10, 2, 9, red, link.url);
          linkX += measure(link.label,2,9);
        }
        for (const title of titles) {
          place(title, margin, y+10, 1, 11.5, item.url ? red : ink, item.url);
          y += lineHeight;
        }
        for (const line of lines) {
          if (y + lineHeight > height-margin) { nextPage(); section(); }
          if (line.bullet) place("-", margin, y+10, 1, 10.5);
          place(line.text, margin+line.indent, y+10, 0, 10.5);
          y += lineHeight;
        }
        y += titles.length ? (full ? 4 : 6) : (full ? 1 : 2);
      }
    }
    return pages;
  }

  // PDF 1.4, using the built-in text fonts and URI annotations. All emitted
  // bytes are ASCII (including escaped WinAnsi text), so xref offsets are exact.
  const number = value => Number(value.toFixed(3));
  const literal = value => "(" + [...value].map(ch => {
    const n = ch.codePointAt(0);
    if (n < 32 || n > 126 || "()\\".includes(ch)) {
      if (n > 255) throw new RangeError("Use Print for characters outside Latin-1");
      return "\\" + n.toString(8).padStart(3, "0");
    }
    return ch;
  }).join("") + ")";
  const color = hex => hex.slice(1).match(/../g).map(pair => number(parseInt(pair,16)/255)).join(" ");
  const safe = url => /^(https:\/\/|mailto:)/i.test(url || "");
  function pdf(pages) {
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
    const add = body => objects.push(body) + " 0 R";
    const resources = fonts.map((name,i) => "/F"+i+" "+add(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`
    )).join(" ");
    const kids = pages.map(page => {
      const links = [], stream = [];
      for (const item of page) {
        const x = number(item.x), y = number(height-item.y), c = color(item.color);
        if (item.end) {
          stream.push(`${c} RG ${item.thickness} w ${x} ${y} m ${number(item.end)} ${y} l S`);
          continue;
        }
        stream.push(`BT ${c} rg /F${item.font} ${item.size} Tf ${x} ${y} Td ${literal(item.text)} Tj ET`);
        if (safe(item.url)) {
          const rect = [x,y-2,x+item.w,y+item.size].map(number).join(" ");
          links.push(add(`<< /Type /Annot /Subtype /Link /Rect [${rect}] /Border [0 0 0] /A << /S /URI /URI ${literal(encodeURI(item.url))} >> >>`));
        }
      }
      const content = stream.join("\n") + "\n";
      const ref = add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
      return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /Font << ${resources} >> >> /Annots [${links.join(" ")}] /Contents ${ref} >>`);
    });
    objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(" ")}] >>`;
    let result = "%PDF-1.4\n";
    const offsets = [];
    objects.forEach((body,index) => {
      offsets.push(String(result.length).padStart(10,"0") + " 00000 n \n");
      result += `${index+1} 0 obj\n${body}\nendobj\n`;
    });
    const start = result.length, size = objects.length + 1;
    return result + `xref\n0 ${size}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  }

  function preview(items, index) {
    function svg(name, attrs) {
      const el = document.createElementNS("http://www.w3.org/2000/svg", name);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
      return el;
    }
    const sheet = svg("svg", {viewBox:`0 0 ${width} ${height}`, role:"group", "aria-label":"Page " + (index+1)});
    for (const item of items) {
      const {x, y, color, end, thickness, size, font, url, text} = item;
      if (end) {
        sheet.append(svg("line", {x1:x, y1:y, x2:end, y2:y, stroke:color, "stroke-width":thickness}));
        continue;
      }
      const line = svg("text", {x,y, fill:color, "font-family":font < 2 ? "Times New Roman, serif" : "Arial, sans-serif",
        "font-weight":font%2 ? 700 : 400, "font-size":size, textLength:item.w, lengthAdjust:"spacingAndGlyphs"});
      line.textContent = text;
      if (safe(url)) {
        const link = svg("a", {href:url});
        link.append(line);
        sheet.append(link);
      } else sheet.append(line);
    }
    return sheet;
  }

  function init(root, data) {
    const form = root.querySelector("form");
    const focus = form.elements.namedItem("focus");
    const sheets = root.querySelector(".proof-pages");
    const download = root.querySelector("[data-pdf]");
    const count = root.querySelector("[data-count]");
    const zoom = root.querySelector("[data-zoom]");
    const failure = root.querySelector("[data-failure]");
    const selected = name => [...form.querySelectorAll('input[name="'+name+'"]:checked')].map(el => el.value);
    let blob;
    function render() {
      const choice = {focus:focus.value, sections:selected("section"), projects:selected("project")};
      const pages = layout(data, choice);
      sheets.replaceChildren(...pages.map(preview));
      count.textContent = pages.length + (pages.length === 1 ? " page" : " pages") + " · A4";
      root.querySelector("[data-picked]").textContent = "(" + choice.projects.length + ")";
      if (blob) URL.revokeObjectURL(blob);
      failure.hidden = true;
      download.removeAttribute("href");
      download.hidden = !choice.sections.length && !choice.projects.length;
      if (download.hidden) { count.textContent = "Choose a section or project"; return; }
      try {
        blob = URL.createObjectURL(new Blob([pdf(pages)], {type:"application/pdf"}));
        download.href = blob;
        download.download = "Prakhar-Pandey-" + focus.value + ".pdf";
      } catch {
        download.hidden = true;
        failure.hidden = false;
      }
    }
    function preset() {
      const choice = defaults(data,focus.value);
      for (const input of form.querySelectorAll("input")) {
        input.checked = (input.name === "section" ? choice.sections : choice.projects).includes(input.value);
      }
      render();
    }
    form.addEventListener("change", event => event.target === focus ? preset() : render());
    form.addEventListener("reset", () => requestAnimationFrame(preset));
    zoom.addEventListener("click", () => {
      const enlarged = sheets.classList.toggle("zoom");
      zoom.setAttribute("aria-pressed", String(enlarged));
      zoom.textContent = enlarged ? "Fit page" : "Zoom in";
    });
    preset();
    root.querySelector(".press-room").hidden = false;
  }
  return {defaults, layout, pdf, init, width, height};
})();

if (typeof module !== "undefined") module.exports = ResumePress;
if (typeof document !== "undefined") {
  const root = document.querySelector("[data-resume]");
  try {
    ResumePress.init(root, JSON.parse(document.getElementById("resume-data").textContent));
  } catch {
    root.querySelector("[data-failure]").hidden = false;
  }
}
