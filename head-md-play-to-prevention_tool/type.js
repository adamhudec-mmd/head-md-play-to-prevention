/* =====================================================================
   DREAMROT.EXE — TYPE LAB
   Load a font → lower its resolution (pixel grid / low-poly / simplify)
   → draw lowercase as small caps → type with it → export TTF / OTF.
   Uses lib/opentype.min.js (read fonts, write .otf) and ttf.js (write .ttf).
   Shares $, status, images, select, makeSource, makeThumb, download,
   uiMode, dirty, fitCanvas, updateResInfo with app.js.
   ===================================================================== */
(function () {
  'use strict';

  /* -------------------------------------------------------------------
     PARAMETERS
     ------------------------------------------------------------------- */
  const range = (id, label, min, max, step, value, hint = '', unit = '') => ({ type: 'range', id, label, min, max, step, value, hint, unit });
  const choice = (id, label, options, value, hint = '') => ({ type: 'select', id, label, options, value, hint });
  const check = (id, label, value, hint = '') => ({ type: 'check', id, label, value, hint });
  const color = (id, label, value) => ({ type: 'color', id, label, value });

  const GROUPS = [
    { name: 'Resolution', params: [
      choice('resMode', 'Mode', [['Pixel grid', 'pixel'], ['Low-poly', 'lowpoly'], ['Simplify', 'simplify'], ['Original outlines', 'original']], 'pixel',
        'Pixel grid: snap the letters to square pixels\nLow-poly: rebuild every outline from evenly spaced straight cuts\nSimplify: keep the shapes, drop the tiny wobbles (far fewer points)\nOriginal: outlines untouched'),
      range('res', 'Resolution', 3, 80, 1, 14, 'Pixels (or steps) per cap height.\nLower = chunkier, higher = closer to the original'),
      range('bold', 'Pixel boldness', 5, 95, 1, 50, 'How little of a pixel the letter has to cover to switch it on.\nHigher = fatter letters', '%'),
    ]},
    { name: 'Lowercase', params: [
      choice('lcMode', 'a–z', [['Small caps from capitals', 'smallcaps'], ['Same as capitals', 'caps'], ["Keep the font's own", 'own']], 'smallcaps',
        "Small caps: a–z become shrunken capitals\nSame as capitals: a–z look exactly like A–Z\nKeep: use whatever lowercase the font already has"),
      range('lcHeight', 'x-height', 40, 95, 1, 70, 'Height of the lowercase, % of the capitals', '%'),
      range('lcWidth', 'Width', 70, 140, 1, 106, "Width of the lowercase. 100 = the capitals' proportions, more = wider and sturdier", '%'),
    ]},
    { name: 'Spacing', params: [
      range('tracking', 'Letter spacing', -100, 300, 5, 0, 'Extra space around every letter, in thousandths of the font size (baked into the exported font)'),
    ]},
    { name: 'Preview', params: [
      range('size', 'Size', 12, 320, 1, 96, 'Preview size (does not change the font)', 'px'),
      range('lineHeight', 'Line height', 0.7, 2, 0.05, 1.15),
      check('crisp', 'Crisp pixels', true, 'Pixel grid mode: snap the preview size so every font pixel is a whole number of screen pixels'),
      color('ink', 'Ink', '#311538'),
      color('paper', 'Paper', '#fff4fb'),
    ]},
  ];

  const ALL = GROUPS.flatMap((g) => g.params);
  const DEF = Object.fromEntries(ALL.map((p) => [p.id, p.value]));
  const PREVIEW_ONLY = new Set(GROUPS[GROUPS.length - 1].params.map((p) => p.id));
  const st = { ...DEF };
  const ctl = {};

  const SAMPLES = {
    'Play to Prevention': 'Play to Prevention\nPLAY TO PREVENTION — play to prevention',
    Pangram: 'The quick brown fox jumps over the lazy dog.\nTHE QUICK BROWN FOX JUMPS OVER THE LAZY DOG!',
    Alphabet: 'ABCDEFGHIJKLM\nNOPQRSTUVWXYZ\nabcdefghijklm\nnopqrstuvwxyz\n0123456789 !?&@#%',
    Hamburg: 'Hamburgefonstiv\nHAMBURGEFONSTIV\nhamburgefonstiv',
    Accents: 'Příliš žluťoučký kůň úpěl ďábelské ódy.\nVoix ambiguë d’un cœur qui au zéphyr préfère les jattes de kiwis.',
  };
  const STRIP = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ abcdefghijklmnopqrstuvwxyz 0123456789 .,:;!?¿¡&@#%*/\\()[]{}+−=<>_-–— ‘’“”«»€$£¥ ÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ áčďéěíňóřšťúůýž ÀÂÇÈÊËÎÏÔŒÙÛÜ àâçèêëîïôœùûüÿ ÄÖÜẞ äöüß';

  // characters the exported font covers (if the source font has them)
  const CHARSET = (() => {
    const s = [];
    const add = (a, b = a) => { for (let c = a; c <= b; c++) s.push(c); };
    add(0x20, 0x7e); add(0xa0, 0xff); add(0x100, 0x17f); add(0x218, 0x21b);
    [0x131, 0x237, 0x2c6, 0x2c7, 0x2d8, 0x2d9, 0x2da, 0x2db, 0x2dc, 0x2dd, 0x1e9e, 0x2013, 0x2014, 0x2018, 0x2019, 0x201a,
      0x201c, 0x201d, 0x201e, 0x2020, 0x2021, 0x2022, 0x2026, 0x2030, 0x2039, 0x203a, 0x20ac, 0x2122, 0x2212].forEach((c) => add(c));
    return [...new Set(s)].sort((a, b) => a - b);
  })();
  const UPPER_SPECIAL = { 0xdf: 0x1e9e }; // ß → ẞ

  /* -------------------------------------------------------------------
     STATE
     ------------------------------------------------------------------- */
  let src = null;            // the loaded source font
  let srcSeq = 0;
  let previewFace = null, previewFamily = '';
  let buildSeq = 0, buildTimer = 0;
  let comparing = false;
  let inited = false;
  let lastStats = null;
  const geoCache = new Map();

  const typeArea = $('#typeArea');
  const typeStrip = $('#typeStrip');
  const typeStage = $('#typeStage');

  /* -------------------------------------------------------------------
     UI: panel
     ------------------------------------------------------------------- */
  function group(name, html = '', open = true) {
    const det = document.createElement('details');
    det.className = 'group';
    det.open = open;
    det.innerHTML = `<summary>${name}</summary>${html}`;
    return det;
  }

  function row(p) {
    const r = document.createElement('div');
    r.className = 'row';
    const label = document.createElement('label');
    label.textContent = p.label;
    label.title = (p.hint ? p.hint + '\n' : '') + 'Double-click to reset';
    label.addEventListener('dblclick', () => setT(p.id, p.value));
    let input;
    if (p.type === 'range') {
      input = document.createElement('input');
      input.type = 'range';
      input.min = p.min; input.max = p.max; input.step = p.step;
      input.addEventListener('input', () => setT(p.id, +input.value));
      input.addEventListener('dblclick', () => setT(p.id, p.value));
    } else if (p.type === 'select') {
      input = document.createElement('select');
      for (const [n, v] of p.options) input.add(new Option(n, v));
      input.addEventListener('change', () => setT(p.id, input.value));
    } else if (p.type === 'check') {
      input = document.createElement('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => setT(p.id, input.checked));
    } else {
      input = document.createElement('input');
      input.type = 'color';
      input.addEventListener('input', () => setT(p.id, input.value));
    }
    input.title = label.title;
    const output = document.createElement('output');
    r.append(label, input, output);
    ctl[p.id] = { input, output, label, row: r, p };
    return r;
  }

  function buildPanel() {
    const panel = $('#typePanel');
    panel.appendChild(group('Font', `
      <div class="font-info" id="fontInfo">loading demo font…</div>
      <div class="group-actions"><button class="btn small" id="btnLoadFont2">📂 Load font…</button>
        <span class="hint">or drop a .ttf / .otf / .woff anywhere</span></div>`));
    for (const g of GROUPS) {
      const det = group(g.name);
      for (const p of g.params) det.appendChild(row(p));
      if (g.name === 'Preview') {
        const box = document.createElement('div');
        box.className = 'group-actions samples';
        box.innerHTML = '<span class="hint">Sample text:</span>';
        for (const name of Object.keys(SAMPLES)) {
          const b = document.createElement('button');
          b.className = 'btn small';
          b.textContent = name;
          b.addEventListener('click', () => { typeArea.value = SAMPLES[name]; typeArea.focus(); });
          box.appendChild(b);
        }
        det.appendChild(box);
      }
      panel.appendChild(det);
    }
    panel.appendChild(group('Export', `
      <div class="row text"><label for="fontName" title="Family name written into the exported file">Font name</label>
        <input type="text" id="fontName" value="Dreamrot Type" maxlength="40" spellcheck="false"></div>
      <div class="group-actions"><button class="btn" id="btnSaveTTF2">💾 Save TTF</button><button class="btn" id="btnSaveOTF2">💾 Save OTF</button></div>
      <p class="note">The exported font has the same characters as the preview: basic Latin, Western and Central European accents, common punctuation. Kerning and alternate letters from the original are not carried over.</p>
      <p class="note">Only share fonts made from a typeface whose license allows modified versions, such as the SIL Open Font License.</p>`));
    for (const p of ALL) sync(p.id);
    updateVisibility();

    $('#btnLoadFont2').addEventListener('click', () => $('#fontInput').click());
    $('#btnSaveTTF2').addEventListener('click', () => exportFont('ttf'));
    $('#btnSaveOTF2').addEventListener('click', () => exportFont('otf'));
  }

  const fmt = (p, v) => (p.step >= 1 ? String(Math.round(v)) : (+v).toFixed(2)) + (p.unit === '%' ? '%' : '');

  function sync(id) {
    const c = ctl[id];
    const v = st[id];
    if (c.p.type === 'check') c.input.checked = v; else c.input.value = v;
    c.output.textContent = c.p.type === 'range' ? fmt(c.p, v) : '';
    c.label.classList.toggle('changed', v !== c.p.value);
  }

  function setT(id, v) {
    st[id] = v;
    sync(id);
    if (id === 'resMode' || id === 'lcMode') updateVisibility();
    if (PREVIEW_ONLY.has(id)) restyle();
    else scheduleBuild();
  }

  function updateVisibility() {
    const m = st.resMode, lc = st.lcMode;
    const on = { res: m !== 'original', bold: m === 'pixel', crisp: m === 'pixel', lcHeight: lc === 'smallcaps', lcWidth: lc === 'smallcaps' };
    for (const [id, v] of Object.entries(on)) ctl[id].row.classList.toggle('off', !v);
    const resHint = { pixel: 'Pixels per cap height', lowpoly: 'Straight cuts per cap height', simplify: 'Detail kept (per cap height)', original: '' }[m];
    ctl.res.label.title = resHint + '\nLower = chunkier, higher = closer to the original\nDouble-click to reset';
  }

  /* -------------------------------------------------------------------
     SOURCE FONT
     ------------------------------------------------------------------- */
  function nameOf(font, key) {
    const rec = font.names && font.names[key];
    if (!rec) return '';
    const v = rec.en || Object.values(rec).find((x) => typeof x === 'string');
    return typeof v === 'string' ? v.trim() : '';
  }

  async function loadFontBuffer(buf, fileName, isDemo = false) {
    let font;
    try {
      font = opentype.parse(buf);
    } catch (err) {
      status(`could not read ${fileName}: ${err.message}`);
      return false;
    }
    if (!font.supported || !font.tables.cmap) { status(`${fileName}: this font format is not supported`); return false; }

    const upm = font.unitsPerEm;
    const map = font.tables.cmap.glyphIndexMap;
    const glyphOf = (cp) => { const i = map[cp]; return i ? font.glyphs.get(i) : null; };
    const os2 = font.tables.os2;
    let capH = os2 && os2.sCapHeight > 0 ? os2.sCapHeight : 0;
    if (!capH) { const H = glyphOf(0x48); capH = H ? H.getBoundingBox().y2 : 0; }
    if (!capH || capH < upm * 0.2) capH = Math.round(upm * 0.7);

    const family = nameOf(font, 'fontFamily') || nameOf(font, 'preferredFamily') || nameOf(font, 'fullName') || fileName.replace(/\.[^.]+$/, '');
    const faceName = 'TypeLabSource' + (++srcSeq);
    let face = null;
    try {
      face = new FontFace(faceName, buf.slice(0));
      await face.load();
      document.fonts.add(face);
    } catch { face = null; } // compare view just won't work for this font

    if (src && src.face) document.fonts.delete(src.face);
    src = {
      font, glyphOf, upm, capH, family, fileName, isDemo, face, faceName: face ? faceName : '',
      ascender: font.ascender, descender: font.descender, lineGap: (font.tables.hhea && font.tables.hhea.lineGap) || 0,
      xHeight: os2 && os2.sxHeight > 0 ? os2.sxHeight : Math.round(capH * 0.7),
      copyright: nameOf(font, 'copyright'), license: nameOf(font, 'license'), licenseURL: nameOf(font, 'licenseURL'),
      designer: nameOf(font, 'designer'),
      // points per letter, counted like the exported outlines (curves = control + end point)
      avgBefore: avgPoints((cp) => {
        const g = glyphOf(cp);
        return g ? g.path.commands.reduce((n, c) => n + ({ M: 1, L: 1, Q: 2, C: 3 }[c.type] || 0), 0) : 0;
      }),
    };
    geoCache.clear();
    renderFontInfo();
    if (!isDemo) status(`loaded ${family}`);
    await rebuild();
    return true;
  }

  function avgPoints(count) {
    let n = 0, sum = 0;
    for (let cp = 0x41; cp <= 0x5a; cp++) { const k = count(cp); if (k) { sum += k; n++; } }
    return n ? Math.round(sum / n) : 0;
  }

  function renderFontInfo() {
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const lic = src.license || src.licenseURL || '';
    const open = /open font license|\bOFL\b|apache license|ubuntu font licen[cs]e|public domain|\bCC0\b/i.test(lic + ' ' + src.licenseURL);
    const used = CHARSET.filter((cp) => src.glyphOf(cp)).length;
    $('#fontInfo').innerHTML = `
      <b>${esc(src.family)}</b>${src.isDemo ? ' <span class="hint">(demo font)</span>' : ''}<br>
      ${src.font.numGlyphs} glyphs, ${used} of them used · cap height ${src.capH} / ${src.upm}<br>
      <span class="hint">A–Z: about ${src.avgBefore} points per letter</span>
      <div class="lic ${open ? 'ok' : 'warn'}" title="${esc(lic)}">${open ? '✔ open license: modified versions may be shared' : '⚠ check this font’s license before you share a modified version'}
        <br><span class="hint">${esc(lic.slice(0, 120) || 'no license info in the file')}${lic.length > 120 ? '…' : ''}</span></div>`;
  }

  async function loadFontFile(file) {
    setMode('type');
    if (/\.woff2$/i.test(file.name)) { status('WOFF2 can’t be read here: use the .ttf, .otf or .woff version of the font'); return; }
    status(`reading ${file.name}…`);
    await loadFontBuffer(await file.arrayBuffer(), file.name);
  }

  function loadDemo() {
    const d = window.DEMO_FONT;
    if (!d) { $('#fontInfo').textContent = 'No demo font found. Load a font to start.'; return; }
    const bin = atob(d.b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    loadFontBuffer(u8.buffer, d.file, true);
  }

  /* -------------------------------------------------------------------
     GEOMETRY
     ------------------------------------------------------------------- */
  const cellSize = () => Math.max(1, Math.round(src.capH / st.res));

  function scaleCmds(cmds, sx, sy) {
    if (sx === 1 && sy === 1) return cmds;
    return cmds.map((c) => {
      const o = { type: c.type };
      if ('x' in c) { o.x = c.x * sx; o.y = c.y * sy; }
      if ('x1' in c) { o.x1 = c.x1 * sx; o.y1 = c.y1 * sy; }
      if ('x2' in c) { o.x2 = c.x2 * sx; o.y2 = c.y2 * sy; }
      return o;
    });
  }

  // --- pixel grid: rasterise with supersampling, threshold, trace the cells ---
  const rc = document.createElement('canvas');
  const rctx = rc.getContext('2d', { willReadFrequently: true });

  function pixelize(cmds, cell, thr) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const grow = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
    for (const c of cmds) {
      if ('x' in c) grow(c.x, c.y);
      if ('x1' in c) grow(c.x1, c.y1);
      if ('x2' in c) grow(c.x2, c.y2);
    }
    if (x0 === Infinity) return [];
    const gx0 = Math.floor(x0 / cell) - 1, gy0 = Math.floor(y0 / cell) - 1;
    const cols = Math.ceil(x1 / cell) + 1 - gx0, rows = Math.ceil(y1 / cell) + 1 - gy0;
    // the canvas already antialiases (alpha ≈ how much of a pixel is covered), so a little
    // supersampling is enough; reading big canvases back (getImageData) is the slow part
    const SS = Math.max(2, Math.min(6, Math.floor(200 / Math.max(cols, rows))));
    const W = cols * SS, H = rows * SS;
    if (rc.width < W || rc.height < H) { rc.width = Math.max(rc.width, W); rc.height = Math.max(rc.height, H); }
    rctx.setTransform(1, 0, 0, 1, 0, 0);
    rctx.clearRect(0, 0, W, H);
    rctx.setTransform(SS / cell, 0, 0, -SS / cell, -gx0 * SS, (gy0 + rows) * SS);
    rctx.beginPath();
    for (const c of cmds) {
      if (c.type === 'M') rctx.moveTo(c.x, c.y);
      else if (c.type === 'L') rctx.lineTo(c.x, c.y);
      else if (c.type === 'Q') rctx.quadraticCurveTo(c.x1, c.y1, c.x, c.y);
      else if (c.type === 'C') rctx.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x, c.y);
      else if (c.type === 'Z') rctx.closePath();
    }
    rctx.fillStyle = '#000';
    rctx.fill('nonzero');
    const data = rctx.getImageData(0, 0, W, H).data;
    const grid = new Uint8Array(cols * rows);
    const need = thr * 255 * SS * SS;
    for (let j = 0; j < rows; j++) {            // j = 0 is the bottom row
      const cy = (rows - 1 - j) * SS;
      for (let i = 0; i < cols; i++) {
        let sum = 0;
        for (let y = 0; y < SS; y++) {
          let o = ((cy + y) * W + i * SS) * 4 + 3;
          for (let x = 0; x < SS; x++, o += 4) sum += data[o];
        }
        if (sum >= need) grid[j * cols + i] = 1;
      }
    }
    return traceGrid(grid, cols, rows).map((loop) => loop.map(([gx, gy]) => ({ x: (gx0 + gx) * cell, y: (gy0 + gy) * cell, on: true })));
  }

  // Outline the filled cells: clockwise outer contours, counter-clockwise holes
  // (TrueType convention). Cells touching only at a corner stay separate shapes.
  function traceGrid(grid, cols, rows) {
    const at = (i, j) => i >= 0 && j >= 0 && i < cols && j < rows && grid[j * cols + i] === 1;
    const VW = cols + 1;
    const ex = [], ey = [], edx = [], edy = [];
    const starts = new Map();
    const add = (x, y, dx, dy) => {
      const id = ex.length;
      ex.push(x); ey.push(y); edx.push(dx); edy.push(dy);
      const k = y * VW + x;
      const l = starts.get(k);
      if (l) l.push(id); else starts.set(k, [id]);
    };
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      if (!at(i, j)) continue;
      if (!at(i, j + 1)) add(i, j + 1, 1, 0);       // top: left → right
      if (!at(i + 1, j)) add(i + 1, j + 1, 0, -1);  // right: down
      if (!at(i, j - 1)) add(i + 1, j, -1, 0);      // bottom: right → left
      if (!at(i - 1, j)) add(i, j, 0, 1);           // left: up
    }
    const used = new Uint8Array(ex.length);
    const loops = [];
    for (let s = 0; s < ex.length; s++) {
      if (used[s]) continue;
      const pts = [];
      let e = s;
      for (let guard = 0; guard <= ex.length; guard++) {
        used[e] = 1;
        pts.push([ex[e], ey[e]]);
        const cand = starts.get((ey[e] + edy[e]) * VW + ex[e] + edx[e]);
        let next = cand[0];
        if (cand.length > 1) {                      // saddle: take the right turn
          const rx = edy[e], ry = -edx[e];
          next = cand.find((c) => edx[c] === rx && edy[c] === ry) ?? cand[0];
        }
        if (next === s) break;
        if (used[next]) { const alt = cand.find((c) => !used[c]); if (alt === undefined) break; next = alt; }
        e = next;
      }
      const loop = dropCollinear(pts);
      if (loop.length >= 3) loops.push(loop);
    }
    return loops;
  }

  function dropCollinear(p) {
    const n = p.length, out = [];
    for (let k = 0; k < n; k++) {
      const a = p[(k - 1 + n) % n], b = p[k], c = p[(k + 1) % n];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) out.push(b);
    }
    return out;
  }

  // --- vector modes: flatten curves to polylines ---
  function flatten(cmds, tol) {
    const out = [];
    let cur = null, lx = 0, ly = 0, sx = 0, sy = 0;
    const end = () => {
      if (cur) {
        const a = cur[0], b = cur[cur.length - 1];
        if (cur.length > 1 && a[0] === b[0] && a[1] === b[1]) cur.pop();
        if (cur.length >= 3) out.push(cur);
      }
      cur = null;
    };
    const steps = (len) => Math.max(2, Math.min(24, Math.ceil(len / tol)));
    for (const c of cmds) {
      if (c.type === 'M') { end(); cur = [[c.x, c.y]]; lx = sx = c.x; ly = sy = c.y; continue; }
      if (c.type === 'Z') { end(); lx = sx; ly = sy; continue; }
      if (!cur) cur = [[lx, ly]];
      if (c.type === 'L') cur.push([c.x, c.y]);
      else if (c.type === 'Q') {
        const n = steps(Math.hypot(c.x1 - lx, c.y1 - ly) + Math.hypot(c.x - c.x1, c.y - c.y1));
        for (let k = 1; k <= n; k++) {
          const t = k / n, m = 1 - t;
          cur.push([m * m * lx + 2 * m * t * c.x1 + t * t * c.x, m * m * ly + 2 * m * t * c.y1 + t * t * c.y]);
        }
      } else if (c.type === 'C') {
        const n = steps(Math.hypot(c.x1 - lx, c.y1 - ly) + Math.hypot(c.x2 - c.x1, c.y2 - c.y1) + Math.hypot(c.x - c.x2, c.y - c.y2));
        for (let k = 1; k <= n; k++) {
          const t = k / n, m = 1 - t;
          cur.push([m * m * m * lx + 3 * m * m * t * c.x1 + 3 * m * t * t * c.x2 + t * t * t * c.x,
                    m * m * m * ly + 3 * m * m * t * c.y1 + 3 * m * t * t * c.y2 + t * t * t * c.y]);
        }
      }
      lx = c.x; ly = c.y;
    }
    end();
    return out;
  }

  // evenly spaced points along the outline → faceted "low-poly" letters
  function resample(pl, step) {
    const n = pl.length;
    const seg = new Array(n);
    let total = 0;
    for (let k = 0; k < n; k++) {
      const a = pl[k], b = pl[(k + 1) % n];
      seg[k] = Math.hypot(b[0] - a[0], b[1] - a[1]);
      total += seg[k];
    }
    const m = Math.max(3, Math.round(total / step));
    const d = total / m;
    const out = [];
    let k = 0, acc = 0;
    for (let i = 0; i < m; i++) {
      const target = i * d;
      while (k < n - 1 && acc + seg[k] < target) { acc += seg[k]; k++; }
      const t = seg[k] ? Math.min(1, (target - acc) / seg[k]) : 0;
      const a = pl[k], b = pl[(k + 1) % n];
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    return out;
  }

  // Douglas–Peucker on a closed outline → same shape, far fewer points
  function simplifyClosed(pl, tol) {
    const n = pl.length;
    if (n < 4) return pl;
    let far = 0, fd = -1;
    for (let k = 1; k < n; k++) {
      const d = (pl[k][0] - pl[0][0]) ** 2 + (pl[k][1] - pl[0][1]) ** 2;
      if (d > fd) { fd = d; far = k; }
    }
    const a = dp(pl.slice(0, far + 1), tol);
    const b = dp(pl.slice(far).concat([pl[0]]), tol);
    return a.slice(0, -1).concat(b.slice(0, -1));
  }

  function dp(pts, tol) {
    const n = pts.length;
    if (n < 3) return pts;
    const keep = new Uint8Array(n);
    keep[0] = keep[n - 1] = 1;
    const stack = [[0, n - 1]];
    while (stack.length) {
      const [i0, i1] = stack.pop();
      const [ax, ay] = pts[i0], [bx, by] = pts[i1];
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
      let best = -1, bd = tol * tol;
      for (let k = i0 + 1; k < i1; k++) {
        const [px, py] = pts[k];
        let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
        if (d > bd) { bd = d; best = k; }
      }
      if (best > 0) { keep[best] = 1; stack.push([i0, best], [best, i1]); }
    }
    return pts.filter((_, k) => keep[k]);
  }

  const toContour = (pl) => pl.map(([x, y]) => ({ x: Math.round(x), y: Math.round(y), on: true }));

  // one glyph → { contours, adv } in the current resolution mode (cached)
  function geometry(glyph, sx, sy) {
    const key = `${glyph.index}|${sx}|${sy}|${st.resMode}|${st.res}|${st.bold}`;
    const hit = geoCache.get(key);
    if (hit) return hit;
    const cmds = scaleCmds(glyph.path.commands, sx, sy);
    let contours = [];
    let adv = (glyph.advanceWidth || 0) * sx;
    if (cmds.length) {
      if (st.resMode === 'pixel') {
        contours = pixelize(cmds, cellSize(), 1 - st.bold / 100);
      } else if (st.resMode === 'original') {
        contours = DreamrotTTF.contoursFromCommands(cmds).map((c) => c.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), on: p.on })));
      } else {
        const step = src.capH / st.res;
        const polys = flatten(cmds, Math.max(4, step / 6));
        contours = polys
          .map((pl) => (st.resMode === 'lowpoly' ? resample(pl, step) : simplifyClosed(pl, step / 2)))
          .filter((pl) => pl.length >= 3)
          .map(toContour);
      }
    }
    adv = st.resMode === 'pixel' ? Math.round(adv / cellSize()) * cellSize() : Math.round(adv);
    const out = { contours, adv };
    if (geoCache.size > 6000) geoCache.clear();
    geoCache.set(key, out);
    return out;
  }

  // which source glyph (and scale) draws this character?
  function sourceFor(cp) {
    const own = src.glyphOf(cp);
    if (st.lcMode !== 'own') {
      const ch = String.fromCodePoint(cp);
      if (/\p{Ll}/u.test(ch)) {
        const special = UPPER_SPECIAL[cp];
        const up = special ? String.fromCodePoint(special) : ch.toUpperCase();
        const ug = up.length === 1 && up !== ch ? src.glyphOf(up.codePointAt(0)) : null;
        if (ug) {
          if (st.lcMode === 'caps') return { glyph: ug, sx: 1, sy: 1 };
          const sy = st.lcHeight / 100;
          return { glyph: ug, sx: +(sy * st.lcWidth / 100).toFixed(4), sy };
        }
      }
    }
    return own ? { glyph: own, sx: 1, sy: 1 } : null;
  }

  function notdef() {
    const w = Math.round(src.upm * 0.5), h = Math.round(src.capH), m = Math.round(src.upm * 0.05), t = Math.round(src.upm * 0.06);
    const P = (x, y) => ({ x, y, on: true });
    return {
      name: '.notdef', unicodes: [], advanceWidth: w + 2 * m,
      contours: [
        [P(m, 0), P(m, h), P(m + w, h), P(m + w, 0)],                         // outer, clockwise
        [P(m + t, t), P(m + w - t, t), P(m + w - t, h - t), P(m + t, h - t)], // hole
      ],
    };
  }

  function buildGlyphs() {
    const glyphs = [notdef()];
    const byKey = new Map();
    const pixel = st.resMode === 'pixel';
    const cell = pixel ? cellSize() : 1;
    let track = Math.round((st.tracking / 1000) * src.upm);
    let shift = Math.round(track / 2);
    if (pixel) { track = Math.round(track / cell) * cell; shift = Math.round(track / 2 / cell) * cell; }
    for (const cp of CHARSET) {
      const s = sourceFor(cp);
      if (!s) continue;
      const key = `${s.glyph.index}|${s.sx}|${s.sy}`;
      const same = byKey.get(key);
      if (same) { same.unicodes.push(cp); continue; }
      const geo = geometry(s.glyph, s.sx, s.sy);
      const contours = shift ? geo.contours.map((c) => c.map((p) => ({ x: p.x + shift, y: p.y, on: p.on }))) : geo.contours;
      const g = { name: 'uni' + cp.toString(16).toUpperCase().padStart(4, '0'), unicodes: [cp], advanceWidth: Math.max(0, geo.adv + track), contours };
      byKey.set(key, g);
      glyphs.push(g);
    }
    return glyphs;
  }

  function modeLabel() {
    const res = { pixel: `pixel grid ${st.res}`, lowpoly: `low-poly ${st.res}`, simplify: `simplified ${st.res}`, original: 'original outlines' }[st.resMode];
    const lc = { smallcaps: `small caps ${st.lcHeight}%`, caps: 'lowercase = capitals', own: 'own lowercase' }[st.lcMode];
    return `${res}, ${lc}${st.tracking ? `, spacing ${st.tracking}` : ''}`;
  }

  function fontInfo() {
    const family = ($('#fontName').value || '').trim() || 'Dreamrot Type';
    return {
      familyName: family, styleName: 'Regular', unitsPerEm: src.upm,
      ascender: src.ascender, descender: Math.min(0, src.descender), lineGap: src.lineGap,
      capHeight: src.capH,
      xHeight: st.lcMode === 'smallcaps' ? Math.round(src.capH * st.lcHeight / 100) : st.lcMode === 'caps' ? src.capH : src.xHeight,
      version: 'Version 1.000',
      copyright: src.copyright, license: src.license, licenseURL: src.licenseURL,
      description: `Made with DREAMROT.EXE type lab from ${src.family} (${modeLabel()}).`,
    };
  }

  /* -------------------------------------------------------------------
     BUILD → PREVIEW
     ------------------------------------------------------------------- */
  function scheduleBuild(delay = 70) {
    clearTimeout(buildTimer);
    buildTimer = setTimeout(rebuild, delay);
  }

  async function rebuild() {
    clearTimeout(buildTimer);
    if (!src) return;
    const seq = ++buildSeq;
    const t0 = performance.now();
    let glyphs, ttf, t1;
    try {
      glyphs = buildGlyphs();
      t1 = performance.now();
      ttf = DreamrotTTF.buildTTF(glyphs, fontInfo());
    } catch (err) {
      console.error(err);
      status('type lab error: ' + err.message);
      return;
    }
    const t2 = performance.now();
    const fam = 'TypeLabPreview' + seq;
    const face = new FontFace(fam, ttf.slice(0));
    try {
      await face.load();
    } catch (err) {
      console.error(err);
      if (seq === buildSeq) status('the browser refused the generated font: ' + err.message);
      return;
    }
    const ms = `outlines ${Math.round(t1 - t0)} ms, ttf ${Math.round(t2 - t1)} ms, load ${Math.round(performance.now() - t2)} ms`;
    if (seq !== buildSeq) return;           // a newer build is on its way
    document.fonts.add(face);
    if (previewFace) document.fonts.delete(previewFace);
    previewFace = face;
    previewFamily = fam;

    const letters = glyphs.filter((g) => g.unicodes.some((u) => u >= 0x41 && u <= 0x5a));
    const pts = letters.length ? Math.round(letters.reduce((s, g) => s + g.contours.reduce((a, c) => a + c.length, 0), 0) / letters.length) : 0;
    lastStats = { glyphs: glyphs.length, pts, kb: Math.max(1, Math.round(ttf.byteLength / 1024)), ms };
    restyle();
  }

  function restyle() {
    let size = st.size;
    let lh = st.lineHeight;
    if (st.crisp && st.resMode === 'pixel' && src) {
      const cellEm = cellSize() / src.upm;          // one font pixel, in em
      const k = Math.max(1, Math.round(size * cellEm));
      size = k / cellEm;
      lh = Math.max(k, Math.round((size * st.lineHeight) / k) * k) + 'px';
    }
    const fam = comparing && src && src.faceName ? src.faceName : previewFamily;
    const stack = fam ? `"${fam}", Tahoma, sans-serif` : 'Tahoma, sans-serif';
    typeArea.style.fontFamily = stack;
    typeStrip.style.fontFamily = stack;
    typeArea.style.fontSize = size + 'px';
    typeArea.style.lineHeight = lh;
    let stripSize = Math.max(14, Math.min(48, st.size * 0.4));
    if (st.crisp && st.resMode === 'pixel' && src) {
      const cellEm = cellSize() / src.upm;
      stripSize = Math.max(1, Math.round(stripSize * cellEm)) / cellEm;
    }
    typeStrip.style.fontSize = stripSize + 'px';
    typeStage.style.setProperty('--ink', st.ink);
    typeStage.style.setProperty('--paper', st.paper);
    $('#typeCompareTag').classList.toggle('show', comparing);
    updateTypeInfo();
  }

  function updateTypeInfo() {
    const el = $('#typeInfo');
    if (!src || !lastStats) { el.textContent = '–'; return; }
    const cell = st.resMode === 'pixel' ? ` · 1 pixel = ${cellSize()} units` : '';
    el.textContent = `${lastStats.glyphs} glyphs · A–Z ${lastStats.pts} pts/letter (was ${src.avgBefore})${cell} · TTF ${lastStats.kb} KB`;
    el.title = lastStats.ms;
  }

  /* -------------------------------------------------------------------
     EXPORT
     ------------------------------------------------------------------- */
  function exportFont(kind) {
    if (!src) { status('load a font first'); return; }
    const info = fontInfo();
    const glyphs = buildGlyphs();
    const base = info.familyName.replace(/[^A-Za-z0-9_-]+/g, '') || 'DreamrotType';
    const tag = { pixel: `px${st.res}`, lowpoly: `poly${st.res}`, simplify: `simple${st.res}`, original: 'orig' }[st.resMode];
    try {
      if (kind === 'ttf') {
        download(new Blob([DreamrotTTF.buildTTF(glyphs, info)], { type: 'font/ttf' }), `${base}-${tag}.ttf`);
      } else {
        download(new Blob([buildOTF(glyphs, info)], { type: 'font/otf' }), `${base}-${tag}.otf`);
      }
      status(`saved ${base}-${tag}.${kind} ✔`);
    } catch (err) {
      console.error(err);
      status(`could not build the ${kind.toUpperCase()}: ${err.message}`);
    }
  }

  function buildOTF(glyphs, info) {
    const otGlyphs = glyphs.map((g) => {
      const path = new opentype.Path();
      for (const c of g.contours) {
        let k = c.findIndex((p) => p.on);
        if (k < 0) continue;
        const pts = c.slice(k).concat(c.slice(0, k));   // start on an on-curve point
        path.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i <= pts.length; i++) {
          const p = pts[i % pts.length];
          if (p.on) { if (i < pts.length) path.lineTo(p.x, p.y); continue; }
          const n = pts[(i + 1) % pts.length];
          const end = n.on ? n : { x: (p.x + n.x) / 2, y: (p.y + n.y) / 2 };
          path.quadraticCurveTo(p.x, p.y, end.x, end.y);
          if (n.on) i++;
        }
        path.closePath();
      }
      const glyph = new opentype.Glyph({ name: g.name, unicode: g.unicodes[0], advanceWidth: g.advanceWidth, path });
      glyph.unicodes = g.unicodes.slice();   // opentype.js ignores a unicodes option
      return glyph;
    });
    const ps = (info.familyName + '-Regular').replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, '').slice(0, 63);
    const font = new opentype.Font({
      familyName: info.familyName, styleName: 'Regular', postScriptName: ps,
      unitsPerEm: info.unitsPerEm, ascender: info.ascender, descender: info.descender,
      copyright: info.copyright || ' ', license: info.license || ' ', licenseURL: info.licenseURL || ' ',
      description: info.description, version: info.version, weightClass: 400,
      glyphs: otGlyphs, tables: {},
    });
    return font.toArrayBuffer();
  }

  /* -------------------------------------------------------------------
     TEXT → IMAGE (into the corruptor)
     ------------------------------------------------------------------- */
  function sendToImage() {
    if (!previewFamily) { status('no font yet'); return; }
    const text = typeArea.value.trim() || 'DREAMROT';
    const c = document.createElement('canvas');
    const x = c.getContext('2d');
    const W = 1600, pad = 90, maxW = W - pad * 2;
    let px = Math.min(260, st.size * 2);
    const wrap = () => {
      x.font = `${px}px "${previewFamily}"`;
      const lines = [];
      for (const para of text.split('\n')) {
        let line = '';
        for (const word of para.split(/\s+/)) {
          const test = line ? line + ' ' + word : word;
          if (line && x.measureText(test).width > maxW) { lines.push(line); line = word; } else line = test;
        }
        lines.push(line);
      }
      return lines;
    };
    let lines = wrap();
    for (let k = 0; k < 12 && Math.max(...lines.map((l) => x.measureText(l).width)) > maxW; k++) { px *= 0.85; lines = wrap(); }
    const lineH = px * st.lineHeight;
    c.width = W;
    c.height = Math.ceil(pad * 2 + lines.length * lineH);
    x.fillStyle = st.paper;
    x.fillRect(0, 0, c.width, c.height);
    x.font = `${px}px "${previewFamily}"`;
    x.fillStyle = st.ink;
    x.textBaseline = 'middle';
    lines.forEach((l, i) => x.fillText(l, pad, pad + (i + 0.5) * lineH));

    const source = makeSource(c, c.width, c.height);
    images = images.filter((im) => !im.placeholder);
    images.push({ name: 'type_' + ((($('#fontName').value || 'type').replace(/[^A-Za-z0-9_-]+/g, '')) || 'type'), src: source, thumb: makeThumb(source) });
    setMode('image');
    select(images.length - 1);
    status('text sent to the corruptor ✔');
  }

  /* -------------------------------------------------------------------
     MODE + WIRING
     ------------------------------------------------------------------- */
  function init() {
    if (inited) return;
    inited = true;
    buildPanel();
    typeArea.value = SAMPLES['Play to Prevention'] + '\n' + SAMPLES.Pangram.split('\n')[0];
    typeStrip.textContent = STRIP;
    restyle();
    loadDemo();
  }

  function setMode(m) {
    uiMode = m;
    document.body.classList.toggle('mode-type', m === 'type');
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    if (m === 'type') init();
    else { dirty = true; fitCanvas(); updateResInfo(); }
    status(m === 'type' ? '🔤 type lab' : '🖼 image corruptor');
  }

  function compare(on) {
    if (comparing === on) return;
    comparing = on;
    $('#btnTypeCompare').classList.toggle('on', on);
    restyle();
  }

  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  $('#btnLoadFont').addEventListener('click', () => $('#fontInput').click());
  $('#fontInput').addEventListener('change', (e) => { if (e.target.files[0]) loadFontFile(e.target.files[0]); e.target.value = ''; });
  $('#btnSaveTTF').addEventListener('click', () => exportFont('ttf'));
  $('#btnSaveOTF').addEventListener('click', () => exportFont('otf'));
  $('#btnTypeToImage').addEventListener('click', sendToImage);
  const cmpBtn = $('#btnTypeCompare');
  cmpBtn.addEventListener('pointerdown', () => compare(true));
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => cmpBtn.addEventListener(ev, () => compare(false)));

  // used by app.js
  window.typeLoadFile = loadFontFile;
  window.typeCompare = compare;
  window.setMode = setMode;
  // for testing in the console
  window.typeLab = { state: st, set: setT, rebuild, buildGlyphs, fontInfo, buildOTF, traceGrid, pixelize, geoCache, get source() { return src; } };
})();
