/**
 * EdgeOne Pages Edge Function —— 把完整报告发到用户邮箱
 * ------------------------------------------------------------------
 * 部署路径：项目根目录 /edge-functions/api/send-report.js
 *           自动生成路由 POST /api/send-report
 * 平台要求：必须 export default function onRequest(context)
 *
 * 环境变量（EdgeOne 控制台 → 项目设置 → 环境变量）：
 *   RESEND_API_KEY   Resend 的 API Key（re_ 开头）
 *   MAIL_FROM        发信地址，必须是已在 Resend 验证过的域名下，如 report@send.youngyeah.tech
 *   MAIL_FROM_NAME   发信人显示名，如 职业天赋罗盘
 *   CONTACT          客服联系方式（会印在邮件和 PDF 里）
 *
 * 设计取舍：
 *   - 邮件正文承载完整报告（HTML，含进度条等内联样式，无外部资源，
 *     邮件客户端不会因加载图片被拦而破版）。
 *   - 不发 PDF 附件：用户若想要带雷达图的彩色版 PDF，
 *     回到结果页点「保存为 PDF（彩色完整版）」由浏览器导出，
 *     比服务端生成更漂亮，也不占邮件体积。
 *   - 兑换码只用于标识与溯源，不做服务端核销（极简版方案）。
 * ------------------------------------------------------------------
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// EdgeOne 标准入口：onRequest(context)
export default async function onRequest(context) {
  const { request, env } = context;

  // CORS 预检
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405, CORS_HEADERS);
  }
    let payload;
  try { payload = await request.json(); }
  catch { return json({ ok: false, error: "bad_json" }, 400, CORS_HEADERS); }

  const email = String(payload.email || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    return json({ ok: false, error: "bad_email" }, 400, CORS_HEADERS);
  }
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) {
    return json({ ok: false, error: "server_not_configured" }, 500, CORS_HEADERS);
  }

  const code = String(payload.code || "").trim();
  const label = String(payload.label || "").trim();
  const riasec = String(payload.riasec || "").trim();
  const top = Array.isArray(payload.top) ? payload.top.slice(0, 10) : [];
  const talents = Array.isArray(payload.talents) ? payload.talents.slice(0, 3) : [];
  const hidden = Array.isArray(payload.hidden) ? payload.hidden.slice(0, 3) : [];
  const traits = Array.isArray(payload.traits) ? payload.traits : [];
  const values = Array.isArray(payload.values) ? payload.values : [];
  const drains = Array.isArray(payload.drains) ? payload.drains.slice(0, 3) : [];
  const riasecOrder = Array.isArray(payload.riasecOrder) ? payload.riasecOrder : [];
  const diag = payload.diag || {};
  const avoid = Array.isArray(payload.avoid) ? payload.avoid : [];
  const actions = Array.isArray(payload.actions) ? payload.actions : [];

  const subject = `【${env.MAIL_FROM_NAME || "职业天赋罗盘"}】你的职业天赋报告 · ${label || riasec}`;

  const html = buildEmailHTML({ label, riasec, top, talents, hidden, traits, values, drains, riasecOrder, diag, avoid, actions, code, env });
  const text = buildEmailText({ label, riasec, top, talents, hidden, traits, values, drains, riasecOrder, avoid, actions, code, env });

  // 不发 PDF 附件：邮件正文即完整报告（可看、可截图、可转发）。
  // 用户想要带雷达图和配色的彩色版 PDF 时，用结果页的「保存为 PDF」按钮自行导出。
  const body = {
    from: `${env.MAIL_FROM_NAME || "职业天赋罗盘"} <${env.MAIL_FROM}>`,
    to: [email],
    subject,
    html,
    text,
  };

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    return json({ ok: false, error: "send_failed", detail: data }, 502, CORS_HEADERS);
  }
  return json({ ok: true, id: data.id || null }, 200, CORS_HEADERS);
}


/* ---------------- 邮件正文（完整报告） ---------------- */
function buildEmailHTML({ label, riasec, top, talents, hidden, traits, values, drains, riasecOrder, diag, avoid, actions, code, env }) {
  const brand = env.MAIL_FROM_NAME || "职业天赋罗盘";
  const contact = env.CONTACT || "";
  const rows = top.map((t, i) =>
    `<tr>
       <td style="padding:8px 10px;border-bottom:1px solid #eee;color:#8B7BA8;font-weight:700">${i + 1}</td>
       <td style="padding:8px 10px;border-bottom:1px solid #eee">${esc(t.n || t.name || "")}</td>
       <td style="padding:8px 10px;border-bottom:1px solid #eee;text-align:right;font-weight:700">${t.fit}%</td>
     </tr>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#E5E1EC;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif">
<div style="max-width:560px;margin:0 auto;padding:28px 18px">
  <div style="background:#F0EDF6;border-radius:18px;padding:28px 24px">
    <div style="font-size:11px;letter-spacing:.2em;color:#8B7BA8;margin-bottom:14px">${esc(brand).toUpperCase()}</div>
    <div style="font-size:30px;font-weight:800;color:#383344;letter-spacing:-.5px;margin-bottom:6px">${esc(label)}</div>
    <div style="font-size:13px;color:#8B7BA8;letter-spacing:.18em;margin-bottom:20px">RIASEC · ${esc(riasec)}</div>
    <div style="font-size:14px;color:#6E6580;line-height:1.7">感谢完成测试。以下是你这次测评的完整报告，建议收藏本邮件，随时回看。</div>
    <div style="margin-top:16px;padding:12px 14px;border-radius:12px;background:rgba(139,123,168,.09);border:1px dashed rgba(139,123,168,.3)">
      <div style="font-size:12.5px;color:#6E6580;line-height:1.7">
         想要<b style="color:#8B7BA8">带雷达图的彩色版 PDF</b>？回到结果页点「保存为 PDF」即可导出。
      </div>
    </div>
  </div>

  ${riasecOrder.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:4px">兴趣雷达</div>
    <div style="font-size:12px;color:#9C92AE;margin-bottom:16px">六个维度的相对强度，决定你的职业方向感来自哪里</div>
    <table style="width:100%;border-collapse:collapse">
      ${riasecOrder.map((t, i) => `<tr>
        <td style="width:26px;padding:5px 0">
          <div style="width:24px;height:24px;line-height:24px;text-align:center;border-radius:7px;
            font-size:13px;font-weight:700;color:${i === 0 ? "#2A2435" : "#8B7BA8"};
            background:${i === 0 ? "#8B7BA8" : "rgba(139,123,168,.16)"};
            border:1px solid ${i === 0 ? "#8B7BA8" : "rgba(139,123,168,.3)"}">${t.k}</div>
        </td>
        <td style="width:62px;font-size:12.5px;color:#6E6580;padding:5px 8px">${esc(t.short)}</td>
        <td style="padding:5px 8px">
          <div style="background:rgba(56,51,68,.1);border-radius:99px;height:7px;overflow:hidden">
            <div style="width:${Math.max(2, Math.min(100, t.pct))}%;height:7px;background:#8B7BA8;border-radius:99px"></div>
          </div>
        </td>
        <td style="width:34px;text-align:right;font-size:13px;font-weight:700;color:#383344">${t.pct}</td>
      </tr>`).join("")}
    </table>
    <div style="font-size:11.5px;color:#9C92AE;margin-top:12px;line-height:1.7">
      完整六型（按强弱排序）：${riasecOrder.map((t, i) => `${i + 1}. ${esc(t.name)} ${t.pct}`).join("　")}
    </div>
  </div>` : ""}

  ${diag.diffLabel ? `<div style="background:#F0EDF6;border-radius:18px;padding:18px 24px;margin-top:16px">
    <div style="font-size:13px;color:#6E6580;line-height:1.8">
      <b style="color:#383344">画像诊断</b>　区分度：${esc(diag.diffLabel)}（极差 ${diag.spread} 分）
      　·　类型内聚：${esc(diag.consistencyLabel || "")}
    </div>
  </div>` : ""}

  ${diag.topFit && diag.topFit < 50 ? `<div style="background:rgba(181,133,121,.1);border:1px solid rgba(181,133,121,.3);border-radius:18px;padding:20px 24px;margin-top:16px">
    <div style="font-size:14px;font-weight:700;color:#B58579;margin-bottom:8px">⚠️ 作答前后差异较大</div>
    <div style="font-size:13px;color:#6E6580;line-height:1.75">
      你的最高职业匹配度只有 <b>${diag.topFit}%</b>，通常说明作答过程中有些题目选了相近的选项，导致六个方向的信号互相抵消。
      这<b>不是你的问题，也不是结论不准</b>——结果是可用的，只是「方向感」偏弱。<br><br>
      建议：<b>重新测试</b>一次，每题想「平时的我」而不是「理想的我」。或者直接看上面的<b>价值排序</b>和<b>工作风格</b>，这两项受作答风格影响小。
    </div>
  </div>` : ""}

  ${talents.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:14px">天赋三角</div>
    ${talents.map(t => `<div style="margin-bottom:12px">
        <div style="font-size:14px;font-weight:600;color:#383344">${esc(t.name)} <span style="color:#9C92AE;font-weight:400;font-size:12px">${t.pct} 分</span></div>
        <div style="font-size:13px;color:#6E6580;line-height:1.6">${esc(t.desc || "")}</div>
      </div>`).join("")}
  </div>` : ""}

  ${hidden.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:14px">隐藏优势</div>
    ${hidden.map(h => `<div style="margin-bottom:12px">
        <div style="font-size:14px;font-weight:600;color:#B89968">✦ ${esc(h.title)}</div>
        <div style="font-size:13px;color:#6E6580;line-height:1.6">${esc(h.desc || "")}</div>
      </div>`).join("")}
  </div>` : ""}

  ${traits.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:14px">工作风格</div>
    ${traits.map(t => `<table style="width:100%;border-collapse:collapse;margin-bottom:8px"><tr>
        <td style="width:76px;font-size:13px;color:#6E6580">${esc(t.name)}</td>
        <td style="padding:0 8px"><div style="background:rgba(56,51,68,.1);border-radius:99px;height:7px;overflow:hidden">
          <div style="width:${Math.max(2, Math.min(100, t.pct))}%;height:100%;background:linear-gradient(90deg,#8B7BA8,#A698B8);border-radius:99px"></div>
        </div></td>
        <td style="width:34px;text-align:right;font-size:13px;font-weight:700;color:#383344">${t.pct}</td>
      </tr></table>`).join("")}
    <div style="font-size:12px;color:#9C92AE;margin-top:6px">决定你在什么环境里能持续产出，而不是能不能做</div>
  </div>` : ""}

  ${values.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:12px">价值排序</div>
    <div style="font-size:14px;color:#383344;line-height:1.9">${values.map((v, i) => `${i + 1}. ${esc(v)}`).join("　　")}</div>
    <div style="font-size:12px;color:#9C92AE;margin-top:6px">当薪水相同时，真正让你留下或离开的原因</div>
  </div>` : ""}

  ${drains.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:12px">能量黑洞</div>
    ${drains.map(d => `<div style="margin-bottom:10px">
        <div style="font-size:13.5px;font-weight:600;color:#B58579">▾ ${esc(d.name)}</div>
        <div style="font-size:13px;color:#6E6580;line-height:1.6">${esc(d.desc || "")}</div>
      </div>`).join("")}
    <div style="font-size:12px;color:#9C92AE">不是"你做不好"，而是"做完会很累"——选职业时请主动避开</div>
  </div>` : ""}

  <div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:4px">职业匹配榜 TOP 10</div>
    <div style="font-size:12px;color:#9C92AE;margin-bottom:14px">从 88 个职业中筛出，已按大类和 Holland 码去重</div>
    ${top.map((t, i) => `<div style="border-top:1px solid rgba(56,51,68,.08);padding:13px 0">
      <table style="width:100%;border-collapse:collapse"><tr>
        <td style="font-size:14.5px;font-weight:700;color:#383344">
          ${i + 1}. ${esc(t.n || t.name)}
          <span style="font-weight:400;font-size:11.5px;color:#9C92AE">　${esc(t.group || "")}</span>
        </td>
        <td style="text-align:right;font-size:17px;font-weight:800;color:#8B7BA8">${t.fit}%</td>
      </tr></table>
      ${t.one ? `<div style="font-size:12.5px;color:#9C92AE;margin-top:3px">${esc(t.one)}</div>` : ""}
      ${t.why ? `<div style="font-size:12.5px;color:#6E6580;line-height:1.7;margin-top:7px;padding-left:9px;border-left:2px solid rgba(139,123,168,.4)">${esc(t.why)}</div>` : ""}
      <div style="font-size:12px;color:#9C92AE;margin-top:7px">
        ${t.pay ? "💰 " + esc(t.pay) : ""}
        ${t.trend === "up" ? "　↑ 上升" : t.trend === "down" ? "　↓ 收缩" : "　→ 平稳"}
        ${t.ai === "low" ? "　🤖 AI风险低" : t.ai === "high" ? "　🤖 AI冲击大" : "　🤖 AI部分替代"}
      </div>
      ${t.barrier ? `<div style="font-size:12px;color:#6E6580;margin-top:6px"><b>门槛：</b>${esc(t.barrier)}</div>` : ""}
      ${t.path ? `<div style="font-size:12px;color:#6E6580;margin-top:3px"><b>路径：</b>${esc(t.path)}</div>` : ""}
    </div>`).join("")}
  </div>

  ${avoid.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:4px">建议谨慎</div>
    <div style="font-size:12px;color:#9C92AE;margin-bottom:12px">这些方向与你的主导倾向在环形上距离最远，硬做需要长期消耗意志</div>
    ${avoid.map(a => `<div style="padding:8px 0">
      <div style="font-size:13.5px;font-weight:600;color:#B58579">✕ ${esc(a.n)}　<span style="font-weight:400;font-size:11.5px;color:#9C92AE">匹配 ${a.fit}%</span></div>
      ${a.one ? `<div style="font-size:12.5px;color:#6E6580;line-height:1.6">${esc(a.one)}</div>` : ""}
    </div>`).join("")}
  </div>` : ""}

  ${actions.length ? `<div style="background:#F0EDF6;border-radius:18px;padding:24px;margin-top:16px">
    <div style="font-size:16px;font-weight:700;color:#383344;margin-bottom:4px">接下来 30 天</div>
    <div style="font-size:12px;color:#9C92AE;margin-bottom:14px">天赋不验证就只是猜测，这四步用来低成本试错</div>
    ${actions.map(a => `<table style="width:100%;border-collapse:collapse;margin-bottom:10px"><tr>
      <td style="width:58px;vertical-align:top;font-size:11.5px;font-weight:700;color:#8B7BA8;padding-top:2px">${esc(a.d)}</td>
      <td style="font-size:13px;color:#6E6580;line-height:1.7">${a.t || ""}</td>
    </tr></table>`).join("")}
  </div>` : ""}

  <div style="text-align:center;color:#9C92AE;font-size:11px;line-height:1.9;margin-top:22px;padding-top:18px;border-top:1px solid rgba(56,51,68,.1)">
    <div style="background:rgba(139,123,168,.08);border-radius:10px;padding:12px;margin-bottom:14px;text-align:left">
      <div style="font-size:12.5px;color:#6E6580;line-height:1.7">
        💡 想要<b style="color:#8B7BA8">带雷达图的彩色版 PDF</b>？<br>
        回到测试结果页，点「保存为 PDF（彩色完整版）」即可导出。
      </div>
    </div>
    ${contact ? `遇到问题请联系：${esc(contact)}<br>` : ""}
    本次报告生成于 ${new Date().toISOString().slice(0, 10)}${code ? ` · 兑换码 ${esc(code)}` : ""}<br>
    <a href="https://beian.miit.gov.cn/" style="color:#9C92AE">豫ICP备2026068556号-1</a><br>
    职业兴趣编码参照 O*NET®（USDOL/ETA，CC BY 4.0），已做本土化改编。<br>
    本结果为职业探索参考，不构成心理诊断、医疗或投资建议。
  </div>
</div></body></html>`;
}

function buildEmailText({ label, riasec, top, talents, hidden, traits, values, drains, riasecOrder, avoid, actions, code, env }) {
  const L = [];
  L.push(`【${env.MAIL_FROM_NAME || "职业天赋罗盘"}】`);
  L.push(`你的结果：${label}（RIASEC ${riasec}）`);
  L.push("");
  if (riasecOrder.length) {
    L.push("— 兴趣雷达（按强弱）—");
    riasecOrder.forEach((t, i) => L.push(`${i + 1}. ${t.name}（${t.short}）${t.pct}`));
    L.push("");
  }
  if (avoid.length) {
    L.push("— 建议谨慎 —");
    avoid.forEach(a => L.push(`✕ ${a.n}（匹配 ${a.fit}%）：${a.one || ""}`));
    L.push("");
  }
  if (actions.length) {
    L.push("— 接下来 30 天 —");
    actions.forEach(a => L.push(`${a.d}：${String(a.t || "").replace(/<[^>]*>/g, "")}`));
    L.push("");
  }
  if (talents.length) {
    L.push("— 天赋三角 —");
    talents.forEach(t => L.push(`· ${t.name}（${t.pct} 分）：${t.desc || ""}`));
    L.push("");
  }
  if (hidden.length) {
    L.push("— 隐藏优势 —");
    hidden.forEach(h => L.push(`· ${h.title}：${h.desc || ""}`));
    L.push("");
  }
  if (traits.length) {
    L.push("— 工作风格 —");
    traits.forEach(t => L.push(`· ${t.name}: ${t.pct}`));
    L.push("");
  }
  if (values.length) {
    L.push("— 价值排序 —");
    L.push(values.join(" > "));
    L.push("");
  }
  if (drains.length) {
    L.push("— 能量黑洞（请主动避开）—");
    drains.forEach(d => L.push(`· ${d.name}：${d.desc || ""}`));
    L.push("");
  }
  L.push("— 职业匹配榜 TOP 10 —");
  top.forEach((t, i) => L.push(`${i + 1}. ${t.n || t.name} — ${t.fit}%`));
  L.push("");
  if (code) L.push(`兑换码：${code}`);
  L.push("豫ICP备2026068556号-1（beian.miit.gov.cn）");
  L.push("职业兴趣编码参照 O*NET（USDOL/ETA，CC BY 4.0）。本结果为职业探索参考，不构成心理诊断。");
  return L.join("\n");
}

/* ---------------- 说明 ----------------
   原先这里有一个后端生成 PDF 的实现（CIDFont 中文渲染，4KB）。
   现在改为不发附件，用户用结果页的「保存为 PDF」导出彩色完整版，
   因此该部分已移除。若将来要恢复邮件附件，可从这里重新接入。
   ------------------------------------------------------------ */

/* ---------------- 工具 ---------------- */
function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function pdfEsc(s) {
  return String(s == null ? "" : s)
    .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, "");   // PDF 文本层只保留 ASCII，中文由邮件正文承载
}

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: Object.assign({ "Content-Type": "application/json" }, cors || {}),
  });
}
