#!/usr/bin/env node
/**
 * 兑换码生成工具
 * 用法：
 *   node tools/gen-codes.js 50              # 生成 50 个
 *   node tools/gen-codes.js 50 YC          # 指定前缀
 *   node tools/gen-codes.js 50 YC --force  # 覆盖已有码池（危险：旧码立即失效）
 *
 * 输出两个文件：
 *   codes-plaintext.csv  ← 【自己保存好，用于发货】明文码
 *   codes-hashed.txt     ← 粘进 config.js 的 codes.list（哈希，可公开）
 */
global.window = global;
const path = require("path");
const ROOT = path.join(__dirname, "..");   // 项目根
require(path.join(ROOT, "engine", "crypto.js"));
const H = global.HCrypto;
const fs = require("fs");

const n = parseInt(process.argv[2] || "50", 10);
const prefix = process.argv[3] || "YC";
const CH = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // 去掉易混 I/O/0/1

function gen() {
  let s = "";
  for (let i = 0; i < 6; i++) s += CH[Math.floor(Math.random() * CH.length)];
  return prefix + "-" + s;
}

const seen = new Set(), plain = [];
while (plain.length < n) {
  const c = gen();
  if (seen.has(c)) continue;                       // 去重
  seen.add(c); plain.push(c);
}

const rows = [["兑换码(明文发货用)", "哈希(config.js用)", "8位短标识"]];
const hashes = [];
plain.forEach((c) => {
  const h = H.hashCode(c);
  hashes.push(h);
  rows.push([c, h, h.slice(0, 8)]);
});

/* 输出到 private/ —— 该目录已在 .gitignore 中排除，绝不入库。
   data/codes.js 永远保持"空模板"，build.py 打包时自动用 private/codes_real.js 覆盖。 */
const PRIV = path.join(ROOT, "private");
const POOL = path.join(PRIV, "codes_real.js");

// 防覆盖保护：已经发过货的码池是"资产"，跑一次测试就会把 100 个已售出的码冲掉。
// 必须显式加 --force 才允许覆盖已有码池。
if (fs.existsSync(POOL) && process.argv.indexOf("--force") < 0) {
  let have = 0;
  try {
    const m = fs.readFileSync(POOL, "utf8").match(/"[0-9a-f]{64}"/g);
    have = m ? m.length : 0;
  } catch (e) {}
  console.error("✗ 已存在码池（" + have + " 个码）：" + POOL);
  console.error("  为避免误覆盖已发货的码，已中止。");
  console.error("  确实要重新生成 → node tools/gen-codes.js " + n + " " + prefix + " --force");
  process.exit(1);
}

fs.mkdirSync(PRIV, { recursive: true });
fs.writeFileSync(
  path.join(PRIV, "codes-plaintext.csv"),
  "\uFEFF" + rows.map(r => r.join(",")).join("\n"), "utf8"
);
fs.writeFileSync(
  POOL,
  '/**\n' +
  ' * 真实兑换码池（哈希）—— 由 tools/gen-codes.js 生成于 ' + new Date().toISOString().slice(0, 19).replace("T", " ") + '\n' +
  ' * 共 ' + n + ' 个码。list 存哈希，看不到明文。\n' +
  ' * ⚠ 本文件位于 private/，已在 .gitignore 中排除，请勿移动到仓库内其他位置。\n' +
  ' * 明文码见 private/codes-plaintext.csv（发货用，同样不要外传）。\n' +
  ' */\n' +
  'window.CODE_POOL = {\n' +
  '  hash: true,\n' +
  '  list: [\n' +
  hashes.map(h => '    "' + h + '",').join("\n") +
  '\n  ]\n};\n'
);

console.log("✓ 已生成 " + n + " 个兑换码");
console.log("");
console.log("  private/codes-plaintext.csv  ← 明文码，发货用，勿外传");
console.log("  private/codes_real.js        ← 哈希池，build.py 会自动内联");
console.log("");
console.log("  提示：建议把明文码另存一份到桌面/密码管理器做异地备份。");
console.log("");
console.log("前 3 个示例：");
plain.slice(0, 3).forEach((c, i) => console.log("  " + c + "   →  " + hashes[i].slice(0, 16) + "..."));
