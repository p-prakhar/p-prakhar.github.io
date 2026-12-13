"use strict";

// One set of typesetting instructions drives the accessible SVG preview
// and the text-based PDF. Coordinates are in points from the top left.
const ResumePress = (() => {
  const width = 595.28, height = 841.89, margin = 36, right = width - margin;
  // The same Computer Modern outlines and advance widths drive SVG and PDF.
  const fonts = typeof module === "undefined" ? pressFonts : require("./press-fonts.js");
  const extras = "‘’“”•–—";
  const win = ch => extras.includes(ch) ? 145 + extras.indexOf(ch) : ch.codePointAt(0);
  const ink = "#000000";
  const [regular, bold, italic, caps] = [0, 1, 2, 3];
  for (const font of fonts) {
    const bytes = Uint8Array.from(atob(font.data), c => c.charCodeAt(0));
    const hex = Array.from(bytes, b => b.toString(16).padStart(2,"0")).join("") + ">";
    font.data = {bytes, hex};
    if (typeof document !== "undefined" && typeof FontFace !== "undefined") {
      document.fonts.add(new FontFace(font.name, bytes));
    }
  }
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

  const clean = value => String(value).replace(/\s+/g, " ").trim();
  function measure(text, font, size) {
    return [...text].reduce((sum, char) => sum + (fonts[font].widths[win(char) - 32] || 650), 0) * size / 1000;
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
    // Keep a short ending with its preceding words when there is room.
    if (lines.length > 1) {
      const last = lines.length - 1;
      const words = lines[last-1].split(" ");
      while (words.length > 1 && measure(lines[last],font,size) < Math.min(105,space*.28)) {
        const longer = words.at(-1) + " " + lines[last];
        if (measure(longer,font,size) > space) break;
        lines[last] = longer;
        words.pop();
      }
      lines[last-1] = words.join(" ");
    }
    return lines;
  }

  // Match Jake's Resume (jakegut/resume) on A4. Use a little more space
  // between entries when the selected material fits comfortably on one page.
  function layout(data, choice) {
    const full = choice.focus === "full";
    const target = full ? 2 : 1;
    let sheets;
    for (const size of [10.5, 10.25, 10, 9.75, 9.5, 9.25, 9]) {
      sheets = typeset(data, choice, size);
      if (sheets.length <= target) break;
    }
    return sheets;
  }

  function typeset(data, choice, size) {
    const pages = [[]], full = choice.focus === "full";
    const {author} = data;
    const left = margin + 10, inner = right - 4, span = inner - left;
    const titleSize = size + 1;
    const leading = size * 1.19;
    const gap = 3 + (size - 9) * 2;
    const headingHeight = 21 + gap;
    let y = margin, page = pages[0];
    function rule(x, baseline, end, thickness = .5) {
      page.push({x, y:baseline, end, color:ink, thickness});
    }
    function place(text, x, baseline, font, pt, url, underline = false) {
      const w = measure(text, font, pt);
      page.push({text, x, y:baseline, font, size:pt, color:ink, url, w});
      if (underline) rule(x, baseline+1.8, x+w, .4);
      return x+w;
    }
    const nameSize = 25;
    place(author.name, (width-measure(author.name,caps,nameSize))/2, y+18, caps, nameSize);
    const contact = [
      [data.location],
      [author.email, "mailto:" + author.email],
      ["linkedin.com/in/" + author.linkedin, "https://www.linkedin.com/in/" + author.linkedin + "/"],
      ["github.com/" + author.github, "https://github.com/" + author.github],
    ];
    const sep = measure("|", regular, 10) + 10;
    const contactWidth = contact.reduce((w,[label]) => w+measure(label,regular,10), 0) + sep * (contact.length-1);
    let contactX = (width - contactWidth)/2;
    contact.forEach(([value,href], i) => {
      if (i) contactX = place("|", contactX+5, y+34, regular, 10) + 5;
      contactX = place(value, contactX, y+34, regular, 10, href, !!href);
    });
    y += 38;
    const groups = [];
    function group(key, items, label = key) {
      if (items.length && (key === "Projects" || choice.sections.includes(key))) {
        groups.push({name:label, items});
      }
    }
    const dates = value => clean(value || "").replace(/ — /g, " – ");
    group("Education", data.education.schools.slice(0, full ? undefined : 1).map(s => ({
      title:s.institution, date:s.location, subtitle:s.degree + " · " + s.result, detail:dates(s.period)
    })));
    group("Experience", data.experience.map(job => ({
      title:job.role, date:dates(job.period), subtitle:job.company, detail:job.location,
      bullets:job.highlights.slice(0, full ? undefined : 3)
    })));
    group("Open source", data.contributions.map(c => ({
      title:c.name, url:c.url, bullets:[c.summary], links:c.links
    })), "Open Source");
    const projects = choice.projects.map(id => data.projects.find(p => p.id === id)).filter(Boolean);
    group("Projects", projects.map(p => ({
      title:p.title, bullets:[p.description], url:p.url, tools:p.tools || []
    })));
    group("Skills", data.skills.map(s => ({
      label:s.group + ":", body:s.items.slice(0, full ? undefined : 6).join(", ")
    })), "Technical Skills");
    group("Honors", data.honors.slice(0, full ? undefined : 2).map(h => ({
      label:h.title, body:"(" + h.period + ") – " + h.description
    })));
    group("Leadership", data.leadership.map(item => ({
      title:item.role, subtitle:item.organization, bullets:[item.summary], date:dates(item.period)
    })));
    group("Coursework", [{body:data.education.coursework.join(", ")}]);

    // A row contains fragments sharing a baseline. Measure each entry before
    // committing any of its rows so dates, headings and bullets stay together.
    function rowsFor(item) {
      const rows = [];
      function row(...fragments) { rows.push(fragments); }
      const run = (text, x, font = regular, pt = size, url, underline) => [text,x,font,pt,url,underline];
      if (item.title) {
        const links = item.links || [];
        const date = item.date || "";
        const reserved = date ? measure(date,regular,titleSize) :
          links.reduce((w,l) => w+measure(l.label,regular,size)+10, 0);
        const titles = wrap(item.title, span-reserved-8, bold, titleSize);
        for (const title of titles) row(run(title,left,bold,titleSize,item.url));
        if (date) rows[0].push(run(date,inner-reserved,regular,titleSize));
        let linkX = inner-reserved;
        for (const link of links) {
          linkX += 10;
          rows[0].push(run(link.label,linkX,regular,size,link.url,true));
          linkX += measure(link.label,regular,size);
        }
        if (item.tools?.length) {
          const start = left + measure(titles.at(-1),bold,titleSize) + 5;
          const x = start + measure("|",regular,size) + 5;
          const tools = [];
          for (const tool of item.tools) {
            if (x+measure([...tools,tool].join(", "),italic,size) > inner-2) break;
            tools.push(tool);
          }
          if (tools.length) rows.at(-1).push(run("|",start), run(tools.join(", "),x,italic));
        }
        if (item.subtitle) {
          const end = inner - measure(item.detail || "",italic,size);
          const first = rows.length;
          for (const text of wrap(item.subtitle,end-left-8,italic,size)) row(run(text,left,italic));
          if (item.detail) rows[first].push(run(item.detail,end,italic));
        }
      }
      for (const bullet of item.bullets || []) {
        wrap(bullet, span-21, regular, size).forEach((text,i) => {
          if (i) row(run(text,left+20));
          else row(run("•",left+8,regular,size*.83), run(text,left+20));
        });
      }
      if (item.body) {
        const label = item.label || "";
        const inset = label ? measure(label,bold,size)+4 : 0;
        const lines = wrap(item.body,span-inset,regular,size);
        if (label) row(run(label,left,bold),run(lines.shift(),left+inset));
        // Subsequent lines can use the entire measure.
        for (const text of wrap(lines.join(" "),span,regular,size)) row(run(text,left));
      }
      return rows;
    }
    function nextPage() {
      page = [];
      pages.push(page);
      const folio = "Page " + pages.length;
      place(author.name,margin,margin+7,caps,13);
      place(folio,right-measure(folio,regular,10),margin+7,regular,10);
      y = margin+10;
    }
    function heading(name) {
      y += headingHeight;
      place(name, margin, y-7, caps, 14);
      rule(margin, y-4, right);
    }
    for (const {name,items} of groups) {
      let first = true;
      for (const item of items) {
        const rows = rowsFor(item);
        const block = rows.length * leading;
        if (y + block + (first ? headingHeight : 0) > height-margin &&
            block <= height-2*margin-10-headingHeight) {
          nextPage();
          first = true;
        }
        if (y + headingHeight + leading > height-margin && first) nextPage();
        if (first) heading(name);
        first = false;
        for (const row of rows) {
          if (y + leading > height-margin) { nextPage(); heading(name); }
          for (const [text,x,font,pt,url,underline] of row) {
            place(text,x,y+size,font,pt,url,underline);
          }
          y += leading;
        }
        y += item.title ? gap : 1;
      }
      y -= 2;
    }
    return pages;
  }

  // PDF 1.4, using embedded TrueType fonts and URI annotations. All emitted
  // bytes are ASCII (including escaped WinAnsi text), so xref offsets are exact.
  const number = value => Number(value.toFixed(3));
  const literal = value => "(" + [...value].map(ch => {
    const n = win(ch);
    if (n < 32 || n > 126 || "()\\".includes(ch)) {
      if (!fonts[0].widths[n-32]) throw new RangeError("Unsupported résumé character");
      return "\\" + n.toString(8).padStart(3, "0");
    }
    return ch;
  }).join("") + ")";
  const color = hex => hex.slice(1).match(/../g).map(pair => number(parseInt(pair,16)/255)).join(" ");
  const safe = url => /^(https:\/\/|mailto:)/i.test(url || "");
  function pdf(pages) {
    const objects = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
    const add = body => objects.push(body) + " 0 R";
    // Preserve the text layer (including bullets and punctuation) for copy,
    // search and résumé parsers, independent of the viewer's installed fonts.
    const cmap = [
      "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
      "/CMapName /Press-UCS def /CMapType 2 def",
      "1 begincodespacerange <00> <FF> endcodespacerange",
      "2 beginbfrange <20> <7E> <0020> <B7> <B7> <00B7> endbfrange",
      extras.length + " beginbfchar",
      ...[...extras].map(ch => "<"+win(ch).toString(16)+"> <"+ch.codePointAt(0).toString(16)+">"),
      "endbfchar endcmap CMapName currentdict /CMap defineresource pop end end\n"
    ].join("\n");
    const unicode = add("<< /Length "+cmap.length+" >>\nstream\n"+cmap+"endstream");
    const resources = fonts.map(({name,widths,bounds,data},i) => {
      const file = add("<< /Length "+data.hex.length+" /Length1 "+data.bytes.length+
        " /Filter /ASCIIHexDecode >>\nstream\n"+data.hex+"\nendstream");
      const desc = add("<< /Type /FontDescriptor /FontName /"+name+
        " /Flags "+(i === italic ? 98 : 34)+" /ItalicAngle "+(i === italic ? -14 : 0)+
        " /FontBBox ["+bounds.join(" ")+"] /Ascent 800 /Descent -250 /CapHeight 683"+
        " /StemV "+(i === bold ? 120 : 70)+" /FontFile2 "+file+" >>");
      return "/F"+i+" "+add("<< /Type /Font /Subtype /TrueType /BaseFont /"+name+
        " /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 183 /Widths ["+widths.join(" ")+
        "] /FontDescriptor "+desc+" /ToUnicode "+unicode+" >>");
    }).join(" ");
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
      const line = svg("text", {x,y, fill:color, "font-family":fonts[font].name + ", serif",
        "font-kerning":"none", "font-variant-ligatures":"none", "font-size":size, textLength:item.w, lengthAdjust:"spacingAndGlyphs"});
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
