"use strict";
/* QR code generator: qrSvg(text) returns an <svg>. Byte mode, error correction M,
   versions 1-10 (up to 213 bytes), which is plenty for a link. No dependencies. */
(() => {
  // per version: error-correction bytes per block, then [blocks, data bytes] groups (level M)
  const BLOCKS = [null,
    [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
    [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]]];
  const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

  // arithmetic in GF(256)
  const EXP = [], LOG = [];
  for(let i = 0, x = 1; i < 255; i++){
    EXP[i] = x; LOG[x] = i;
    x <<= 1;
    if(x & 256) x ^= 0x11d;
  }
  const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;

  function correction(data, count){
    let gen = [1];
    for(let i = 0; i < count; i++){
      const next = [...gen, 0];
      gen.forEach((g, j) => { next[j + 1] ^= mul(g, EXP[i]); });
      gen = next;
    }
    const rest = [...data, ...Array(count).fill(0)];
    for(let i = 0; i < data.length; i++){
      const f = rest[i];
      gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); });
    }
    return rest.slice(data.length);
  }

  const groups = v => BLOCKS[v].slice(1);
  const capacity = v => groups(v).reduce((s, [n, size]) => s + n * size, 0);

  function codewords(bytes, version){
    const bits = [];
    const put = (value, n) => { for(let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1); };
    put(4, 4);
    put(bytes.length, version < 10 ? 8 : 16);
    bytes.forEach(b => put(b, 8));
    const total = capacity(version) * 8;
    put(0, Math.min(4, total - bits.length));
    while(bits.length % 8) bits.push(0);
    for(let pad = 0xec; bits.length < total; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = [];
    for(let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));

    const blocks = [];
    let at = 0;
    groups(version).forEach(([n, size]) => {
      for(let i = 0; i < n; i++){ blocks.push(data.slice(at, at + size)); at += size; }
    });
    const ecc = blocks.map(b => correction(b, BLOCKS[version][0]));
    const out = [];
    [blocks, ecc].forEach(list => {
      const longest = Math.max(...list.map(b => b.length));
      for(let i = 0; i < longest; i++) list.forEach(b => { if(i < b.length) out.push(b[i]); });
    });
    return out;
  }

  const MASKS = [
    (r, c) => (r + c) % 2 === 0, r => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
    (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0, (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0];

  function matrix(words, version, mask){
    const n = 17 + 4 * version;
    const grid = Array.from({ length: n }, () => Array(n).fill(null));
    const fixed = Array.from({ length: n }, () => Array(n).fill(false));
    const set = (r, c, on) => {
      if(r < 0 || c < 0 || r >= n || c >= n) return;
      grid[r][c] = !!on; fixed[r][c] = true;
    };
    for(let i = 0; i < n; i++){ set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    [[3, 3], [3, n - 4], [n - 4, 3]].forEach(([r, c]) => {
      for(let y = -4; y <= 4; y++) for(let x = -4; x <= 4; x++){
        const d = Math.max(Math.abs(x), Math.abs(y));
        set(r + y, c + x, d !== 2 && d !== 4);
      }
    });
    const pos = ALIGN[version], last = pos.length - 1;
    pos.forEach((r, i) => pos.forEach((c, j) => {
      if((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for(let y = -2; y <= 2; y++) for(let x = -2; x <= 2; x++){
        set(r + y, c + x, Math.max(Math.abs(x), Math.abs(y)) !== 1);
      }
    }));

    // format: level M is 00, then the mask; both protected by a BCH code
    let rem = mask;
    for(let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const format = ((mask << 10) | rem) ^ 0x5412;
    for(let i = 0; i < 15; i++){
      const on = (format >> i) & 1;
      set(i < 6 ? i : i < 8 ? i + 1 : n - 15 + i, 8, on);
      set(8, i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i, on);
    }
    set(n - 8, 8, true);
    if(version >= 7){
      let v = version;
      for(let i = 0; i < 12; i++) v = (v << 1) ^ ((v >> 11) * 0x1f25);
      const info = (version << 12) | v;
      for(let i = 0; i < 18; i++){
        const a = n - 11 + i % 3, b = Math.floor(i / 3);
        set(a, b, (info >> i) & 1); set(b, a, (info >> i) & 1);
      }
    }

    let bit = 0;
    for(let right = n - 1, up = true; right > 0; right -= 2, up = !up){
      if(right === 6) right = 5;
      for(let i = 0; i < n; i++){
        const r = up ? n - 1 - i : i;
        for(const c of [right, right - 1]){
          if(fixed[r][c]) continue;
          const on = bit < words.length * 8 && (words[bit >> 3] >> (7 - bit % 8)) & 1;
          bit++;
          grid[r][c] = !!on !== MASKS[mask](r, c);
        }
      }
    }
    return grid;
  }

  /** How hard a grid is to scan; the mask with the lowest score wins. */
  function penalty(grid){
    const n = grid.length;
    let score = 0, dark = 0;
    const lines = [...grid, ...grid.map((_, i) => grid.map(r => r[i]))];
    lines.forEach(line => {
      const s = line.map(x => x ? 1 : 0).join("");
      (s.match(/0{5,}|1{5,}/g) || []).forEach(run => { score += run.length - 2; });
      for(let i = 0; i + 11 <= n; i++){
        const w = s.slice(i, i + 11);
        if(w === "10111010000" || w === "00001011101") score += 40;
      }
    });
    for(let r = 0; r < n; r++) for(let c = 0; c < n; c++){
      if(grid[r][c]) dark++;
      if(r && c && grid[r][c] === grid[r - 1][c] && grid[r][c] === grid[r][c - 1] && grid[r][c] === grid[r - 1][c - 1]) score += 3;
    }
    return score + 10 * Math.floor(Math.abs(dark * 20 / (n * n) - 10));
  }

  window.qrSvg = text => {
    const bytes = [...new TextEncoder().encode(text)];
    let version = 1;
    while(version <= 10 && bytes.length + (version < 10 ? 2 : 3) > capacity(version)) version++;
    if(version > 10) throw new Error("Text is too long for a QR code");
    const words = codewords(bytes, version);
    const best = MASKS.map((_, m) => matrix(words, version, m))
      .map(grid => ({ grid, score: penalty(grid) })).sort((a, b) => a.score - b.score)[0].grid;
    const size = best.length + 8;
    const path = best.map((row, r) => row.map((on, c) => on ? `M${c + 4} ${r + 4}h1v1h-1z` : "").join("")).join("");
    return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">`
      + `<rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
  };
})();
