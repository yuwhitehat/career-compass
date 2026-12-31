#!/usr/bin/env node
/**
 * 生成"单人离线版"单文件 —— 给打不开网站的用户兜底
 * ------------------------------------------------------------------
 * 用法:
 *   node tools/make-offline-copy.js YC-XXXXXX
 *   node tools/make-offline-copy.js YC-XXXXXX 输出名.html
 *
 * 做了什么:
 *   1. 读取 dist/index.html（已内联全部代码的单文件）
 *   2. 把内嵌的 100 个码的哈希池，替换成【只含这一个码】的哈希
 *      → 买家拿到的文件里没有完整码池，转发给别人也用不了别的码
 *   3. 输出到 offline/ 目录
 *
 * 买家拿到后: 双击(电脑) 或 用浏览器打开(手机) → 输入同一个兑换码 → 正常作答。
 * 离线可用: 答题 / 结果 / 截图 / 存PDF 都不联网。
 * 离线不可用: 「发送到邮箱」(需要连后端)，页面会提示改用打印。
 */
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");

const code = (process.argv[2] || "").trim().toUpperCase();
if (!/^[A-Z0-9]+-[A-Z0-9]{4,}$/.test(code)) {
  console.error("用法: node tools/make-offline-copy.js YC-XXXXXX [输出名.html]");
  process.exit(1);
}

// 1) 算出这个码的哈希
global.window = global;
require(path.join(ROOT, "engine", "crypto.js"));
const hash = global.HCrypto.hashCode(code);

// 2) 读单文件产物
const src = path.join(ROOT, "dist", "index.html");
if (!fs.existsSync(src)) {
  console.error("✗ 找不到 dist/index.html，请先运行: python3 build.py");
  process.exit(1);
}
let html = fs.readFileSync(src, "utf8");

// 3) 校验这个码确实在当前码池里（避免发一个无效的码）
if (html.indexOf('"' + hash + '"') < 0) {
  console.error("✗ 码 " + code + " 不在当前码池中，请核对（是否已作废/输错）");
  process.exit(1);
}

// 4) 把码池替换为只含这一个哈希
const before = (html.match(/"[0-9a-f]{64}"/g) || []).length;
html = html.replace(
  /(window\.CODE_POOL\s*=\s*\{\s*hash:\s*true,\s*list:\s*\[)[\s\S]*?(\]\s*\};)/,
  (m, a, b) => a + '\n    "' + hash + '"\n  ' + b
);
const after = (html.match(/"[0-9a-f]{64}"/g) || []).length;

// 5) 输出
const outDir = path.join(ROOT, "offline");
fs.mkdirSync(outDir, { recursive: true });
const outName = process.argv[3] || ("职业天赋罗盘-离线版-" + code + ".html");
const out = path.join(outDir, outName);
fs.writeFileSync(out, html, "utf8");

console.log("✓ 已生成:", path.relative(ROOT, out));
console.log("  码池: " + before + " 个哈希 → " + after + " 个（仅本买家的码）");
console.log("  大小: " + (fs.statSync(out).size / 1024).toFixed(1) + " KB");
console.log("");
console.log("  发给买家时附上兑换码: " + code);
