#!/usr/bin/env node
/**
 * 可复现回归基准 —— 评估计分引擎的稳定性
 * ------------------------------------------------------------------
 * 用法: node tools/bench.js
 *
 * 为什么要种子化随机：早期用 Math.random() 做模拟，每次的"码还原准确率"
 * 在 94%~100% 之间漂移，无法作为可验证的质量指标。这里用 mulberry32
 * 固定种子，任何人都能得到完全相同的输出。
 * ------------------------------------------------------------------
 */
global.window = global;
const path = require("path");
const ROOT = path.join(__dirname, "..");
require(path.join(ROOT, "data/questions.js"));
require(path.join(ROOT, "data/occupations.js"));
require(path.join(ROOT, "engine/score.js"));

const S = global.Score, ALL = global.ALL_ITEMS, OCC = global.OCC_RAW, HEX = S.HEX;

/* ---- 确定性伪随机（mulberry32） ---- */
function makeRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---- 模拟一个"理想型人格"：目标三码 + 指定大五，并加入作答噪声 ---- */
function persona(rng, t1, t2, t3, b5) {
  const a = {};
  const set = {}; set[t1] = 5; set[t2] = 4; set[t3] = 3.5;
  ALL.forEach((q) => {
    if (q.sec === 1) {
      const base = set[q.k] !== undefined ? set[q.k] : 2;
      a[q.id] = Math.max(1, Math.min(5, Math.round(base + (rng() * 1.2 - 0.6))));
    } else if (q.sec === 2) {
      const tgt = b5[q.k] !== undefined ? b5[q.k] : 50;
      let v = Math.round(tgt / 25 + 1 + (rng() * 0.8 - 0.4));
      v = Math.max(1, Math.min(5, v));
      a[q.id] = q.r ? 6 - v : v;
    } else {
      const ra = q.a.hit.RI, rb = q.b.hit.RI;
      const sa = (ra[t1] || 0) * 3 + (ra[t2] || 0) * 2 + (ra[t3] || 0);
      const sb = (rb[t1] || 0) * 3 + (rb[t2] || 0) * 2 + (rb[t3] || 0);
      a[q.id] = sa >= sb ? 1 : 2;
    }
  });
  return a;
}

const B5SETS = [
  { O:80,C5:80,E5:25,A5:45,N5:75 }, { O:50,C5:60,E5:85,A5:70,N5:60 },
  { O:70,C5:40,E5:70,A5:30,N5:55 }, { O:35,C5:85,E5:45,A5:80,N5:70 },
  { O:60,C5:55,E5:60,A5:55,N5:50 }, { O:90,C5:70,E5:40,A5:60,N5:85 },
];

const SEED = 20260917;          // ← 改这个数字可换一批人格，指标应保持稳定
const combos = [];
for (let i = 0; i < 6; i++)
  for (let j = 0; j < 6; j++) if (j !== i)
    for (let k = 0; k < 6; k++) if (k !== i && k !== j) combos.push([HEX[i], HEX[j], HEX[k]]);

const divCov = new Set(), fitCov = new Set();
let n = 0, codeHit = 0, fitTop1Sum = 0;

combos.forEach((c, ci) => {
  const rng = makeRng(SEED + ci);
  const p = S.buildProfile(persona(rng, c[0], c[1], c[2], B5SETS[ci % B5SETS.length]), ALL);
  const m = S.matchOccupations(p, OCC);
  S.diversify(m, 12).forEach((x) => divCov.add(x.occ.n));
  m.forEach((x) => { if (x.fit >= 72) fitCov.add(x.occ.n); });
  if (p.code === c.join("")) codeHit++;
  fitTop1Sum += m[0].fit;
  n++;
});

const unreachable = OCC.filter((o) => !divCov.has(o.n) && !fitCov.has(o.n));

console.log("═".repeat(58));
console.log("  职业天赋罗盘 · 计分引擎回归基准");
console.log("═".repeat(58));
console.log(`  模拟人格数              ${n}（6 型取 3 的全排列 × 6 组大五）`);
console.log(`  随机种子                ${SEED}（确定性，可复现）`);
console.log(`  码还原准确率            ${(codeHit / n * 100).toFixed(1)}%   （前 3 型顺序完全一致）`);
console.log(`  Top12 职业覆盖率        ${divCov.size}/${OCC.length}`);
console.log(`  fit≥72 覆盖率           ${fitCov.size}/${OCC.length}`);
console.log(`  平均最高匹配分          ${(fitTop1Sum / n).toFixed(1)}`);
console.log(`  完全不可达职业          ${unreachable.length ? unreachable.map(o => o.n).join(", ") : "无 ✓"}`);

/* ---- 扁平画像保护：全中性作答不应产生"鲜明"结论 ---- */
const PICK = { v1:1,v2:2,v3:1,v4:2,v5:1,v6:2,v7:1,v8:2,v9:1 };
const flat = {};
ALL.forEach((q) => { flat[q.id] = q.sec === 3 ? PICK[q.id] : 3; });
const pf = S.buildProfile(flat, ALL), mf = S.matchOccupations(pf, OCC);
console.log("─".repeat(58));
console.log(`  扁平画像自检            极差=${pf.spread.toFixed(1)} 判定=${pf.diffLabel}` +
            ` clarity=${mf.clarity.toFixed(2)} 最高匹配分=${mf[0].fit}`);
console.log(`  期望                    极差小、flat=true、最高分被压缩（应远低于 99）`);
console.log("═".repeat(58));
