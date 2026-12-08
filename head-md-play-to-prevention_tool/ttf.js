/* =====================================================================
   ttf.js — a small TrueType (glyf) font writer for the DREAMROT type lab.
   opentype.js can only write CFF-flavoured .otf, so .ttf is built here.

   buildTTF(glyphs, info) → ArrayBuffer
     glyphs[0] must be .notdef. Every glyph:
       { name, unicodes: [codepoint, …], advanceWidth, contours: [[{ x, y, on }, …], …] }
     Coordinates are font units, y up. Points with on: false are quadratic
     control points (TrueType style).
   info: { familyName, styleName, unitsPerEm, ascender, descender, lineGap,
           capHeight, xHeight, version, copyright, license, licenseURL, description }

   contoursFromCommands(cmds) turns opentype.js path commands (M L Q C Z)
   into TrueType contours, approximating cubic curves with quadratics.
   ===================================================================== */
(function (root) {
  'use strict';

  class Writer {
    constructor(size = 4096) {
      this.buf = new Uint8Array(size);
      this.view = new DataView(this.buf.buffer);
      this.p = 0;
    }
    need(n) {
      if (this.p + n <= this.buf.length) return;
      const next = new Uint8Array(Math.max(this.buf.length * 2, this.p + n));
      next.set(this.buf);
      this.buf = next;
      this.view = new DataView(next.buffer);
    }
    u8(v)  { this.need(1); this.view.setUint8(this.p, v); this.p += 1; }
    u16(v) { this.need(2); this.view.setUint16(this.p, v & 0xffff); this.p += 2; }
    i16(v) { this.need(2); this.view.setInt16(this.p, v); this.p += 2; }
    u32(v) { this.need(4); this.view.setUint32(this.p, v >>> 0); this.p += 4; }
    i32(v) { this.need(4); this.view.setInt32(this.p, v); this.p += 4; }
    tag(s) { for (let i = 0; i < 4; i++) this.u8(s.charCodeAt(i) || 32); }
    bytes(b) { this.need(b.length); this.buf.set(b, this.p); this.p += b.length; }
    pad4() { while (this.p % 4) this.u8(0); }
    get data() { return this.buf.subarray(0, this.p); }
  }

  const clamp16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v)));

  function checksum(bytes) {
    let sum = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      const word = (bytes[i] << 24) | ((bytes[i + 1] || 0) << 16) | ((bytes[i + 2] || 0) << 8) | (bytes[i + 3] || 0);
      sum = (sum + word) >>> 0;
    }
    return sum;
  }

  /* ---------------- path commands → TrueType contours ---------------- */
  function cubicToQuads(x0, y0, x1, y1, x2, y2, x3, y3, pieces = 2) {
    // split the cubic into equal pieces, approximate each by one quadratic
    const pt = (t) => {
      const m = 1 - t;
      return [m * m * m * x0 + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * x3,
              m * m * m * y0 + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * y3];
    };
    const d = (t) => {
      const m = 1 - t;
      return [3 * m * m * (x1 - x0) + 6 * m * t * (x2 - x1) + 3 * t * t * (x3 - x2),
              3 * m * m * (y1 - y0) + 6 * m * t * (y2 - y1) + 3 * t * t * (y3 - y2)];
    };
    const out = [];
    for (let k = 0; k < pieces; k++) {
      const t0 = k / pieces, t1 = (k + 1) / pieces, h = (t1 - t0) / 3;
      const p0 = pt(t0), p3 = pt(t1), d0 = d(t0), d1 = d(t1);
      const c1 = [p0[0] + d0[0] * h, p0[1] + d0[1] * h];
      const c2 = [p3[0] - d1[0] * h, p3[1] - d1[1] * h];
      const q = [(3 * (c1[0] + c2[0]) - p0[0] - p3[0]) / 4, (3 * (c1[1] + c2[1]) - p0[1] - p3[1]) / 4];
      out.push({ x: q[0], y: q[1], on: false }, { x: p3[0], y: p3[1], on: true });
    }
    return out;
  }

  function contoursFromCommands(cmds) {
    const out = [];
    let cur = null, lx = 0, ly = 0, sx = 0, sy = 0;
    const end = () => {
      if (!cur) return;
      const a = cur[0], b = cur[cur.length - 1];
      if (cur.length > 1 && b.on && a.x === b.x && a.y === b.y) cur.pop();
      if (cur.length >= 3) out.push(cur);
      cur = null;
    };
    for (const c of cmds) {
      if (c.type === 'M') {
        end();
        cur = [{ x: c.x, y: c.y, on: true }];
        lx = sx = c.x; ly = sy = c.y;
        continue;
      }
      if (c.type === 'Z') { end(); lx = sx; ly = sy; continue; }
      if (!cur) cur = [{ x: lx, y: ly, on: true }];
      if (c.type === 'L') cur.push({ x: c.x, y: c.y, on: true });
      else if (c.type === 'Q') cur.push({ x: c.x1, y: c.y1, on: false }, { x: c.x, y: c.y, on: true });
      else if (c.type === 'C') cur.push(...cubicToQuads(lx, ly, c.x1, c.y1, c.x2, c.y2, c.x, c.y));
      lx = c.x; ly = c.y;
    }
    end();
    return out;
  }

  /* ---------------- the font ---------------- */
  function buildTTF(glyphs, info) {
    const upm = info.unitsPerEm;
    const ascender = Math.round(info.ascender);
    const descender = Math.round(info.descender);
    const lineGap = Math.round(info.lineGap || 0);

    // normalise outlines: integer coords, no duplicate / closing points, no slivers
    const G = glyphs.map((g) => {
      const contours = [];
      for (const c of g.contours || []) {
        const pts = [];
        for (const p of c) {
          const q = { x: clamp16(p.x), y: clamp16(p.y), on: p.on !== false };
          const l = pts[pts.length - 1];
          if (l && l.on && q.on && l.x === q.x && l.y === q.y) continue;
          pts.push(q);
        }
        while (pts.length > 1) {
          const a = pts[0], b = pts[pts.length - 1];
          if (a.on && b.on && a.x === b.x && a.y === b.y) pts.pop(); else break;
        }
        if (pts.length >= 3) contours.push(pts);
      }
      let xMin = 0, yMin = 0, xMax = 0, yMax = 0, n = 0;
      if (contours.length) {
        xMin = yMin = Infinity; xMax = yMax = -Infinity;
        for (const c of contours) for (const p of c) {
          if (p.x < xMin) xMin = p.x; if (p.x > xMax) xMax = p.x;
          if (p.y < yMin) yMin = p.y; if (p.y > yMax) yMax = p.y;
          n++;
        }
      }
      return { adv: Math.max(0, Math.min(65535, Math.round(g.advanceWidth || 0))), contours, xMin, yMin, xMax, yMax, n, unicodes: g.unicodes || [] };
    });
    const numGlyphs = G.length;

    // global metrics
    let bxMin = Infinity, byMin = Infinity, bxMax = -Infinity, byMax = -Infinity;
    let advMax = 0, minLsb = Infinity, minRsb = Infinity, maxExtent = -Infinity, maxPoints = 0, maxContours = 0;
    let advSum = 0, advCount = 0;
    for (const g of G) {
      advMax = Math.max(advMax, g.adv);
      if (g.adv > 0) { advSum += g.adv; advCount++; }
      if (!g.contours.length) continue;
      bxMin = Math.min(bxMin, g.xMin); byMin = Math.min(byMin, g.yMin);
      bxMax = Math.max(bxMax, g.xMax); byMax = Math.max(byMax, g.yMax);
      minLsb = Math.min(minLsb, g.xMin);
      minRsb = Math.min(minRsb, g.adv - g.xMax);
      maxExtent = Math.max(maxExtent, g.xMax);
      maxPoints = Math.max(maxPoints, g.n);
      maxContours = Math.max(maxContours, g.contours.length);
    }
    if (bxMin === Infinity) { bxMin = byMin = bxMax = byMax = 0; minLsb = minRsb = maxExtent = 0; }

    // character map (BMP only — format 4)
    const cmap = new Map();
    G.forEach((g, gid) => { for (const u of g.unicodes) if (u <= 0xffff && !cmap.has(u)) cmap.set(u, gid); });
    const cps = [...cmap.keys()].sort((a, b) => a - b);

    const tables = {};

    /* glyf + loca */
    const glyf = new Writer(1 << 16);
    const loca = [];
    for (const g of G) {
      loca.push(glyf.p);
      if (!g.contours.length) continue;
      glyf.i16(g.contours.length);
      glyf.i16(g.xMin); glyf.i16(g.yMin); glyf.i16(g.xMax); glyf.i16(g.yMax);
      let endPt = -1;
      for (const c of g.contours) { endPt += c.length; glyf.u16(endPt); }
      glyf.u16(0); // no hinting instructions
      const flags = [], xs = new Writer(256), ys = new Writer(256);
      let px = 0, py = 0;
      for (const c of g.contours) for (const p of c) {
        let f = p.on ? 0x01 : 0;
        const dx = p.x - px, dy = p.y - py;
        px = p.x; py = p.y;
        if (dx === 0) f |= 0x10;
        else if (dx > -256 && dx < 256) { f |= 0x02; if (dx > 0) f |= 0x10; xs.u8(Math.abs(dx)); }
        else xs.i16(dx);
        if (dy === 0) f |= 0x20;
        else if (dy > -256 && dy < 256) { f |= 0x04; if (dy > 0) f |= 0x20; ys.u8(Math.abs(dy)); }
        else ys.i16(dy);
        flags.push(f);
      }
      for (const f of flags) glyf.u8(f);
      glyf.bytes(xs.data);
      glyf.bytes(ys.data);
      glyf.pad4();
    }
    loca.push(glyf.p);
    tables.glyf = glyf.data;
    const locaW = new Writer(loca.length * 4);
    for (const o of loca) locaW.u32(o);
    tables.loca = locaW.data;

    /* head */
    const head = new Writer(54);
    const now = Math.floor(Date.now() / 1000) + 2082844800; // seconds since 1904
    head.u32(0x00010000);
    head.u32(0x00010000);            // fontRevision 1.0
    head.u32(0);                     // checkSumAdjustment (patched at the end)
    head.u32(0x5f0f3cf5);
    head.u16(0x000b);                // baseline at y=0, lsb at x=0, integer ppem
    head.u16(upm);
    for (let k = 0; k < 2; k++) { head.u32(Math.floor(now / 4294967296)); head.u32(now % 4294967296); }
    head.i16(bxMin); head.i16(byMin); head.i16(bxMax); head.i16(byMax);
    head.u16(0);                     // macStyle
    head.u16(8);                     // lowestRecPPEM
    head.i16(2);                     // fontDirectionHint
    head.i16(1);                     // indexToLocFormat: long offsets
    head.i16(0);
    tables.head = head.data;

    /* hhea */
    const hhea = new Writer(36);
    hhea.u32(0x00010000);
    hhea.i16(ascender); hhea.i16(descender); hhea.i16(lineGap);
    hhea.u16(advMax);
    hhea.i16(clamp16(minLsb)); hhea.i16(clamp16(minRsb)); hhea.i16(clamp16(maxExtent));
    hhea.i16(1); hhea.i16(0); hhea.i16(0);   // caret: vertical
    for (let k = 0; k < 4; k++) hhea.i16(0);
    hhea.i16(0);
    hhea.u16(numGlyphs);
    tables.hhea = hhea.data;

    /* hmtx */
    const hmtx = new Writer(numGlyphs * 4);
    for (const g of G) { hmtx.u16(g.adv); hmtx.i16(g.contours.length ? g.xMin : 0); }
    tables.hmtx = hmtx.data;

    /* maxp 1.0 */
    const maxp = new Writer(32);
    maxp.u32(0x00010000);
    maxp.u16(numGlyphs);
    maxp.u16(maxPoints); maxp.u16(maxContours);
    maxp.u16(0); maxp.u16(0);        // composite points / contours
    maxp.u16(2);                     // maxZones
    for (let k = 0; k < 8; k++) maxp.u16(0);
    tables.maxp = maxp.data;

    /* OS/2 version 4 */
    const has = (a, b) => cps.some((c) => c >= a && c <= b);
    const range1 = ((has(0x20, 0x7e) ? 1 : 0) | (has(0x80, 0xff) ? 2 : 0) | (has(0x100, 0x17f) ? 4 : 0) |
                    (has(0x180, 0x24f) ? 8 : 0) | (has(0x2000, 0x206f) ? 0x80000000 : 0)) >>> 0;
    const range2 = has(0x20a0, 0x20cf) ? 2 : 0;
    const winAscent = Math.max(ascender, byMax, 0);
    const winDescent = Math.max(-descender, -byMin, 0);
    const os2 = new Writer(96);
    os2.u16(4);
    os2.i16(advCount ? Math.round(advSum / advCount) : 0);
    os2.u16(400); os2.u16(5);        // weight Regular, width Normal
    os2.u16(0);                      // fsType: installable
    const r = (f) => Math.round(upm * f);
    os2.i16(r(0.65)); os2.i16(r(0.6)); os2.i16(0); os2.i16(r(0.075));   // subscript
    os2.i16(r(0.65)); os2.i16(r(0.6)); os2.i16(0); os2.i16(r(0.35));    // superscript
    os2.i16(r(0.05)); os2.i16(Math.round((info.xHeight || upm * 0.5) / 2)); // strikeout
    os2.i16(0);                      // sFamilyClass
    for (let k = 0; k < 10; k++) os2.u8(0); // panose
    os2.u32(range1); os2.u32(range2); os2.u32(0); os2.u32(0);
    os2.tag('NONE');
    os2.u16(0x0040);                 // fsSelection: REGULAR
    os2.u16(cps.length ? cps[0] : 0x20);
    os2.u16(cps.length ? cps[cps.length - 1] : 0x20);
    os2.i16(ascender); os2.i16(descender); os2.i16(lineGap);
    os2.u16(winAscent); os2.u16(winDescent);
    os2.u32(1); os2.u32(0);          // code page: Latin 1
    os2.i16(Math.round(info.xHeight || 0)); os2.i16(Math.round(info.capHeight || 0));
    os2.u16(0); os2.u16(32); os2.u16(1);
    tables['OS/2'] = os2.data;

    /* cmap: one format 4 subtable, referenced by Unicode (0,3) and Windows (3,1) */
    const segs = [];
    for (const c of cps) {
      const gid = cmap.get(c), s = segs[segs.length - 1];
      if (s && c === s.end + 1 && gid - c === s.delta) s.end = c;
      else segs.push({ start: c, end: c, delta: gid - c });
    }
    segs.push({ start: 0xffff, end: 0xffff, delta: 1 });
    const segX2 = segs.length * 2;
    const log2 = Math.floor(Math.log2(segs.length));
    const sub = new Writer(16 + segs.length * 8);
    sub.u16(4); sub.u16(16 + segs.length * 8); sub.u16(0);
    sub.u16(segX2); sub.u16(2 * 2 ** log2); sub.u16(log2); sub.u16(segX2 - 2 * 2 ** log2);
    for (const s of segs) sub.u16(s.end);
    sub.u16(0);
    for (const s of segs) sub.u16(s.start);
    for (const s of segs) sub.u16(s.delta);
    for (const s of segs) sub.u16(0);
    const cm = new Writer(20 + sub.p);
    cm.u16(0); cm.u16(2);
    cm.u16(0); cm.u16(3); cm.u32(20);
    cm.u16(3); cm.u16(1); cm.u32(20);
    cm.bytes(sub.data);
    tables.cmap = cm.data;

    /* name */
    const family = (info.familyName || 'Untitled').trim() || 'Untitled';
    const style = info.styleName || 'Regular';
    const version = info.version || 'Version 1.000';
    const ps = (family + '-' + style).replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, '').slice(0, 63) || 'Untitled-Regular';
    const names = [
      [0, info.copyright], [1, family], [2, style], [3, `${version};NONE;${ps}`], [4, `${family} ${style}`],
      [5, version], [6, ps], [10, info.description], [13, info.license], [14, info.licenseURL],
    ].filter(([, s]) => s);
    const strings = new Writer(1024);
    const recs = names.map(([id, s]) => {
      const off = strings.p;
      for (let i = 0; i < s.length; i++) strings.u16(s.charCodeAt(i));
      return { id, off, len: strings.p - off };
    });
    const nm = new Writer(6 + recs.length * 12 + strings.p);
    nm.u16(0); nm.u16(recs.length); nm.u16(6 + recs.length * 12);
    for (const rec of recs) { nm.u16(3); nm.u16(1); nm.u16(0x409); nm.u16(rec.id); nm.u16(rec.len); nm.u16(rec.off); }
    nm.bytes(strings.data);
    tables.name = nm.data;

    /* post 3.0 (no glyph names) */
    const post = new Writer(32);
    post.u32(0x00030000);
    post.i32(0);                       // italicAngle
    post.i16(-r(0.1)); post.i16(r(0.05));
    for (let k = 0; k < 5; k++) post.u32(0);
    tables.post = post.data;

    /* assemble */
    const tags = Object.keys(tables).sort();
    const nT = tags.length;
    const tl2 = Math.floor(Math.log2(nT));
    const out = new Writer(12 + 16 * nT + tags.reduce((s, t) => s + tables[t].length + 3, 0));
    out.u32(0x00010000);
    out.u16(nT); out.u16(16 * 2 ** tl2); out.u16(tl2); out.u16(nT * 16 - 16 * 2 ** tl2);
    let offset = 12 + 16 * nT;
    let headOffset = 0;
    for (const t of tags) {
      const data = tables[t];
      if (t === 'head') headOffset = offset;
      out.tag(t); out.u32(checksum(data)); out.u32(offset); out.u32(data.length);
      offset += (data.length + 3) & ~3;
    }
    for (const t of tags) { out.bytes(tables[t]); out.pad4(); }
    const bytes = out.data.slice();
    const adj = (0xb1b0afba - checksum(bytes)) >>> 0;
    new DataView(bytes.buffer).setUint32(headOffset + 8, adj);
    return bytes.buffer;
  }

  const api = { buildTTF, contoursFromCommands, cubicToQuads };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DreamrotTTF = api;
})(typeof self !== 'undefined' ? self : this);
