/* 前端交互 + 结果渲染 v1.0 */
(function (g) {
"use strict";
var S = g.Score, ALL = g.ALL_ITEMS, OCC = g.OCC_RAW, META = g.QUIZ_META;
var CD = g.Codes || { isOpen: function(){return true;}, verify: function(){return {ok:true,open:true};}, fromUrl: function(){return "";}, markUsedLocal: function(){} };
var SECNAME = { 1: "第一部分 · 兴趣雷达", 2: "第二部分 · 工作风格", 3: "第三部分 · 价值取舍" };
var SECHINT = {
  1: "凭第一直觉作答，想的是「平时的你」，不是「理想中的你」。",
  2: "这一部分没有对错，描述的是你在工作里的自然反应。",
  3: "两个选项都是好选择——请选那个你更难割舍的。"
};
var KEY = "aptitude_compass_v1";
var idx = 0, ans = {}, done = null;
var startTime = null, timerInt = null, inTransition = false;
var activeCode = "";      // 本次会话使用的兑换码（用于水印与结果提交）
var activeHash = "";      // 哈希模式下的核销键
var SEC_SIZE = {};          // 每个部分题数
ALL.forEach(function (q) { SEC_SIZE[q.sec] = (SEC_SIZE[q.sec] || 0) + 1; });
function partPos(q) {       // 当前题在本部分的第几题
  var n = 0; for (var i = 0; i <= idx; i++) if (ALL[i].sec === q.sec) n++; return n;
}
function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  var m = Math.floor(sec / 60), s2 = sec % 60;
  return (m < 10 ? "0" : "") + m + ":" + (s2 < 10 ? "0" : "") + s2;
}
function tickTimer() {
  if (!startTime) return;
  var el = $("timer"); if (!el) return;
  var elapsed = (Date.now() - startTime) / 1000;
  el.textContent = "⏱ " + fmtTime(elapsed);
}
function stopTimer() { if (timerInt) { clearInterval(timerInt); timerInt = null; } }

function $(id) { return document.getElementById(id); }
function save() { try { localStorage.setItem(KEY, JSON.stringify({ i: idx, a: ans })); } catch (e) {} }
function load() { try { var d = JSON.parse(localStorage.getItem(KEY) || "null"); if (d && d.a) { idx = d.i || 0; ans = d.a; } } catch (e) {} }

function show(id) {
  ["cover", "quiz", "result"].forEach(function (s) { $(s).classList.toggle("on", s === id); });
  g.scrollTo(0, 0);
}

function render() {
  var q = ALL[idx];
  $("barfill").style.width = (idx / ALL.length * 100) + "%";   // 题目进度条用内联宽度
  $("secname").textContent = SECNAME[q.sec];
  $("prog").textContent = partPos(q) + " / " + SEC_SIZE[q.sec] + " 题";
  $("qnum").textContent = q.sec === 3 ? "情境取舍 · 第 " + (q.id.slice(1)) + " 题" : "第 " + (idx + 1) + " 题";
  $("qtext").textContent = q.sec === 3 ? q.stem : q.t;
  $("hint").textContent = SECHINT[q.sec];
  $("prev").disabled = idx === 0;

  var box = $("opts"); box.innerHTML = "";
  if (q.sec === 3) {
    box.classList.remove("opts5");
    [["a", 1], ["b", 2]].forEach(function (p) {
      var d = document.createElement("div");
      d.className = "opt" + (ans[q.id] === p[1] ? " sel" : "");
      d.innerHTML = '<span class="dot"></span><span>' + q[p[0]].t + "</span>";
      d.onclick = function () { pick(q.id, p[1]); };
      box.appendChild(d);
    });
  } else {
    box.classList.add("opts5");
    META.scale.forEach(function (s) {
      var d = document.createElement("div");
      d.className = "opt" + (ans[q.id] === s.v ? " sel" : "");
      d.innerHTML = '<span class="lb">' + s.label + '</span><span class="dot"></span>';
      d.onclick = function () { pick(q.id, s.v); };
      box.appendChild(d);
    });
  }
  $("next").disabled = ans[q.id] === undefined;
  $("next").textContent = idx === ALL.length - 1 ? "查看结果" : "下一题";
}

function pick(id, v) {
  ans[id] = v; save();
  var nodes = $("opts").children;
  for (var i = 0; i < nodes.length; i++) nodes[i].classList.remove("sel");
  var q = ALL[idx];
  var want = q.sec === 3 ? (v === 1 ? 0 : 1) : (v - 1);
  if (nodes[want]) nodes[want].classList.add("sel");
  $("next").disabled = false;
  // 不自动跳题：由用户点「下一题」推进，避免与按钮双触发导致跳题
  var nb = $("next"); if (nb) nb.textContent = (idx === ALL.length - 1) ? "查看结果" : "下一题";
}

function compute() {
  var prof = S.buildProfile(ans, ALL);
  var matched = S.matchOccupations(prof, OCC);
  var top = S.diversify(matched, 10);
  return {
    prof: prof, matched: matched, top: top,
    label: S.buildLabel(prof),
    talents: S.buildTalents(prof),
    hidden: S.buildHidden(prof),
    drains: S.buildDrains(prof),
    avoid: S.antiMatch(prof, OCC, matched, 10).slice(0, 3)
  };
}

/* ---------- 雷达图 ---------- */
function radar(prof) {
  var cx = 150, cy = 140, R = 104, HEX = S.HEX, n = 6;
  function pt(i, r) {
    var a = Math.PI / 180 * (60 * i - 90);
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }
  var grid = "";
  [0.25, 0.5, 0.75, 1].forEach(function (f) {
    var p = HEX.map(function (_, i) { return pt(i, R * f).map(function (v) { return v.toFixed(1); }).join(","); });
    grid += '<polygon points="' + p.join(" ") + '" fill="none" stroke="rgba(255,255,255,' + (f === 1 ? .16 : .075) + ')" stroke-width="1"/>';
  });
  var spokes = "", labels = "";
  HEX.forEach(function (t, i) {
    var e = pt(i, R); spokes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + e[0].toFixed(1) + '" y2="' + e[1].toFixed(1) + '" stroke="rgba(255,255,255,.075)"/>';
    var l = pt(i, R + 24);
    labels += '<text x="' + l[0].toFixed(1) + '" y="' + (l[1] + 4).toFixed(1) + '" text-anchor="middle" font-size="12.5" font-weight="700" fill="' +
      (i < 3 ? "#8B7BA8" : "#9C92AE") + '">' + t + "</text>";
  });
  var poly = HEX.map(function (t, i) {
    var v = Math.max(prof.pct["RI_" + t], 3) / 100;
    return pt(i, R * v).map(function (x) { return x.toFixed(1); }).join(",");
  }).join(" ");
  var dots = HEX.map(function (t, i) {
    var v = Math.max(prof.pct["RI_" + t], 3) / 100, p = pt(i, R * v);
    return '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.4" fill="#A698B8"/>';
  }).join("");
  return '<svg viewBox="0 0 300 285" role="img" aria-label="RIASEC 六型兴趣雷达图">' +
    '<defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#8B7BA8" stop-opacity=".55"/><stop offset="100%" stop-color="#A698B8" stop-opacity=".28"/>' +
    "</linearGradient></defs>" + grid + spokes +
    '<polygon points="' + poly + '" fill="url(#rg)" stroke="#8B7BA8" stroke-width="2" stroke-linejoin="round"/>' +
    dots + labels + "</svg>";
}

var TREND = { up: ["上升趋势", "up"], flat: ["需求平稳", ""], down: ["需求收缩", "dn"] };
var AIRISK = { low: "AI 替代风险低", mid: "AI 部分替代", high: "AI 冲击较大" };

function bar(label, v, lo) {
  return '<div class="brow"><div class="bt"><span>' + label + "</span><b>" + Math.round(v) + "</b></div>" +
    '<div class="btr' + (lo ? " lo" : "") + '"><i style="width:' + Math.max(2, Math.min(100, v)) + '%"></i></div></div>';
}

/* ---------- 结果渲染 ---------- */
function renderResult(r) {
  var p = r.prof, L = r.label;
  var h = "";

  // 头部
  h += '<div class="rhead"><div class="rcode">' + p.code.split("").map(function (c) { return "<b>" + c + "</b>"; }).join("") + "</div>";
  h += '<h2 class="rlabel">' + L.full + "</h2>";
  h += '<div class="ren">' + L.en + " · " + p.code + "</div>";
  h += '<p class="rline">' + L.line + "</p>";
  h += '<div class="rtags"><i>画像区分度 · ' + p.diffLabel + "</i><i>类型内聚 · " + p.consistencyLabel + "</i><i>作答 " + p.answered + " 题</i></div>";
  // 溯源水印：截图传播时可追到具体订单
  var d = new Date();
  var stamp = d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  var tail = activeCode ? ("兑换码 " + activeCode + " · ") : "";
  h += '<div class="wm">' + tail + "生成于 " + stamp + " · youngyeah.tech</div>";
  h += "</div>";

  // 截图提示放在头部：底部提示用户基本看不到（实测绝大多数人不会滚到底）
  h += '<div class="shotsave">' +
    '<div class="ss-row"><span class="ss-i">📱</span><span><b>截图保存</b>：本页为竖版长图，从最上方直接向下截屏即可，无需裁剪</span></div>' +
    '<div class="ss-row"><span class="ss-i">📄</span><span><b>存为 PDF</b>：滑到最下方点「保存为 PDF」，可得带图表的彩色完整版</span></div>' +
    "</div>";

  // 画像平坦时的专门提示
  if (p.flat) {
    h += '<div class="card" style="border-color:rgba(251,191,36,.35);background:rgba(251,191,36,.07)">' +
      "<h3>⚖️ 你的画像较为均衡</h3><p style='font-size:13px;color:var(--sub);margin:8px 0 0;line-height:1.75'>" +
      "六个兴趣维度的差距不大（极差仅 " + Math.round(p.spread) + " 分），说明你对多种工作都能适应，没有明显的排斥区。" +
      "这本身是优势——你的选择空间比别人大。下方的匹配分因此被<b>保守压缩</b>，请以「方向参考」而非「唯一答案」来看待；" +
      "建议重点关注<b>价值观排序</b>和<b>工作风格</b>两节，它们对你的区分力更强。</p></div>";
  }

  // 雷达
  h += '<div class="card"><h3>兴趣雷达 <span class="n">RIASEC</span></h3>' +
    '<p class="cap">六个维度的相对强度，决定你的职业方向感来自哪里</p>' +
    '<div class="radar">' + radar(p) + "</div><div class=\"rlegend\">";
  p.order.forEach(function (t, i) {
    var v = Math.round(p.pct["RI_" + t]);
    h += '<div class="rrow' + (i === 0 ? " top1" : "") + '"><span class="rlet">' + t + '</span>' +
      '<span class="rname">' + S.TYPE_NAME[t].split(" ")[0] + '</span>' +
      '<div class="rbar"><i style="width:' + Math.max(2, Math.min(100, v)) + '%"></i></div><b>' + v + "</b></div>";
  });
  h += "</div></div>";

  // 天赋三角
  h += '<div class="card"><h3>天赋三角 <span class="n">CORE</span></h3><p class="cap">你已经具备、但可能还没用在最对的地方的三项能力</p>';
  r.talents.forEach(function (t) {
    h += '<div class="tal"><div class="rk">' + t.rank + '</div><div class="bd"><b>' + t.name +
      '<span class="sc">' + t.pct + " 分" + (t.solid ? "" : " · 相对靠前") + "</span></b><p>" + t.desc + "</p></div></div>";
  });
  h += "</div>";

  // 隐藏优势
  if (r.hidden.length) {
    h += '<div class="card"><h3>隐藏优势 <span class="n">RARE</span></h3><p class="cap">这些组合在人群里不多见，也正是你最难被替代的部分</p>';
    r.hidden.forEach(function (x) { h += '<div class="hid"><b>✦ ' + x.title + "</b><p>" + x.desc + "</p></div>"; });
    h += "</div>";
  }

  // 工作风格
  h += '<div class="card"><h3>工作风格 <span class="n">BIG FIVE</span></h3><p class="cap">决定你在什么环境里能持续产出，而不是能不能做</p><div class="bars">';
  p.traits.forEach(function (t) { h += bar(t.name, t.pct, t.pct < 40); });
  h += "</div></div>";

  // 价值观
  h += '<div class="card"><h3>价值排序 <span class="n">WHY</span></h3><p class="cap">当薪水相同时，真正让你留下或离开的原因</p><div class="bars">';
  // 宽度直接用引擎算好的 pct：分母来自题库实测（每锚出现多少题），不再硬编码。
  // 旧版写死 n/9*100，题库从 9 题扩到 12 题后，最高档只能显示 33%，进度条永远填不满。
  p.valRank.forEach(function (v, i) {
    h += bar((i + 1) + ". " + S.VALUE_NAME[v.v], v.pct, v.pct === 0);
  });
  var vTotal = p.valTotal || 12, vMax = p.valRank.length ? p.valRank[0].max : 4;
  h += "</div><p class='note'>强迫取舍题共 " + vTotal + " 题，每个价值锚最多可被选中 " +
       vMax + " 次。分数 = 你实际选择它的次数占比（该锚最多出现在 " + vMax + " 道题里）。</p></div>";

  // 能量黑洞
  h += '<div class="card"><h3>能量黑洞 <span class="n">DRAIN</span></h3><p class="cap">不是「你做不好」，而是「做完会很累」——选职业时请主动避开</p>';
  r.drains.forEach(function (d) {
    h += '<div class="avoid"><div class="x">▾</div><div><b>' + d.name + "</b><p>" + d.desc + "</p></div></div>";
  });
  h += "</div>";

  // 作答质量兜底：匹配度整体偏低说明作答前后不一致，需明确提示，避免用户误以为产品不准
  var topFit = r.top.length ? r.top[0].fit : 0;
  if (topFit < 50) {
    h += '<div class="card" style="border-color:rgba(181,133,121,.35);background:rgba(181,133,121,.07)">' +
      "<h3>⚠️ 作答前后差异较大</h3>" +
      "<p style='font-size:13px;color:var(--sub);margin:8px 0 0;line-height:1.75'>" +
      "你的最高职业匹配度只有 <b>" + topFit + "%</b>，通常说明作答过程中有些题目选了相近的选项，" +
      "导致六个方向的信号互相抵消。这<b>不是你的问题，也不是结论不准</b>——" +
      "结果是可用的，只是「方向感」偏弱。" +
      "<br><br>建议：<b>重新测试</b>一次，每题想「平时的我」而不是「理想的我」，大约 15 分钟。" +
      "或者直接看上面的<b>价值排序</b>和<b>工作风格</b>，这两项受作答风格影响小，参考价值更稳。</p></div>";
  }

  // 职业匹配榜
  h += '<div class="card"><h3>职业匹配榜 <span class="n">TOP 10</span></h3>' +
    '<p class="cap">从 88 个职业中筛出，已按大类和 Holland 码去重，分数为相对全库的匹配度</p>';
  r.top.forEach(function (m, i) {
    var o = m.occ, tr = TREND[o.t] || TREND.flat;
    h += '<div class="job"><div class="jtop"><h4>' + (i + 1) + ". " + o.n + '<span class="g">' + o.g + " · " + o.o + "</span></h4>" +
      '<div class="fitv"><b>' + m.fit + '</b><span>匹配</span></div></div>';
    h += '<p class="jwhy">' + S.explain(p, m, i).join(" ") + "</p>";
    h += '<div class="jmeta"><i>💰 ' + o.p + '</i><i class="' + tr[1] + '">' + (o.t === "up" ? "↑ " : o.t === "down" ? "↓ " : "→ ") + tr[0] + "</i>" +
      '<i class="ai">🤖 ' + AIRISK[o.a] + "</i><i>🔑 " + o.c + "</i></div>";
    h += '<div class="jpath"><b>入行门槛：</b>' + o.b + "<br><b>路径：</b>" + o.h + "</div></div>";
  });
  h += "</div>";

  // 避坑
  h += '<div class="card"><h3>建议谨慎 <span class="n">CAUTION</span></h3><p class="cap">这些方向与你的主导倾向在环形上距离最远，硬做需要长期消耗意志</p>';
  r.avoid.forEach(function (a) {
    h += '<div class="avoid"><div class="x">✕</div><div><b>' + a.occ.n + '<span style="font-size:11px;color:var(--dim);font-weight:400"> · 匹配 ' + a.fit + "</span></b>" +
      "<p>" + a.occ.o + "</p></div></div>";
  });
  h += "</div>";

  // 30天行动
  h += '<div class="card"><h3>接下来 30 天 <span class="n">ACTION</span></h3>' +
    '<p class="cap">针对你匹配度最高的方向，给出的具体验证步骤（不是通用建议）</p>';
  buildActions(r).forEach(function (a) {
    h += '<div class="step"><div class="d">' + a.d + "</div><p>" + a.t + "</p></div>";
  });
  h += "</div>";

  // 导出区：两个通道并存
  //   ① 打印本页 → 带雷达图/配色的完整彩色 PDF（前端零成本）
  //   ② 留邮箱   → 邮件正文收到完整 HTML 报告（不附 PDF 附件，省流量、避免文本版显得廉价）
  h += '<div class="card noprint"><h3>保存你的结果</h3>' +
    '<p class="cap">两种方式都行，建议至少做一种</p>';

  h += '<div class="savebox">' +
    '<div class="savebox-t">方式一 · 一键存成彩色 PDF</div>' +
    '<div class="savestep"><b>1</b><span>点下面按钮，弹出打印窗口</span></div>' +
    '<div class="savestep"><b>2</b><span>选择「存储为 PDF」即可保存完整版</span></div>' +
    '</div>';
  h += '<div class="actions"><button class="btn" onclick="App.printPdf()">保存为 PDF（彩色完整版）</button></div>';

  h += '<div class="savebox" style="margin-top:22px;border-top:1px dashed rgba(56,51,68,.14);padding-top:20px">' +
    '<div class="savebox-t">方式二 · 发送到邮箱</div>' +
    '<div class="savestep"><b>1</b><span>填邮箱，完整报告直接发到你的邮箱</span></div>' +
    '<div class="savestep"><b>2</b><span>邮件正文含全部内容，随时可查、可转发</span></div>' +
    '</div>';
  h += '<div class="mailrow"><input id="email" type="email" inputmode="email" ' +
    'placeholder="your@email.com" autocomplete="email">' +
    '<button class="btn" onclick="App.sendPdf()">发送报告</button></div>';
  h += '<div class="msg" id="mailmsg"></div>';

  h += '<div class="actions" style="margin-top:16px">' +
    '<button class="btn ghost" onclick="App.restart()">重新测试</button></div>';
  h += '<p class="note">邮箱仅用于发送本次报告，不会用于其他用途，也不会分享给第三方。' +
    '发送后可随时回复退订并请求删除。</p>';
  h += "</div>";

  h += '<div class="foot">';
  h += '<b style="color:var(--sub)">© ' + new Date().getFullYear() + ' 职业天赋罗盘 · 保留所有权利</b><br>';
  h += '报告文本、职业库、计分模型与版式均为原创，未经授权不得复制、转载或用于商业再分发。<br>';
  h += '职业兴趣编码参照 O*NET® 数据库：U.S. Department of Labor, Employment and Training Administration (USDOL/ETA), ';
  h += 'used under the <a href="https://creativecommons.org/licenses/by/4.0/" style="color:var(--acc)">CC BY 4.0</a> license; ';
  h += 'O*NET® is a trademark of USDOL/ETA. 编码已本土化改编。<br>';
  h += '大五构念参照 IPIP（ipip.ori.org，公有领域）。未使用 MBTI® / Myers-Briggs® / 16Personalities 之内容或商标。<br>';
  h += '薪资与趋势为一线城市估算区间，仅供方向参考；本结果不构成心理诊断、医疗或投资建议。<br>';
  h += '<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener" style="color:var(--sub)">豫ICP备2026068556号-1</a><br>';
  h += '版本 v' + META.version + '</div>';


  $("result").innerHTML = h;
  show("result");
}

/* ---------- PDF / 邮箱 ---------- */
var ENDPOINT = (g.__CONFIG && g.__CONFIG.emailEndpoint) || null;   // 部署时配置，见 config.js

/* 兑换码闸门：拿不到有效码就不让开始 */
function showCodeGate(prefill, onOk) {
  var o = $("secov");
  o.innerHTML = '<div class="gate">' +
    '<div class="badge" style="margin-bottom:20px">ACCESS CODE</div>' +
    '<h2>请输入兑换码</h2>' +
    '<p>下单后客服会发给你一串兑换码，形如 <b>YC-XXXXXX</b></p>' +
    '<input id="codeinput" class="codeinput" placeholder="YC-XXXXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" value="' + (prefill || "") + '">' +
    '<button class="nb" id="codego" style="margin-top:16px">开始测试</button>' +
    '<div class="codemsg" id="codemsg"></div>' +
    '<div class="codetips">' +
      '<div class="ct-row"><span>✓</span><span>同一台设备再次进入会<b>自动跳过</b>这一步，不用重新输入</span></div>' +
      '<div class="ct-row"><span>✓</span><span>想在<b>另一台设备</b>（如手机换电脑）继续，用<b>同一个兑换码</b>即可</span></div>' +
      '<div class="ct-row"><span>✓</span><span>清理了浏览器记录也没关系，<b>重新输入同一个码</b>就能继续</span></div>' +
      "</div>" +
      '<p class="codenote">一码一人，请勿公开分享。如果提示码无效，请检查是否输错（区分中横线 -）。</p>' +
    "</div>";
  o.style.display = "flex";
  var inp = $("codeinput"), msg = $("codemsg");
  var checking = false;   // 防连点：服务端校验期间锁定按钮
  function showErr(text) {
    msg.className = "codemsg err";
    msg.textContent = text;
    checking = false;
    btnGo.disabled = false; btnGo.textContent = "开始测试";
  }
  var btnGo = $("codego");
  function submit() {
    if (checking) return;
    var r = CD.verify(inp.value);
    if (!r.ok) {
      msg.className = "codemsg err";
      msg.textContent = r.reason === "empty" ? "请输入兑换码"
        : r.reason === "used_local" ? "这个码在本机已经用过了，请换一个或联系客服"
        : "兑换码无效，请检查是否输错（区分中横线 -）";
      return;
    }
    activeCode = r.open ? "" : r.code;
    activeHash = r.hash || "";
    // 记住授权：中途关掉页面再回来，不必重新输码
    if (r.hash) CD.markOkLocal(r.hash);
    else if (r.code) CD.markOkLocal(r.code);
    // 开放模式 / 未配置服务端 → 直接放行（与原行为一致）
    if (r.open || !r.hash || !CD.checkServer) { proceed(); return; }
    // 服务端核验（B1）：检查码是否已在其他设备核销。超时/异常 → 降级放行
    checking = true;
    btnGo.disabled = true; btnGo.textContent = "校验中…";
    msg.className = "codemsg"; msg.textContent = "";
    CD.checkServer(r.code, function (res) {
      if (res && res.available && res.data && res.data.ok === false) {
        if (res.data.reason === "devices_exceeded") {
          showErr("该兑换码已在多台设备使用，已达设备数上限。如是本人更换了新设备，请联系客服重置。");
        } else {
          showErr("该兑换码已在其他设备完成测试并核销。如是本人换设备 / 清了浏览器记录，请联系客服恢复。");
        }
        return;
      }
      proceed();   // 服务端不可用 / 超时 / 各种 ok 状态 → 放行
    });
  }
  function proceed() {
    checking = false;
    o.style.display = "none";
    o.innerHTML = "";
    onOk();
  }
  btnGo.onclick = submit;
  inp.onkeydown = function (e) { if (e.key === "Enter" && !checking) submit(); };
  setTimeout(function () { try { inp.focus(); } catch (e) {} }, 120);
}

function showTransition(fromSec, toSec, cb) {
  var o = $("secov");
  var dots = "";
  for (var i = 1; i <= 3; i++) dots += '<i class="' + (i === toSec ? "on" : "") + '"></i>';
  o.innerHTML = '<div><div class="dots">' + dots + '</div>' +
    '<div class="ok">第 ' + fromSec + ' 部分已完成 ✓</div>' +
    '<h2>进入第 ' + toSec + ' 部分</h2>' +
    '<p>' + (SECNAME[toSec] || "") + "。" + (SECHINT[toSec] || "") + "</p>" +
    '<button class="nb" id="secgo">开始第 ' + toSec + ' 部分</button></div>';
  o.style.display = "flex";
  var locked = false;
  function close() {
    if (locked) return;          // 防连点重复触发
    locked = true;
    o.style.display = "none";
    cb();
  }
  // 只有点按钮才进入；点遮罩空白处、以及任何自动跳转都已移除
  var btn = $("secgo");
  if (btn) {
    btn.onclick = function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      close();
    };
  }
}
/* 30 天行动清单：三级匹配，保证建议真正贴合方向
     ① 职业级专属方案（15 个差异极大的职业，如算法工程师/编剧/心理咨询师）
     ② 职业大类方案（14 个大类）
     ③ 通用兜底
   旧版四步对所有人一致（只换职业名），属伪个性化，已重写。 */
function buildActions(r) {
  var BY_OCC = g.ACTIONS_BY_OCC || {};
  var BY_CAT = g.ACTIONS_BY_CAT || {};
  var t1 = r.top[0] ? r.top[0].occ : null;
  var t2 = r.top[1] ? r.top[1].occ : null;
  var steps = null, source = "";

  // ① 职业级
  if (t1 && BY_OCC[t1.n]) { steps = BY_OCC[t1.n]; source = "occ"; }
  // ② 大类级
  if (!steps && t1 && BY_CAT[t1.g]) { steps = BY_CAT[t1.g]; source = "cat"; }
  // 大类兜底：找 Holland 首字母相同的大类
  if (!steps && t1) {
    for (var k in BY_CAT) {
      if (OCC.some(function (o) { return o.g === k && o.c[0] === t1.c[0]; })) { steps = BY_CAT[k]; source = "cat"; break; }
    }
  }
  // ③ 通用兜底
  if (!steps) {
    source = "generic";
    steps = [
      { d: "Day 1-7",  t: "找 3 个正在做「" + (t1 ? t1.n : "目标职业") + "」的人聊 30 分钟，只问一件事：<b>你上周实际花最多时间的三件事是什么</b>。" },
      { d: "Day 8-14", t: "做一个最小的真实产出，不求完美，然后发出去拿到至少 10 个陌生人的反馈。" },
      { d: "Day 15-21", t: "记录每天的能量变化：哪件事让你兴奋，哪件事让你被抽干。" },
      { d: "Day 22-30", t: "基于记录决定是否投入 3-6 个月系统补课。" }
    ];
  }

  var out = steps.map(function (st, i) {
    var t = st.t;
    // 第二个动作里插入 Top2 对比（仅当 Top2 与 Top1 不同职业）
    if (i === 1 && t2 && t1 && t2.n !== t1.n) {
      t += " 同时可以给「<b>" + t2.n + "</b>」做一个小产出做对比，看哪个让你更想继续。";
    }
    return { d: st.d, t: t };
  });
  out.source = source;   // occ / cat / generic，便于调试
  return out;
}

/* 构造发给后端的报告数据（抽成独立函数，便于测试与复用） */
function buildPayload(email) {
  var d = done;
  return {
    email: email,
    code: activeCode || "",                 // 兑换码
    riasec: d.prof.code,                    // 六型码 SER / RIC ...
    label: d.label.full,
    version: META.version,
    ts: Date.now(),
    // 六型完整分数（用于邮件里的兴趣雷达条形图）
    riasecOrder: d.prof.order.map(function (t) {
      return { k: t, name: S.TYPE_NAME[t], short: S.TYPE_SHORT[t], pct: Math.round(d.prof.pct["RI_" + t]) };
    }),
    // 画像诊断
    diag: {
      spread: Math.round(d.prof.spread), diffLabel: d.prof.diffLabel,
      consistencyLabel: d.prof.consistencyLabel, flat: !!d.prof.flat,
      topFit: d.top.length ? d.top[0].fit : 0
    },
    traits: d.prof.traits.map(function (t) { return { name: t.name, pct: Math.round(t.pct) }; }),
    values: d.prof.values.map(function (v) { return S.VALUE_NAME[v] || v; }),
    talents: d.talents.map(function (t) { return { name: t.name, pct: t.pct, solid: t.solid, desc: t.desc }; }),
    hidden: d.hidden.map(function (h) { return { title: h.title, desc: h.desc }; }),
    drains: d.drains.map(function (d2) { return { name: d2.name, desc: d2.desc }; }),
    top: d.top.map(function (m, i) {
      return {
        n: m.occ.n, fit: m.fit, why: S.explain(d.prof, m, i).join(" "),
        barrier: m.occ.b, path: m.occ.h, pay: m.occ.p, group: m.occ.g,
        one: m.occ.o, trend: m.occ.t, ai: m.occ.a
      };
    }),
    // 建议谨慎（避坑）
    avoid: d.avoid.map(function (a) {
      return { n: a.occ.n, fit: a.fit, one: a.occ.o, group: a.occ.g };
    }),
    // 30 天行动清单（与结果页同一套逻辑，在邮件里重新生成）
    actions: buildActions(d)
  };
}

g.App = {
  start: function () {
    var urlCode = CD.fromUrl();

    // 1) URL 带码 → 直接校验
    if (urlCode) {
      var r = CD.verify(urlCode);
      if (r.ok) {
        activeCode = r.open ? "" : r.code;
        activeHash = r.hash || "";
        if (r.hash) CD.markOkLocal(r.hash); else CD.markOkLocal(r.code);
        g.App._begin();
        return;
      }
      // URL 码无效才落到闸门，并把码带进去提示用户
      showCodeGate(urlCode, function () { g.App._begin(); });
      return;
    }

    // 2) 本机曾通过校验 → 自动放行（避免中途退出后重输）
    if (!CD.isOpen() && CD.anyOk()) {
      var ok = CD.okLocal();
      activeHash = /^[0-9a-f]{64}$/.test(ok[0] || "") ? ok[0] : "";
      activeCode = activeHash ? "(已授权)" : (ok[0] || "");
      g.App._begin();
      return;
    }

    // 3) 开放模式（未配码池）→ 直接开始
    if (CD.isOpen()) { g.App._begin(); return; }

    // 4) 首次访问 → 弹闸门
    showCodeGate("", function () { g.App._begin(); });
  },
  _begin: function () {
    load(); if (!ALL[idx]) idx = 0;
    if (!startTime) startTime = Date.now();
    if (!timerInt) timerInt = setInterval(tickTimer, 1000);
    show("quiz"); render(); tickTimer();
  },
  prev: function () { if (idx > 0) { idx--; save(); render(); } },
  next: function () {
    if (ans[ALL[idx].id] === undefined) return;
    if (inTransition) return;          // 过渡中重复点击直接忽略
    if (idx < ALL.length - 1) {
      var cur = ALL[idx], nxt = ALL[idx + 1];
      if (nxt.sec !== cur.sec) {
        // 进入新分段 → 先显示过渡遮罩，点按钮才前进
        inTransition = true;
        showTransition(cur.sec, nxt.sec, function () {
          inTransition = false; idx++; save(); render();
        });
        return;
      }
      idx++; save(); render();
    } else {
      var miss = ALL.filter(function (q) { return ans[q.id] === undefined; }).length;
      if (miss) { alert("还有 " + miss + " 题未作答"); return; }
      $("barfill").style.width = "100%";
      done = compute();
      try { localStorage.removeItem(KEY); } catch (e) {}
      stopTimer();
      if (activeCode) {
        CD.markUsedByResult({ code: activeCode, hash: activeHash });
        // 服务端核销（B1）：结果生成即置为已用，fire-and-forget，失败不影响用户
        if (CD.redeemServer) { try { CD.redeemServer(activeCode); } catch (e) {} }
      }
      renderResult(done);
      if (g.__CONFIG && g.__CONFIG.onComplete) { try { g.__CONFIG.onComplete(done); } catch (e) {} }
    }
  },
  restart: function () {
    stopTimer(); startTime = null; ans = {}; idx = 0; done = null;
    try { localStorage.removeItem(KEY); } catch (e) {}
    show("cover");
  },
  printPdf: function () { g.print(); },
  _renderResult: renderResult,
  // ---- 以下为工具链（工具/截图、回归脚本）用的内部钩子，不影响正常交互 ----
  _pick: function (id, v) { pick(id, v); },          // 直接落一题的答案
  _next: function () { g.App.next(); },               // 走一遍真实的"下一题"逻辑
  _render: function () { render(); },                 // 重绘当前题
  _index: function () { return idx; },                // 当前题号（只读）
  _showGate: function (prefill) { showCodeGate(prefill || '', function () { g.App._begin(); }); },
  _clearAuth: function () {
    try { localStorage.clear(); } catch (e) {}
    try { sessionStorage.clear(); } catch (e) {}
  },
  _buildPayload: function () { return done ? buildPayload("test@example.com") : null; },
  _compute: compute,
  sendPdf: function () {
    var el = $("email"), msg = $("mailmsg"), v = (el.value || "").trim();
    msg.className = "msg";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) { msg.className = "msg err"; msg.textContent = "请输入有效的邮箱地址"; return; }
    if (!ENDPOINT) {
      msg.className = "msg err";
      msg.textContent = "邮件服务尚未配置（缺少 config.js）。可先用「下载 / 打印本页」保存结果。";
      return;
    }
    msg.textContent = "正在生成并发送…";
    var payload = buildPayload(v);
    g.__LAST_PAYLOAD__ = payload;
    fetch(ENDPOINT, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      msg.className = "msg ok"; msg.textContent = "✓ 已发送，请查收（含垃圾邮件箱）";
      el.value = ""; el.disabled = true;
    }).catch(function (e) {
      msg.className = "msg err"; msg.textContent = "发送失败，请稍后重试或改用「下载 / 打印本页」。";
    });
  }
};

// 断点续答：刷新后回到上次位置
g.addEventListener("beforeunload", function (e) {
  if (g.document.getElementById("quiz").classList.contains("on")) { e.preventDefault(); e.returnValue = ""; }
});
})(window);
