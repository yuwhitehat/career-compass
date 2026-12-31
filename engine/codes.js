/* 兑换码校验（极简版：码池从前端配置读取）
   ------------------------------------------------------------------
   用法：在 config.js 里填 codes 数组。前端仅做"格式 + 名单"校验，
   真正的"一码一用"由 Edge Function 在提交结果时回写（见 edge-functions/api/）。
   极简版的定位：先跑通流程，防转发能力有限，有销量后升级到 KV 存储。
   ------------------------------------------------------------------ */
(function (g) {
"use strict";
var LS_USED = "ac_used_codes_v1";     // 本机已用过的码（结果已生成）
var LS_OK   = "ac_valid_codes_v1";    // 本机已通过校验的码（允许重进时自动放行）

function cfg() { return (g.__CONFIG && g.__CONFIG.codes) || null; }

// 规范化：去空格、转大写
function norm(code) { return String(code || "").trim().toUpperCase().replace(/\s+/g, ""); }

/* ---- 存储层：localStorage 为主，cookie 兜底 ----
   原因：微信内置浏览器、隐私模式、部分安卓 WebView 会清掉 localStorage，
   但 cookie 往往保留。双写可显著提高"重进自动放行"的成功率。 */
function cookieGet(name) {
  try {
    var m = document.cookie.match(new RegExp("(?:^|; )" + name + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : "";
  } catch (e) { return ""; }
}
function cookieSet(name, val, days) {
  try {
    var d = new Date();
    d.setTime(d.getTime() + (days || 180) * 864e5);
    document.cookie = name + "=" + encodeURIComponent(val) + "; expires=" + d.toUTCString() +
      "; path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
  } catch (e) {}
}

/* 三级读取：localStorage → cookie → sessionStorage
   浏览器会以不同理由清掉其中某一层（微信内置浏览器清 localStorage、
   file:// 禁 cookie、隐私模式限制持久化），任一层留有记录即可自动放行。 */
function readAll() {
  var out = [];
  try { out = JSON.parse(localStorage.getItem(LS_OK) || "[]"); } catch (e) { out = []; }
  if (!out.length) {
    var c = cookieGet(LS_OK);
    if (c) { try { out = JSON.parse(c); } catch (e2) {} }
  }
  if (!out.length) {
    try { out = JSON.parse(sessionStorage.getItem(LS_OK) || "[]"); } catch (e3) { out = []; }
  }
  return out;
}
function okLocal() { return readAll(); }
function markOkLocal(key) {
  var u = readAll();
  if (u.indexOf(key) < 0) u.push(key);
  var json = JSON.stringify(u);
  try { localStorage.setItem(LS_OK, json); } catch (e) {}
  try { sessionStorage.setItem(LS_OK, json); } catch (e2) {}   // 兜底 2
  cookieSet(LS_OK, json);                                      // 兜底 3（仅 https 生效）
  try { console.debug("[codes] 已授权记录:", u.length, "条"); } catch (e3) {}
}
function isOkLocal(key) { return readAll().indexOf(key) >= 0; }

function usedLocal() {
  try { return JSON.parse(localStorage.getItem(LS_USED) || "[]"); } catch (e) { return []; }
}
function markUsedLocal(code) {
  try {
    var u = usedLocal();
    if (u.indexOf(code) < 0) { u.push(code); localStorage.setItem(LS_USED, JSON.stringify(u)); }
  } catch (e) {}
}

/* 从 URL 里取兑换码：支持 ?code=XXX 和 #code=XXX */
function fromUrl() {
  var q = g.location.search.match(/[?&]code=([^&#]+)/i);
  if (q) return norm(decodeURIComponent(q[1]));
  var h = g.location.hash.match(/code=([^&#]+)/i);
  if (h) return norm(decodeURIComponent(h[1]));
  return "";
}

/* ---- 服务端核销（PRD §6.3 B1 方案） ----
   服务端只存「使用状态表」（KV：u_<hash> → status/uses/boundFp），
   码池名单校验仍在本地。服务端不可用 / 超时 → 降级为纯本地行为。 */
function endpoint() {
  return (g.__CONFIG && g.__CONFIG.verifyEndpoint) || null;
}

/* 设备指纹：用于「已核销码在原设备重测」的放行判断。
   生成一次后存本地（避免 UA / 屏幕变化导致指纹漂移）；
   localStorage 被清则按当前环境特征重新推导（基本稳定）。 */
var FP_KEY = "ac_device_fp_v1";
function deviceFp() {
  var fp = "";
  try { fp = localStorage.getItem(FP_KEY) || ""; } catch (e) {}
  if (fp) return fp;
  try {
    var seed = [
      navigator.userAgent, navigator.language,
      screen.width + "x" + screen.height, screen.colorDepth,
      new Date().getTimezoneOffset()
    ].join("|");
    fp = (g.HCrypto ? g.HCrypto.hashCode(seed) : String(Math.random())).slice(0, 16);
  } catch (e2) {
    fp = "fp" + String(Math.random()).slice(2, 10);
  }
  try { localStorage.setItem(FP_KEY, fp); } catch (e3) {}
  return fp;
}

/* 远程调用：timeout 毫秒后放弃（fetch 无原生超时，用 AbortController） */
function post(action, code, extra, cb) {
  var url = endpoint();
  if (!url || !g.fetch) { cb({ available: false }); return; }
  var body = JSON.stringify(Object.assign({ action: action, code: code, fp: deviceFp() }, extra || {}));
  var done = false;
  var finish = function (r) { if (!done) { done = true; cb(r); } };
  var ctrl = null;
  try { if (typeof AbortController !== "undefined") ctrl = new AbortController(); } catch (e0) {}
  var timer = setTimeout(function () {
    finish({ available: false, timeout: true });
    try { if (ctrl) ctrl.abort(); } catch (e1) {}
  }, 5000);
  g.fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body,
    signal: ctrl ? ctrl.signal : undefined
  }).then(function (r) { return r.json(); })
    .then(function (j) {
      clearTimeout(timer);
      finish({ available: true, data: j });
    })
    .catch(function () {
      clearTimeout(timer);
      finish({ available: false });
    });
}

/* 闸门校验：本地名单通过后调用。cb 收到
   { available:true, data:{ ok, state, reason } } 或 { available:false }（降级） */
function checkServer(code, cb) { post("check", code, null, cb); }

/* 完成测试后的核销：fire-and-forget，失败不影响用户（本地已记 used） */
function redeemServer(code, email) {
  post("redeem", code, { email: email || "" }, function () {});
}


/* 校验结果：{ ok, reason, code } */
function verify(raw) {
  var code = norm(raw);
  if (!code) return { ok: false, reason: "empty", code: code };

  var c = cfg();
  // 未配置码池 → 开放模式（开发/自测用），不拦人
  if (!c || !c.list || !c.list.length) {
    return { ok: true, reason: "open", code: code, open: true };
  }
  // 哈希模式：list 里存的是哈希（源码中看不到明文码）
  if (c.hash) {
    var h = (g.HCrypto && g.HCrypto.hashCode) ? g.HCrypto.hashCode(code) : null;
    if (!h) return { ok: false, reason: "no_crypto", code: code };
    if (c.list.indexOf(h) < 0) return { ok: false, reason: "invalid", code: code };
    // 已授权过（本机）→ 直接放行，避免中途退出后要重新输码
    if (isOkLocal(h)) return { ok: true, reason: "ok_cached", code: code, hash: h };
    // 已完成过测试 → 允许重测（同一人复测是正常需求）
    return { ok: true, reason: "ok", code: code, hash: h, usedBefore: usedLocal().indexOf(h) >= 0 };
  }
  // 明文模式（旧）
  if (c.list.indexOf(code) < 0) return { ok: false, reason: "invalid", code: code };
  if (isOkLocal(code)) return { ok: true, reason: "ok_cached", code: code };
  return { ok: true, reason: "ok", code: code, usedBefore: usedLocal().indexOf(code) >= 0 };
}

/* 是否为"开放模式"（没配码池，任何人可直接做） */
function isOpen() { var c = cfg(); return !c || !c.list || !c.list.length; }

/* 生成码（供你在本地批量生成后填进 config.js） */
function generate(n, prefix) {
  n = n || 20; prefix = prefix || "YC";
  var chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 去掉易混的 I/O/0/1
  var out = [];
  for (var i = 0; i < n; i++) {
    var s = "";
    for (var j = 0; j < 6; j++) s += chars[Math.floor(Math.random() * chars.length)];
    out.push(prefix + "-" + s);
  }
  return out;
}

g.Codes = {
  norm: norm, fromUrl: fromUrl, verify: verify, isOpen: isOpen,
  markUsedLocal: markUsedLocal, usedLocal: usedLocal, generate: generate,
  markOkLocal: markOkLocal, isOkLocal: isOkLocal, okLocal: okLocal,
  /* 服务端核销（B1） */
  deviceFp: deviceFp, checkServer: checkServer, redeemServer: redeemServer,
  /* 是否有任何本机已授权的码（供自动放行判断） */
  anyOk: function () { return okLocal().length > 0; },
  /* 哈希模式下把"已用"记录为哈希，避免本地明文残留 */
  markUsedByResult: function (r) { markUsedLocal(r && r.hash ? r.hash : r && r.code); }
};
})(window);
