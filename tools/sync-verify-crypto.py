#!/usr/bin/env python3
# ==================================================================
# 把 engine/crypto.js 的哈希实现同步到 edge-functions/api/verify-code.js
# ------------------------------------------------------------------
# 为什么需要这个脚本：
#   verify-code.js 是独立的 Edge Function，无法 import 前端模块，
#   因此内嵌了一份与 engine/crypto.js 完全相同的 SHA-256 实现。
#   手写 K 常量表极易抄错（抄错哈希结果就与前端不一致，所有码全部失效），
#   所以用本脚本程序化提取，保证逐字节一致。
#
# 用法：修改 engine/crypto.js 的 SALT / ITER 后运行：
#   python3 tools/sync-verify-crypto.py
# deploy.sh 会在每次打包前自动执行。
# ==================================================================
import io
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "engine", "crypto.js")
DST = os.path.join(ROOT, "edge-functions", "api", "verify-code.js")

CORE_RE = re.compile(
    r"(var K = \[.*?function hashCode\(code\) \{.*?\n\})", re.S
)

HEADER = '''/**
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
'''

TAIL = '''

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
  return String(raw || "").trim().toUpperCase().replace(/\\s+/g, "");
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
'''


def main():
    src = io.open(SRC, encoding="utf-8").read()
    m = CORE_RE.search(src)
    if not m:
        raise SystemExit("ERROR: 无法在 engine/crypto.js 中定位哈希核心实现")
    out = HEADER + m.group(1) + TAIL
    io.open(DST, "w", encoding="utf-8").write(out)
    print("✓ 已同步 engine/crypto.js → edge-functions/api/verify-code.js")


if __name__ == "__main__":
    main()
