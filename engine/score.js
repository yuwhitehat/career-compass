/**
 * 计分与判定引擎 v1.0
 * ==================================================================
 * 四层结构：
 *   Layer 1  原始分聚合（含反向计分）
 *   Layer 2  标准化 → 0-100 画像分 + 个人内 z 分
 *   Layer 3  组合判定 → Holland 三字母码 / 一致性 / 区分度 / 大五风格 / 价值锚
 *   Layer 4  职业匹配 → Holland 六边形邻接加权 + 大五要求适配 + 价值观对齐
 * ==================================================================
 */
(function (g) {
"use strict";

/* ---------- 常量 ---------- */
var HEX = ["R", "I", "A", "S", "E", "C"];          // Holland 环形顺序
var BIG5 = ["O", "C5", "E5", "A5", "N5"];
var VALUES = ["achievement", "influence", "mastery", "creation", "autonomy", "security", "connection"];
/* MEASURED = 题库真正测得到的价值锚（决定结果页展示哪几行、分母怎么算）。
   "connection"（联结）目前只写在职业库的 v 字段里，第三部分 12 题中并未出题，
   因此用户永远拿不到分——若照旧展示，结果页会出现一行恒为 0% 的「联结」。
   故：展示与计分只用 MEASURED；职业标注仍保留 connection 语义。 */
var MEASURED = VALUES.filter(function (v) { return v !== "connection"; });
var MEASURED_SET = {};
MEASURED.forEach(function (v) { MEASURED_SET[v] = 1; });
function isMeasured(v) { return !!MEASURED_SET[v]; }

var TYPE_NAME = {
  R: "现实型 Realistic", I: "研究型 Investigative", A: "艺术型 Artistic",
  S: "社会型 Social",     E: "企业型 Enterprising",  C: "常规型 Conventional"
};
var TYPE_SHORT = { R: "动手造物", I: "追根究底", A: "审美原创", S: "点亮他人", E: "破局成交", C: "秩序精算" };

var VALUE_NAME = {
  achievement: "成就", influence: "影响", mastery: "专精",
  creation: "创造", autonomy: "自主", security: "安全", connection: "联结"
};

var BIG5_NAME = { O: "开放性", C5: "尽责性", E5: "外向性", A5: "宜人性", N5: "情绪稳定性" };

/* ---------- 常模（冷启动用理论线性映射，收集数据后替换为真实百分位） ---------- */
/* 结构: NORMS[dim] = [p10,p25,p50,p75,p90] 原始分切点，用于插值出百分位          */
var NORMS = null;   // ← 上线 300+ 份样本后填入，见 docs/方法论.md 第 5 节

/* ==================================================================
   Layer 1 + 2  原始分 → 画像分
   ================================================================== */
function aggregate(answers, items) {
  var riP1 = {}, riP3 = {}, riP3Max = {}, b5 = {}, b5n = {}, valCount = {};
  HEX.forEach(function (t) { riP1[t] = 0; riP3[t] = 0; riP3Max[t] = 0; });
  BIG5.forEach(function (t) { b5[t] = 0; b5n[t] = 0; });
  VALUES.forEach(function (v) { valCount[v] = 0; });

  // Part3 每型的"可达上限"（用于归一化，消除题型配额不均）
  items.forEach(function (q) {
    if (q.sec !== 3) return;
    ["a", "b"].forEach(function (side) {
      var ri = (q[side].hit && q[side].hit.RI) || {};
      for (var t in ri) riP3Max[t] += ri[t];
    });
  });

  // Part1 每型题数（用于归一化上下限：n 题 × 1..5）。题库扩到 5 题/型后不能硬编码
  var n1 = {};
  HEX.forEach(function (t) { n1[t] = 0; });
  items.forEach(function (q) { if (q.sec === 1) n1[q.k]++; });

  // 每个价值锚的"可达上限"= 该锚出现在多少个 Part3 题目里。
  // 同一题两侧锚必不同，所以每题只能给一个锚 +1；上限即题目数。
  // 必须在引擎里算：UI 若硬编码分母（曾用 9），题库一改进度条就再也填不满。
  var valMax = {};
  VALUES.forEach(function (v) { valMax[v] = 0; });
  items.forEach(function (q) {
    if (q.sec !== 3) return;
    var seen = {};
    ["a", "b"].forEach(function (side) {
      var v = (q[side].hit && q[side].hit.V) || null;
      if (v && !seen[v]) { seen[v] = 1; valMax[v] += 1; }
    });
  });

  var answered = 0;
  items.forEach(function (q) {
    var a = answers[q.id];
    if (a === undefined || a === null) return;
    answered++;

    if (q.sec === 1) {                       // Likert 1-5 → RIASEC
      riP1[q.k] += a;
    } else if (q.sec === 2) {                // Likert 1-5 → 大五（含反向）
      b5[q.k] += q.r ? (6 - a) : a;
      b5n[q.k] += 1;
    } else if (q.sec === 3) {                // 强迫二选一 → RIASEC + 价值观
      var opt = q[a === 1 ? "a" : "b"];      // a=1 选左侧, a=2 选右侧
      if (opt && opt.hit) {
        var ri = opt.hit.RI || {};
        for (var t in ri) riP3[t] += ri[t];
        if (opt.hit.V) valCount[opt.hit.V] += 1;
      }
    }
  });

  /* ---- 标准化 ---- */
  var pct = {};   // 0-100 画像分

  HEX.forEach(function (t) {
    var p1 = lin(riP1[t], n1[t], n1[t] * 5);                        // n题×(1..5)，n1 由题库动态统计
    var p3 = riP3Max[t] > 0 ? lin(riP3[t], 0, riP3Max[t]) : null;
    pct["RI_" + t] = p3 === null ? p1 : (0.82 * p1 + 0.18 * p3);
    // Part1 有 30 题(每型 5 题，分辨率细)，Part3 仅 12 题(每型 4 题、每型上限 8 分，分辨率粗)。
    // 权重给到 0.26 时，Part3 会带来 ±26 分的跳变并制造虚假区分度，故降到 0.18。
  });

  BIG5.forEach(function (t) {
    var n = b5n[t] || 1;
    pct["B5_" + t] = lin(b5[t], n * 1, n * 5);
  });

  // 价值观：按被选中次数排序。同时给出 max（可达上限）与 pct（0-100），
  // 让 UI 直接渲染宽度，不必再自己猜分母。
  var valRank = MEASURED.map(function (v) {
    return {
      v: v, n: valCount[v], max: valMax[v],
      pct: valMax[v] ? Math.round(valCount[v] / valMax[v] * 100) : 0
    };
  }).sort(function (x, y) { return y.n - x.n; });

  return {
    riP1: riP1, riP3: riP3, b5: b5, pct: pct,
    valRank: valRank, valMax: valMax, valTotal: items.filter(function (q) { return q.sec === 3; }).length,
    answered: answered
  };
}

function lin(raw, lo, hi) { return clamp((raw - lo) / (hi - lo) * 100, 0, 100); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

/* ---- 个人内 z 分（用于判定三字母码与区分度）---- */
function withinPerson(agg) {
  var v = HEX.map(function (t) { return agg.pct["RI_" + t]; });
  var mean = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
  var sd = Math.sqrt(v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / v.length);
  var z = {};
  // sd≈0 → 六型无差异，返回全 0，交给 flat 分支处理，绝不编造"鲜明"结论
  HEX.forEach(function (t) { z[t] = sd < 0.5 ? 0 : (agg.pct["RI_" + t] - mean) / sd; });
  return { mean: mean, sd: sd, z: z };
}

/* ==================================================================
   Layer 3  组合判定
   ================================================================== */
function hexDist(a, b) {                    // Holland 环形距离 0..3
  var d = Math.abs(HEX.indexOf(a) - HEX.indexOf(b));
  return Math.min(d, 6 - d);
}
function adjWeight(d) { return d === 0 ? 1.0 : d === 1 ? 0.55 : d === 2 ? 0.22 : 0.0; }

function buildProfile(answers, items) {
  var agg = aggregate(answers, items);
  var wp = withinPerson(agg);
  var pct = agg.pct;
  var valRank = agg.valRank, valMax = agg.valMax, valTotal = agg.valTotal;

  // --- 三字母码：按个人内 z 分排序（避免整体作答偏高/偏低导致误判）---
  var order = HEX.slice().sort(function (a, b) { return wp.z[b] - wp.z[a]; });
  var code = order.slice(0, 3).join("");

  // --- 一致性 consistency：Top2 在环形上的距离（越近越内聚，方向越清晰）---
  var consistency = hexDist(order[0], order[1]);          // 0=极内聚 3=矛盾
  var consistencyLabel = ["高度内聚", "较为内聚", "跨度较大", "跨度极大"][consistency];

  // --- 区分度 differentiation：用 0-100 画像分的绝对极差（Holland 分化指数思路）
  //     不用 z 分差：六型只差 6 分时 sd 极小，z 差会虚高到 2.1，把"没偏好"误判成"非常鲜明"
  var hi = pct["RI_" + order[0]], lo = pct["RI_" + order[order.length - 1]];
  var spread = hi - lo;
  var diff = spread, diffZ = wp.z[order[0]] - wp.z[order[order.length - 1]];
  var diffLabel = spread >= 45 ? "非常鲜明" : spread >= 28 ? "比较鲜明" : spread >= 14 ? "中等" : "较为均衡";
  var flat = spread < 14;                                   // 画像平坦 → 走"广谱推荐"分支

  // --- 大五风格 ---
  var traits = BIG5.map(function (t) { return { k: t, name: BIG5_NAME[t], pct: pct["B5_" + t] }; })
                   .sort(function (a, b) { return b.pct - a.pct; });

  // --- 价值锚 ---
  var values = agg.valRank.slice(0, 3).map(function (r) { return r.v; });

  return {
    pct: pct, riP1: agg.riP1, order: order, code: code,
    consistency: consistency, consistencyLabel: consistencyLabel,
    diff: diff, diffZ: diffZ, spread: spread, diffLabel: diffLabel, flat: flat,
    traits: traits, values: values, valRank: agg.valRank,
    valMax: valMax, valTotal: valTotal,
    answered: agg.answered
  };
}

/* ==================================================================
   Layer 4  职业匹配
   ================================================================== */
function codeWeights(code) {
  // 三字母码 → 六型权重（位置权重 + 环形邻接渗透），归一化
  var posW = [0.50, 0.30, 0.20];
  var base = {}; HEX.forEach(function (t) { base[t] = 0; });
  for (var i = 0; i < code.length; i++) {
    var L = code[i];
    if (base[L] === undefined) continue;
    base[L] += posW[i];
  }
  var w = {}; HEX.forEach(function (t) { w[t] = 0; });
  HEX.forEach(function (t) {
    if (!base[t]) return;
    HEX.forEach(function (u) { w[u] += base[t] * adjWeight(hexDist(t, u)) * (t === u ? 0.65 : 0.35); });
  });
  var sum = 0; HEX.forEach(function (t) { sum += w[t]; });
  if (sum > 0) HEX.forEach(function (t) { w[t] /= sum; });
  return w;
}

var B5_THRESHOLD = { 2: 58, 1: 45 };   // 要求等级 → 及格百分位

/* 单个大五维度的适配分 0..115
   设计要点：用"加权平均"而非"求和"，否则要求维度越多的职业（如医生 5 项）
   会被系统性压低，导致冷门高门槛职业永远排不进 Top —— 实测覆盖率只有 46/88。 */
function dimFit(u, d) {
  // 以"刚好达标"为中性点 50：高于要求加分，低于要求扣分。
  // 上一版用"只罚不奖"的写法导致多数用户饱和在 ~100，几乎不产生区分度
  // （实测职业覆盖率从 46 掉到 35），故改为双向线性。
  var need = B5_THRESHOLD[d] || 45;
  return clamp(50 + (u - need) * 1.1, 0, 100);
}

function matchOccupations(prof, occList) {
  var out = [];
  occList.forEach(function (o) {
    var w = codeWeights(o.c);
    var codeMatch = 0;
    HEX.forEach(function (t) { codeMatch += w[t] * prof.pct["RI_" + t]; });

    // 精确码奖励：用户 Top3 集合与职业码重合度
    var userSet = prof.order.slice(0, 3);
    var overlap = 0;
    for (var i = 0; i < o.c.length; i++) if (userSet.indexOf(o.c[i]) >= 0) overlap++;
    var exactBonus = (overlap === 3 ? 9 : overlap === 2 ? 4.5 : 0) + (o.c === prof.code ? 5 : 0);

    // 大五要求适配
    var num = 0, den = 0;
    for (var j = 0; j < BIG5.length; j++) {
      var d = o.d[j]; if (!d) continue;
      var wt = d === 2 ? 1.0 : 0.5;
      num += wt * dimFit(prof.pct["B5_" + BIG5[j]], d); den += wt;
    }
    var demandFit = den > 0 ? num / den : 50;   // 无风格要求 → 中性偏上

    // 价值观对齐
    // 分母只统计"题库真的测得到"的锚：否则像「心理咨询师」(v: connection+autonomy)
    // 会因 connection 永远无法命中，被系统性扣掉一半 valueFit。
    var vn = 0, vDen = 0;
    (o.v || []).forEach(function (v) {
      if (!isMeasured(v)) return;
      vDen++;
      if (prof.values.indexOf(v) >= 0) vn++;
    });
    var valueFit = vDen > 0 ? (vn / vDen) * 100 : 50;

    var raw = 0.60 * codeMatch + 0.22 * demandFit + 0.13 * valueFit + 0.05 * exactBonus;

    out.push({
      occ: o, score: raw,
      parts: { codeMatch: codeMatch, demandFit: demandFit, valueFit: valueFit, exactBonus: exactBonus }
    });
  });

  out.sort(function (a, b) { return b.score - a.score; });
  var mx = out.length ? out[0].score : 1, mn = out.length ? out[out.length - 1].score : 0;
  // 画像越扁平 → 置信度越低 → 展示分区间被压缩，避免给"随便答答"的用户一个 99 分的假结论
  var clarity = clamp((prof.spread - 10) / 40, 0.30, 1);
  var span = Math.max(mx - mn, 1e-6);
  out.forEach(function (r) {
    r.fit = clamp(Math.round(11 + (r.score - mn) / span * 88 * clarity), 1, 99);
  });
  out.clarity = clarity;
  return out;
}

/* 多样性重排：同一 g 大类每多一个就递减权重。
   否则 R-A 型用户的 Top10 会塞满"插画/摄影/动画/烘焙/珠宝"，
   看起来像同一个建议重复十遍，也造成职业库覆盖率坍塌。 */
function diversify(ranked, n, step) {
  step = step || 5;
  var pool = ranked.slice(), picked = [], gCnt = {}, cCnt = {};
  function penalty(o) {
    return (gCnt[o.g || "其他"] || 0) * step + (cCnt[o.c] || 0) * step * 0.9;
  }
  while (picked.length < n && pool.length) {
    var bi = 0, bv = -Infinity;
    for (var i = 0; i < pool.length; i++) {
      var adj = pool[i].score - penalty(pool[i].occ);
      if (adj > bv) { bv = adj; bi = i; }
    }
    var pick = pool.splice(bi, 1)[0];
    gCnt[pick.occ.g || "其他"] = (gCnt[pick.occ.g || "其他"] || 0) + 1;
    cCnt[pick.occ.c] = (cCnt[pick.occ.c] || 0) + 1;
    pick.divScore = bv;
    picked.push(pick);
  }
  // 重排后重算展示分。关键：必须沿用「全库」的 min/max 标尺，
  // 若用被选中子集自身做 min-max，末位永远被压到 11 分，看起来像"不推荐"。
  if (picked.length && ranked.length > 1) {
    var amx = ranked[0].score, amn = ranked[ranked.length - 1].score, asp = Math.max(amx - amn, 1e-6);
    var cl = ranked.clarity === undefined ? 1 : ranked.clarity;
    picked.forEach(function (r) {
      r.rawFit = r.fit;
      r.fit = clamp(Math.round(11 + (r.divScore - amn) / asp * 88 * cl), 1, 99);
    });
  }
  return picked;
}

/* 反向匹配 → 避坑清单
   必须传入已匹配结果：上一版只用"环形距离 + 大五缺口"打分，
   导致同一个职业同时出现在 Top 推荐和避坑里（SER 型的"健身教练"就是这个问题）。 */
function antiMatch(prof, occList, matched, topN) {
  topN = topN || 12;
  var banned = {};
  if (matched && matched.length) matched.slice(0, topN).forEach(function (m) { banned[m.occ.n] = 1; });

  // 候选池：真实匹配分排在后半段的职业（保证避坑清单本身是自洽的低分）
  var pool = matched && matched.length > 20
    ? matched.slice(Math.floor(matched.length * 0.45))
    : (matched || []).slice();

  return pool.filter(function (m) { return !banned[m.occ.n]; }).map(function (m) {
    var o = m.occ;
    var d = hexDist(prof.order[0], o.c[0]);
    var strain = 0;
    for (var j = 0; j < BIG5.length; j++) {
      if (o.d[j] === 2 && prof.pct["B5_" + BIG5[j]] < 38) strain += 2;
      else if (o.d[j] === 1 && prof.pct["B5_" + BIG5[j]] < 30) strain += 1;
    }
    return { occ: o, risk: d * 10 + strain * 8 + (100 - m.fit) * 0.25, fit: m.fit };
  }).sort(function (a, b) { return b.risk - a.risk; });
}

/* ==================================================================
   Layer 5  人格标签与解读文案生成
   ================================================================== */
var ARCHETYPE = {
  R: { name: "建造者", en: "The Builder", line: "你把想法变成能被摸到的东西。" },
  I: { name: "解密者", en: "The Decoder", line: "你不满足于答案，你要的是原理。" },
  A: { name: "造物者", en: "The Maker",  line: "你天生要创造没人要求你做的东西。" },
  S: { name: "点燃者", en: "The Igniter", line: "你让身边的人变得比原来更好。" },
  E: { name: "破局者", en: "The Mover",   line: "你把可能性变成已经发生的事。" },
  C: { name: "秩序师", en: "The Systematizer", line: "你在混乱里建立可复用的秩序。" }
};

var MODIFIER = [
  { k: "O",  hi: "跨界", lo: "务实" },
  { k: "C5", hi: "精准", lo: "随性" },
  { k: "E5", hi: "外向", lo: "静默" },
  { k: "A5", hi: "温和", lo: "锋利" },
  { k: "N5", hi: "抗压", lo: "敏感" }
];

function buildLabel(prof) {
  var base = ARCHETYPE[prof.order[0]];
  // 选一个"最有辨识度"的修饰词：偏离 50 最远的大五维度
  var best = null;
  prof.traits.forEach(function (t) {
    var m = MODIFIER.filter(function (x) { return x.k === t.k; })[0];
    if (!m) return;
    var dev = Math.abs(t.pct - 50);
    if (!best || dev > best.dev) best = { dev: dev, word: t.pct >= 50 ? m.hi : m.lo };
  });
  var mod = best && best.dev >= 18 ? best.word : "";
  var second = ARCHETYPE[prof.order[1]];
  return {
    full: mod ? mod + "的" + base.name : base.name,
    en: base.en,
    line: base.line,
    blend: second ? base.name + " × " + second.name : base.name,
    modifier: mod
  };
}

/* 天赋三角：三条最突出的可迁移优势 */
var TALENT_FLOOR = 46;   // 低于此分不称为"天赋"

function buildTalents(prof) {
  var out = [];
  prof.order.slice(0, 3).forEach(function (t, i) {
    var v = prof.pct["RI_" + t];
    out.push({
      rank: i + 1, type: t, name: TYPE_SHORT[t], pct: Math.round(v),
      solid: v >= TALENT_FLOOR,          // true=实打实的优势 false=相对靠前但不突出
      desc: v >= TALENT_FLOOR ? TALENT_DESC[t] : SOFT_DESC[t]
    });
  });
  return out;
}
var SOFT_DESC = {
  R: "动手落地不是你的强项区，但在必要时你能补位，不会成为短板。",
  I: "你不排斥分析，只是它不是你的主要驱动力；可以借助工具或搭档补足。",
  A: "审美表达不是你的天然语言，但你能识别好坏，也愿意为它让路。",
  S: "人际不是你的主战场，但你能维持必要的协作关系。",
  E: "推动和说服对你不是本能，但你能在明确目标下做到。",
  C: "秩序和细节不是你的偏好，但你能在关键节点上守住底线。"
};
var TALENT_DESC = {
  R: "能把方案落地成可用的实物或流程，是团队里真正「做出来」的那个人。",
  I: "能穿透表象找到根因，复杂问题到你手里会被拆成可解的结构。",
  A: "对形式、节奏和表达有天然判断力，能产出别人抄不走的东西。",
  S: "能读懂没说出口的需求，让人愿意信任你、跟着你走。",
  E: "能推动事情发生：定目标、说服人、承担风险并拿到结果。",
  C: "能把混乱整理成可复用、可核查的系统，是可靠性的来源。"
};

/* 隐藏优势：稀有组合 */
var RARE_COMBOS = [
  { need: ["I", "E"], gap: 2, title: "能把复杂讲简单", desc: "研究型深度 + 企业型表达的稀有组合。你既能搞懂，也能说服——这是咨询、行业研究、技术布道的核心能力。" },
  { need: ["A", "C"], gap: 2, title: "能落地的审美", desc: "艺术型原创 + 常规型严谨。大多数有审美的人交付不了，大多数能交付的人没审美。你两边都占。" },
  { need: ["S", "I"], gap: 2, title: "理性共情者", desc: "社会型共情 + 研究型分析。你能同时理解人的情绪和问题的结构，适合心理、用研、组织诊断这类高判断力岗位。" },
  { need: ["R", "A"], gap: 2, title: "手感型创造者", desc: "现实型动手 + 艺术型审美。你的创造不是空想，而是能真的做出来的东西。" },
  { need: ["E", "C"], gap: 2, title: "可复制的增长力", desc: "企业型冲劲 + 常规型秩序。你能在扩张的同时不把盘子搞乱，这是操盘手最稀缺的素质。" },
  { need: ["R", "S"], gap: 2, title: "动手的助人者", desc: "现实型技术 + 社会型关怀。你能用具体的技能直接改善别人的处境，医疗、康复、营养类方向天然契合。" },
  { need: ["I", "A"], gap: 2, title: "结构化想象力", desc: "研究型逻辑 + 艺术型发散。你的创意有骨架，不是随机的灵感。" },
  { need: ["A", "E"], gap: 2, title: "会卖的创作者", desc: "艺术型内容力 + 企业型商业感。多数创作者缺的正是你有的那一半。" },
  { need: ["S", "E"], gap: 2, title: "温度型领导者", desc: "社会型关怀 + 企业型推动。你带团队靠的是人愿意跟，而不是靠压。" },
  { need: ["C", "I"], gap: 2, title: "系统级严谨", desc: "常规型秩序 + 研究型深度。你能建立既规范又经得起推敲的体系。" },
  { need: ["R", "I"], gap: 2, title: "工程型探究者", desc: "现实型实操 + 研究型原理。你不只会用，还知道为什么，能快速定位真实故障点。" },
  { need: ["C", "S"], gap: 2, title: "可靠的服务者", desc: "常规型细致 + 社会型体贴。你交付的服务既稳定又有人情味，客户粘性高。" },
  { need: ["R", "E"], gap: 2, title: "实操型创业者", desc: "现实型动手 + 企业型商业驱动。你不只会把东西做出来，还敢把它卖出去——这是从手艺人到品牌主理人最稀缺的一跳。" },
  { need: ["R", "C"], gap: 2, title: "精密执行者", desc: "现实型实操 + 常规型严谨。在需要既动手又不能出错的领域（精密制造、医疗操作、航空维护），你是那种别人放心把关键环节交给的人。" },
  { need: ["A", "S"], gap: 2, title: "疗愈型创作者", desc: "艺术型审美 + 社会型共情。你做出来的东西不只好看，还能让人感到被理解——教育产品、用户体验、疗愈内容天然契合。" }
];

function buildHidden(prof) {
  var hits = [];
  var COMBO_FLOOR = 55;   // 两个型都必须真实达到中上水平，才算"稀有组合"
  RARE_COMBOS.forEach(function (rc) {
    var i0 = prof.order.indexOf(rc.need[0]), i1 = prof.order.indexOf(rc.need[1]);
    if (i0 < 0 || i1 < 0) return;
    if (Math.max(i0, i1) > rc.gap) return;
    var v0 = prof.pct["RI_" + rc.need[0]], v1 = prof.pct["RI_" + rc.need[1]];
    if (v0 < COMBO_FLOOR || v1 < COMBO_FLOOR) return;
    var copy = Object.assign({}, rc, { _strength: v0 + v1 });   // 两型 pct 之和越高越贴切
    hits.push(copy);
  });
  // 大五型隐藏优势
  var t = {}; prof.traits.forEach(function (x) { t[x.k] = x.pct; });
  if (t.N5 >= 68 && t.C5 >= 60) hits.push({ title: "高压环境的稳定器", _strength: t.N5 + t.C5, desc: "情绪稳定 + 尽责双高。越是混乱紧急的场合，你的产出越可靠——这在医疗、航空、金融风控、危机公关里是稀缺资产。" });
  if (t.O >= 70 && t.E5 <= 42) hits.push({ title: "深度工作体质", _strength: t.O + (50 - t.E5), desc: "高开放 + 低外向。你能长时间独自钻研新领域而不感到消耗，这是研究、写作、开发类工作的天然优势。" });
  if (t.A5 <= 34 && t.O >= 55) hits.push({ title: "不怕得罪人的判断力", _strength: t.O + (50 - t.A5), desc: "低宜人 + 高开放。你敢提出 unpopular 的正确意见，适合审计、风控、投资、批评性内容这类需要独立立场的角色。" });
  if (t.E5 >= 70 && t.A5 >= 62) hits.push({ title: "天然的信任构建者", _strength: t.E5 + t.A5, desc: "高外向 + 高宜人。陌生人在你面前会很快放下防备，这在销售、社群、客户成功、咨询里直接等于业绩。" });
  if (t.O >= 75 && t.C5 >= 72) hits.push({ title: "能想到也能做到", _strength: t.O + t.C5, desc: "高开放 + 高尽责。多数人有想法没执行，或能执行没新意——你两边都占，从创意到落地不必假手于人。" });
  if (t.E5 >= 62 && t.N5 >= 62) hits.push({ title: "社交型稳定器", _strength: t.E5 + t.N5, desc: "外向 + 情绪稳双高。高压人际场合（管理、销售、公关、直播）里你是定海神针，越乱越能稳住场子。" });
  if (t.A5 >= 68 && t.N5 >= 58) hits.push({ title: "可信赖的协调者", _strength: t.A5 + t.N5, desc: "高宜人 + 情绪稳定。在冲突高发的环境里你是天然润滑剂，各方都愿意把话筒交给你。" });
  hits.sort(function (a, b) { return (b._strength || 0) - (a._strength || 0); });
  return hits.slice(0, 3);
}

/* 能量黑洞：低分兴趣型 + 大五硬缺口 */
function buildDrains(prof) {
  var drains = [];
  prof.order.slice(3).reverse().forEach(function (t) {
    if (drains.length < 2) drains.push({
      type: t, name: TYPE_SHORT[t], pct: Math.round(prof.pct["RI_" + t]),
      desc: DRAIN_DESC[t]
    });
  });
  var t = {}; prof.traits.forEach(function (x) { t[x.k] = x.pct; });
  if (t.C5 < 34) drains.push({ type: "C5", name: "长期流程执行", desc: "重复性、强规范、需要长期盯细节的工作会快速消耗你，即使你能做到也不会长久。" });
  else if (t.E5 < 30) drains.push({ type: "E5", name: "高频陌生社交", desc: "持续的陌生拜访、公开表达、社交应酬会让你能量见底，需要有恢复窗口的工作节奏。" });
  else if (t.N5 < 32) drains.push({ type: "N5", name: "高不确定性高压", desc: "结果高度不可控、被持续评价的环境会放大你的内耗，适合阶段性而非永久性的压力。" });
  else if (t.A5 < 30) drains.push({ type: "A5", name: "长期情绪劳动", desc: "需要持续照顾他人情绪、压抑自己立场的岗位会让你积累隐性疲惫。" });
  return drains.slice(0, 3);
}
var DRAIN_DESC = {
  R: "纯动手、纯现场、以体力或器械操作为主的工作会让你觉得没有智力挑战。",
  I: "不需要探究原因、只要求照做的执行型工作会让你迅速失去动力。",
  A: "高度模板化、不允许自我表达的工作会让你感到被压缩。",
  S: "完全独立作业、长期不与人产生真实联结的工作会让你觉得没有意义。",
  E: "没有目标、没有反馈、无法影响结果的岗位会让你觉得在原地空转。",
  C: "长期无序、规则随时变、细节无人负责的环境会让你非常难受。"
};

/* ==================================================================
   对外接口
   ================================================================== */
g.Score = {
  HEX: HEX, BIG5: BIG5, VALUES: VALUES,
  TYPE_NAME: TYPE_NAME, TYPE_SHORT: TYPE_SHORT, VALUE_NAME: VALUE_NAME, BIG5_NAME: BIG5_NAME,
  ARCHETYPE: ARCHETYPE,
  setNorms: function (n) { NORMS = n; },
  buildProfile: buildProfile,
  matchOccupations: matchOccupations,
  antiMatch: antiMatch,
  diversify: diversify,
  buildLabel: buildLabel,
  buildTalents: buildTalents,
  MEASURED: MEASURED, isMeasured: isMeasured,
  buildHidden: buildHidden,
  buildDrains: buildDrains,
  hexDist: hexDist, codeWeights: codeWeights,
  explain: function (prof, m, idx) {
    // 生成"为什么适合你"。要点：
    //  1) 引用职业自身的 Holland 码，并指出用户在该码哪几个字母上强 —— 而不是千篇一律的"你的X倾向与岗位重合"
    //  2) 句式按 idx 轮换，避免 Top10 里十张卡说同一句话
    //  3) 当职业码与用户主导型不同频时给出诚实措辞，维护可信度
    idx = idx || 0;
    var occ = m.occ, p = m.parts, out = [];
    var letters = occ.c.split("");
    var scored = letters.map(function (L) { return { L: L, v: prof.pct["RI_" + L] }; })
                        .sort(function (a, b) { return b.v - a.v; });
    var a1 = scored[0], a2 = scored[1];
    var n1 = TYPE_SHORT[a1.L], n2 = TYPE_SHORT[a2.L];
    var T = [
      "这个岗位的兴趣码是 {code}：你在「{n1}」上 {v1} 分，是它最需要的；「{n2}」{v2} 分则撑起它的另一半日常。",
      "对照兴趣码 {code}，你的{n1}（{v1}）与{n2}（{v2}）恰好覆盖了它最主要的两类任务。",
      "它的日常高度依赖 {code} 型工作方式，而你的{n1}（{v1}）和{n2}（{v2}）正落在这个区间。",
      "兴趣码 {code} 对应的任务里，{n1}（{v1}）是你做得最不费力的部分，{n2}（{v2}）次之。"
    ];
    var tpl = T[idx % T.length];
    if (a1.v < 46) {
      out.push("坦率说，这个岗位的兴趣码 " + occ.c + " 与你的主导倾向并不完全同频（你最高的" + n1 + "为 " + Math.round(a1.v) +
               " 分）。它上榜更多是因为工作风格与价值观契合，入行前请重点验证日常任务你是否真的喜欢。");
    } else {
      out.push(tpl.replace("{code}", occ.c).replace("{n1}", n1).replace("{v1}", Math.round(a1.v))
                  .replace("{n2}", n2).replace("{v2}", Math.round(a2.v)));
    }
    if (p.demandFit >= 60) {
      var req = [];
      for (var j = 0; j < BIG5.length; j++) if (occ.d[j] === 2) req.push(BIG5_NAME[BIG5[j]]);
      if (req.length) out.push("它最吃重的" + req.join("、") + "，恰好在你的高分区。");
    } else if (p.demandFit < 42) {
      out.push("注意：它对某些工作风格要求偏高，你需要有意识地补位，或选它更细分、要求更窄的方向。");
    }
    if (p.valueFit >= 50 && (occ.v || []).length) {
      var vs = occ.v.filter(isMeasured);
      if (vs.length) out.push("它还能满足你最看重的「" + vs.map(function (v) { return VALUE_NAME[v] || v; }).join("、") + "」。");
    }
    return out;
  }
};

})(typeof window !== "undefined" ? window : global);
