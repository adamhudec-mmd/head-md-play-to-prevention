/* =====================================================================
   gif.js — animated GIF encoder for DREAMROT.EXE

   const pb = new DreamrotGIF.PaletteBuilder(totalPixels, undefined, transparent);
   pb.add(rgba) for every frame                  → collects the colors
   const pal = pb.finish()                       → exact palette if ≤ 256 colors,
                                                   otherwise median cut to 256
   transparent = true: pixels under 50% opacity become the GIF's transparent color
   (one palette slot is kept for it, and each frame is cleared before the next).
   const enc = new DreamrotGIF.Encoder(w, h, pal);
   enc.addFrame(DreamrotGIF.indexFrame(rgba, w, h, pal, flipY), delayCs)
   const bytes = enc.finish()                    → Uint8Array, loops forever

   Identical consecutive frames are merged into one longer frame.
   ===================================================================== */
(function (root) {
  'use strict';

  class Bytes {
    constructor(n = 1 << 16) { this.buf = new Uint8Array(n); this.p = 0; }
    need(n) {
      if (this.p + n <= this.buf.length) return;
      let m = this.buf.length * 2;
      while (m < this.p + n) m *= 2;
      const b = new Uint8Array(m);
      b.set(this.buf.subarray(0, this.p));
      this.buf = b;
    }
    u8(v) { this.need(1); this.buf[this.p++] = v; }
    u16(v) { this.need(2); this.buf[this.p++] = v & 255; this.buf[this.p++] = (v >> 8) & 255; }
    str(s) { for (let i = 0; i < s.length; i++) this.u8(s.charCodeAt(i)); }
    bytes(b) { this.need(b.length); this.buf.set(b, this.p); this.p += b.length; }
    get data() { return this.buf.subarray(0, this.p); }
  }

  const rgbOf = (px, o) => (px[o] << 16) | (px[o + 1] << 8) | px[o + 2];

  /* ---------------- palette ---------------- */
  class PaletteBuilder {
    constructor(totalPixels, maxSamples = 300000, transparent = false) {
      this.exact = new Map();
      this.overflow = false;
      this.samples = [];
      this.step = Math.max(1, Math.ceil(totalPixels / maxSamples));
      this.transparent = transparent;
      this.sawClear = false;          // a pixel was clear, so the palette needs a transparent slot
    }
    add(rgba) {
      const n = rgba.length >> 2;
      const tr = this.transparent;
      if (!this.overflow) {
        const ex = this.exact;
        let last = -1;
        for (let i = 0; i < n; i++) {
          if (tr && rgba[(i << 2) + 3] < 128) { this.sawClear = true; continue; }
          const c = rgbOf(rgba, i << 2);
          if (c === last) continue;
          last = c;
          if (!ex.has(c)) {
            if (ex.size >= 256) { this.overflow = true; break; }
            ex.set(c, ex.size);
          }
        }
      }
      for (let i = 0; i < n; i += this.step) {
        if (tr && rgba[(i << 2) + 3] < 128) { this.sawClear = true; continue; }
        this.samples.push(rgbOf(rgba, i << 2));
      }
    }
    finish(maxColors = 256) {
      const room = this.sawClear ? maxColors - 1 : maxColors;   // one slot for transparency
      const exact = !this.overflow && this.exact.size <= room;
      const colors = exact ? [...this.exact.keys()] : medianCut(Uint32Array.from(this.samples), room);
      return new Palette(colors.length || this.sawClear ? colors : [0], exact, this.sawClear);
    }
  }

  function medianCut(arr, maxColors) {
    const stats = (b) => {
      let r0 = 255, r1 = 0, g0 = 255, g1 = 0, b0 = 255, b1 = 0;
      for (let i = b.lo; i < b.hi; i++) {
        const c = arr[i], r = (c >> 16) & 255, g = (c >> 8) & 255, bl = c & 255;
        if (r < r0) r0 = r; if (r > r1) r1 = r;
        if (g < g0) g0 = g; if (g > g1) g1 = g;
        if (bl < b0) b0 = bl; if (bl > b1) b1 = bl;
      }
      const rr = (r1 - r0) * 1.0, gr = (g1 - g0) * 1.2, br = (b1 - b0) * 0.9; // green matters most to the eye
      b.range = Math.max(rr, gr, br);
      b.shift = b.range === gr ? 8 : b.range === rr ? 16 : 0;
      return b;
    };
    const boxes = [stats({ lo: 0, hi: arr.length })];
    while (boxes.length < maxColors) {
      let best = -1, bestScore = 0;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i], count = b.hi - b.lo;
        if (count < 2 || b.range === 0) continue;
        const score = b.range * Math.sqrt(count);
        if (score > bestScore) { bestScore = score; best = i; }
      }
      if (best < 0) break;
      const b = boxes[best], sh = b.shift;
      arr.subarray(b.lo, b.hi).sort((p, q) => ((p >> sh) & 255) - ((q >> sh) & 255));
      const mid = (b.lo + b.hi) >> 1;
      boxes.splice(best, 1, stats({ lo: b.lo, hi: mid }), stats({ lo: mid, hi: b.hi }));
    }
    return boxes.map((b) => {
      let r = 0, g = 0, bl = 0;
      for (let i = b.lo; i < b.hi; i++) { const c = arr[i]; r += (c >> 16) & 255; g += (c >> 8) & 255; bl += c & 255; }
      const n = Math.max(1, b.hi - b.lo);
      return (Math.round(r / n) << 16) | (Math.round(g / n) << 8) | Math.round(bl / n);
    });
  }

  class Palette {
    constructor(colors, exact, transparent = false) {
      this.colors = colors;                        // real colors only
      this.colorCount = colors.length;
      this.transparent = transparent ? colors.length : -1;   // index of the clear slot, after the colors
      this.size = colors.length + (transparent ? 1 : 0);
      this.bits = Math.max(1, Math.ceil(Math.log2(this.size)));   // table has 2^bits entries
      this.exact = exact;
      this.map = new Map(colors.map((c, i) => [c, i]));
      this.lut = null;
      this.r = Int32Array.from(colors, (c) => (c >> 16) & 255);
      this.g = Int32Array.from(colors, (c) => (c >> 8) & 255);
      this.b = Int32Array.from(colors, (c) => c & 255);
    }
    index(c) {
      const hit = this.map.get(c);
      if (hit !== undefined) return hit;
      if (!this.lut) this.lut = new Int16Array(1 << 18).fill(-1);
      const key = (((c >> 18) & 63) << 12) | (((c >> 10) & 63) << 6) | ((c >> 2) & 63);
      let i = this.lut[key];
      if (i >= 0) return i;
      const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
      let bd = Infinity;
      for (let k = 0; k < this.colorCount; k++) {
        const dr = r - this.r[k], dg = g - this.g[k], db = b - this.b[k];
        const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
        if (d < bd) { bd = d; i = k; }
      }
      this.lut[key] = i;
      return i;
    }
    table() {
      const t = new Uint8Array(3 << this.bits);
      this.colors.forEach((c, i) => { t[i * 3] = (c >> 16) & 255; t[i * 3 + 1] = (c >> 8) & 255; t[i * 3 + 2] = c & 255; });
      return t;
    }
  }

  // RGBA pixels → palette indices. flipY for WebGL readPixels (bottom row first).
  // With a transparent slot, pixels under 50% opacity get it.
  function indexFrame(rgba, w, h, pal, flipY = false, out = new Uint8Array(w * h)) {
    let lastC = -1, lastI = 0;
    const tr = pal.transparent;
    for (let y = 0; y < h; y++) {
      let o = (flipY ? h - 1 - y : y) * w * 4;
      const d = y * w;
      for (let x = 0; x < w; x++, o += 4) {
        if (tr >= 0 && rgba[o + 3] < 128) { out[d + x] = tr; continue; }
        const c = rgbOf(rgba, o);
        if (c !== lastC) { lastC = c; lastI = pal.index(c); }
        out[d + x] = lastI;
      }
    }
    return out;
  }

  /* ---------------- encoder ---------------- */
  class Encoder {
    constructor(w, h, palette, loop = 0) {
      this.w = w; this.h = h; this.pal = palette;
      this.frames = 0;
      this.pending = null;
      this.dict = new Int16Array(1 << 20);
      this.stamp = new Uint32Array(1 << 20);
      this.gen = 0;
      this.block = new Uint8Array(255);
      const o = this.out = new Bytes(1 << 20);
      o.str('GIF89a');
      o.u16(w); o.u16(h);
      o.u8(0x80 | 0x70 | (palette.bits - 1));   // global color table, 8-bit color resolution
      o.u8(0); o.u8(0);
      o.bytes(palette.table());
      o.u8(0x21); o.u8(0xff); o.u8(11); o.str('NETSCAPE2.0');   // loop
      o.u8(3); o.u8(1); o.u16(loop); o.u8(0);
    }

    addFrame(indices, delayCs) {
      const p = this.pending;
      if (p && sameFrame(p.indices, indices)) { p.delay += delayCs; return false; }
      if (p) this.writeFrame(p.indices, p.delay);
      this.pending = { indices: indices.slice(), delay: delayCs };
      return true;
    }

    writeFrame(indices, delay) {
      const o = this.out;
      const tr = this.pal.transparent;
      o.u8(0x21); o.u8(0xf9); o.u8(4);
      // opaque: leave the frame in place (disposal 1). With transparency: clear it before the
      // next frame (disposal 2) so earlier frames never show through the clear pixels.
      o.u8(tr >= 0 ? 0x09 : 0x04);
      o.u16(Math.min(65535, Math.max(2, delay)));
      o.u8(tr >= 0 ? tr : 0); o.u8(0);
      o.u8(0x2c); o.u16(0); o.u16(0); o.u16(this.w); o.u16(this.h); o.u8(0);
      this.lzw(indices, Math.max(2, this.pal.bits));
      this.frames++;
    }

    lzw(idx, minCode) {
      const o = this.out, block = this.block, dict = this.dict, stamp = this.stamp;
      o.u8(minCode);
      const clear = 1 << minCode, eoi = clear + 1;
      let codeSize = minCode + 1, next = eoi + 1;
      let gen = ++this.gen;
      let blen = 0, cur = 0, shift = 0;
      const put = (b) => {
        block[blen++] = b;
        if (blen === 255) { o.u8(255); o.bytes(block); blen = 0; }
      };
      const emit = (code) => {
        cur |= code << shift;
        shift += codeSize;
        while (shift >= 8) { put(cur & 255); cur >>>= 8; shift -= 8; }
      };
      emit(clear);
      let prefix = idx[0];
      for (let i = 1, n = idx.length; i < n; i++) {
        const k = idx[i];
        const key = (prefix << 8) | k;
        if (stamp[key] === gen) { prefix = dict[key]; continue; }
        emit(prefix);
        if (next === 4096) {                      // table full: start over
          emit(clear);
          next = eoi + 1;
          codeSize = minCode + 1;
          gen = ++this.gen;
        } else {
          if (next >= (1 << codeSize)) codeSize++;
          dict[key] = next++;
          stamp[key] = gen;
        }
        prefix = k;
      }
      emit(prefix);
      emit(eoi);
      if (shift > 0) put(cur & 255);
      if (blen) { o.u8(blen); o.bytes(block.subarray(0, blen)); }
      o.u8(0);
    }

    finish() {
      if (this.pending) { this.writeFrame(this.pending.indices, this.pending.delay); this.pending = null; }
      this.out.u8(0x3b);
      return this.out.data.slice();
    }
  }

  function sameFrame(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  const api = { PaletteBuilder, Palette, Encoder, indexFrame, medianCut };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DreamrotGIF = api;
})(typeof self !== 'undefined' ? self : this);
