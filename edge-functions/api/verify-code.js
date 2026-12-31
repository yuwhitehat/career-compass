/**
 * EdgeOne Pages Edge Function —— 兑换码服务端校验 / 核销
 * ------------------------------------------------------------------
 * 部署路径：edge-functions/api/verify-code.js
 *           自动生成路由 POST /api/verify-code
 *
 * 前置条件（控制台一次性配置）：
 *   Makers 控制台 → 存储 → KV → 开通并创建命名空间（如 career-codes）
 *   → 项目详情 → KV 存储 → 绑定命名空间，变量名必须是 CODES_KV
 *
 * 设计（对应 PRD §6.3 B1 方案）：
 *   - KV 只存「使用状态表」：key = u_<sha256(code)>，value = JSON 状态
 *     { status: "active" | "used", firstAt, usedAt, uses, fps[], boundFp, boundEmail }
 *   - 设备规则：一个码最多在 MAX_DEVICES 台设备上使用（默认 3，
 *     控制台环境变量 CODE_MAX_DEVICES 可调），覆盖"手机+电脑"正常跨设备场景，
 *     同时给码被转发的扩散范围封顶；已登记设备核销后均可重测。
 *   - 码池哈希校验仍在前端（哈希表本就公开在前端产物里）；本函数负责
 *     「状态核销」与「设备数拦截」，同时把使用情况沉淀下来（运营可见性）。
 *   - 接收明文码、服务端自行计算哈希，不接受客户端传哈希 ——
 *     防止拿到公开哈希表的人伪造请求，把别人的码标记为已用。
 *   - KV 未开通 / 未绑定 → 返回 ok:true + mode:"unavailable"，
 *     前端降级为纯本地校验，绝不把付费用户挡在门外。
 *   - KV 为最终一致性（写入后其他节点最长 60s 可见）：同一码在 60s 内于
 *     两台设备同时首次使用存在极小的并发窗口，视为可接受残余风险。
 *
 * 两个动作（POST /api/verify-code）：
 *   - action:"check"  （默认）闸门校验：登记首次使用 / 更新计数 / 拦截已核销码
 *   - action:"redeem" 完成测试后的核销：status 置为 "used"，绑定设备与时间
 *
 * !! 哈希实现由 tools/sync-verify-crypto.py 从 engine/crypto.js 自动生成，勿手改 !!
 * ------------------------------------------------------------------
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

/* ========== 哈希实现（与 engine/crypto.js 逐字节一致） ========== */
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

/* ================= 主入口 ================= */

// Key 字符集限制（数字/字母/下划线）：u_ + 十六进制哈希，合规
function recKey(hash) { return "u_" + hash; }

function kvReady() {
  // KV 命名空间以全局变量形式注入（绑定时的变量名），未绑定时为 undefined
  return typeof CODES_KV !== "undefined" && CODES_KV && typeof CODES_KV.get === "function";
}

async function getRecord(hash) {
  try { return await CODES_KV.get(recKey(hash), "json"); }
  catch (e) { return null; }
}

function normCode(raw) {
  return String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
}

export default async function onRequest(context) {
  const { request } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }

  let payload;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "bad_json" }, 400); }

  const action = payload.action === "redeem" ? "redeem" : "check";
  const code = normCode(payload.code);
  if (!code) return json({ ok: false, reason: "empty" }, 400);

  // 设备指纹：前端生成，用于「已核销码在原设备重测」的放行判断
  const fp = String(payload.fp || "").slice(0, 64);
  const email = String(payload.email || "").trim().slice(0, 120);

  // KV 不可用 → 降级放行，前端继续用本地校验
  if (!kvReady()) {
    return json({ ok: true, mode: "unavailable" }, 200, CORS_HEADERS);
  }

  const hash = hashCode(code);
  const now = new Date().toISOString();
  const rec = await getRecord(hash);

  // 设备数上限：覆盖"手机+电脑"的正常跨设备场景，同时给码的转发扩散封顶。
  // 可在控制台环境变量 CODE_MAX_DEVICES 调整（不配则默认 3）。
  const MAX_DEVICES = parseInt((context.env && context.env.CODE_MAX_DEVICES) || "3", 10) || 3;

  /* ---------- redeem：完成测试，核销 ---------- */
  if (action === "redeem") {
    try {
      const prevFps = rec && Array.isArray(rec.fps) ? rec.fps : (rec && rec.boundFp ? [rec.boundFp] : []);
      const prev = rec || { status: "active", firstAt: now, uses: 1, fps: [] };
      const redeemed = Object.assign({}, prev, {
        status: "used",
        firstAt: prev.firstAt || now,
        usedAt: now,
        uses: (prev.uses || 1),
        // 已登记设备全部保留：核销后这些设备都可重测（跨设备回看场景）
        fps: fp && prevFps.indexOf(fp) < 0 && prevFps.length < MAX_DEVICES ? prevFps.concat([fp]) : prevFps,
        boundFp: fp || prev.boundFp || "",
        boundEmail: email || prev.boundEmail || "",
      });
      await CODES_KV.put(recKey(hash), JSON.stringify(redeemed));
      return json({ ok: true, mode: "kv", state: "redeemed" }, 200, CORS_HEADERS);
    } catch (e) {
      // 核销失败不阻塞用户流程（结果页已渲染，本地已有 used 记录）
      return json({ ok: false, mode: "kv_error", error: "redeem_failed" }, 200, CORS_HEADERS);
    }
  }

  /* ---------- check：闸门校验 ----------
     设备规则：码最多在 MAX_DEVICES 台不同设备上使用（激活期与核销后合并计算）。
     已登记设备：随时可进（含核销后重测）；
     新设备：未达上限则登记放行，达上限拦截（reason: devices_exceeded）。 */
  try {
    if (!rec) {
      // 首次使用：登记为激活态
      const fresh = { status: "active", firstAt: now, lastAt: now, uses: 1, boundFp: fp, fps: fp ? [fp] : [] };
      await CODES_KV.put(recKey(hash), JSON.stringify(fresh));
      return json({ ok: true, mode: "kv", state: "first" }, 200, CORS_HEADERS);
    }

    const known = Array.isArray(rec.fps) ? rec.fps.slice() : (rec.boundFp ? [rec.boundFp] : []);
    const isNewDevice = !!fp && known.indexOf(fp) < 0;

    if (isNewDevice && known.length >= MAX_DEVICES) {
      return json({
        ok: false, mode: "kv", reason: "devices_exceeded",
        msg: "该兑换码已在多台设备使用",
      }, 200, CORS_HEADERS);
    }

    if (rec.status === "used") {
      // 已核销：已登记设备重测；新设备在上限内也可登记进入（换设备回看/重测）
      if (isNewDevice) known.push(fp);
      const updatedUsed = Object.assign({}, rec, { fps: known, lastAt: now, lastFp: fp });
      await CODES_KV.put(recKey(hash), JSON.stringify(updatedUsed));
      return json({ ok: true, mode: "kv", state: isNewDevice ? "retest_new_device" : "retest" }, 200, CORS_HEADERS);
    }

    // 激活态使用（多设备续答 / 重进）：更新计数与设备列表，放行
    if (isNewDevice) known.push(fp);
    const updated = Object.assign({}, rec, {
      fps: known,
      uses: (rec.uses || 1) + 1,
      lastAt: now,
      lastFp: fp,
    });
    await CODES_KV.put(recKey(hash), JSON.stringify(updated));
    return json({ ok: true, mode: "kv", state: isNewDevice ? "new_device" : "reuse", uses: updated.uses }, 200, CORS_HEADERS);
  } catch (e) {
    // KV 读写异常 → 降级放行（可用性优先）
    return json({ ok: true, mode: "kv_error" }, 200, CORS_HEADERS);
  }
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ "Content-Type": "application/json" }, cors || {}),
  });
}
