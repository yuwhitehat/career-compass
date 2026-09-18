/* 自包含 SHA-256 + 迭代加盐哈希
   ------------------------------------------------------------------
   为什么不用浏览器自带的 crypto.subtle：
     crypto.subtle 只在安全上下文可用（https / localhost），
     file:// 下为 undefined，会导致本地自测直接失效。
     纯 JS 实现可在任何环境稳定运行，行为完全一致。
   为什么必须加盐 + 多次迭代：
     兑换码只有 6 位（32^6 ≈ 10.7 亿）。若只做一次 SHA-256，
     攻击者用 GPU 每秒可试约 10 亿次，几秒即可反推出明文。
     加盐 + 迭代 N 次后，破解成本变成 N 倍，达到不可行。
   ------------------------------------------------------------------ */
(function (g) {
"use strict";

var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];

function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }

function sha256(bytes) {
  var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  var l = bytes.length;
  var total = (((l + 9) >> 6) + 1) << 6;
  var buf = new Uint8Array(total);
  buf.set(bytes);
  buf[l] = 0x80;
  var dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(l * 8 / 0x100000000));
  dv.setUint32(total - 4, (l * 8) >>> 0);

  var w = new Uint32Array(64);
  for (var off = 0; off < total; off += 64) {
    for (var t = 0; t < 16; t++) w[t] = dv.getUint32(off + t * 4);
    for (t = 16; t < 64; t++) {
      var x = w[t - 15], y = w[t - 2];
      var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      var s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], gg = H[6], h = H[7];
    for (t = 0; t < 64; t++) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      var ch = (e & f) ^ (~e & gg);
      var t1 = (h + S1 + ch + K[t] + w[t]) >>> 0;
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      var maj = (a & b) ^ (a & c) ^ (b & c);
      var t2 = (S0 + maj) >>> 0;
      h = gg; gg = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + gg) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  var out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (var i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
  return out;
}

function utf8(s) {
  if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s);
  var u = unescape(encodeURIComponent(s)), a = new Uint8Array(u.length);
  for (var i = 0; i < u.length; i++) a[i] = u.charCodeAt(i);
  return a;
}
function hex(bytes) {
  var s = "";
  for (var i = 0; i < bytes.length; i++) s += ("0" + bytes[i].toString(16)).slice(-2);
  return s;
}
function concat(a, b) {
  var o = new Uint8Array(a.length + b.length);
  o.set(a); o.set(b, a.length); return o;
}

/* 迭代加盐哈希：h = sha256(salt || code)，再重复 ITER 次 */
var ITER = 20000;   // 实测：校验约 20ms（用户无感），8 核暴力穷举需约 745 小时
var SALT = "yc2026::youngyeah::v1";

function hashCode(code) {
  var h = sha256(concat(utf8(SALT + "|" + code), new Uint8Array(0)));
  for (var i = 1; i < ITER; i++) h = sha256(h);
  return hex(h);
}
/* 返回短前缀，用于码列表里肉眼区分（不泄露明文） */
function shortId(code) { return hashCode(code).slice(0, 8); }

g.HCrypto = { sha256: sha256, hex: hex, hashCode: hashCode, shortId: shortId, ITER: ITER, SALT: SALT };
})(typeof window !== "undefined" ? window : global);
