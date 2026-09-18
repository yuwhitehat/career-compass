/**
 * 兑换码池（模板版 —— 提交进仓库的是这个"空池"）
 * ------------------------------------------------------------------
 * 空 list → 「开放模式」：任何人可直接开始测试，不做码校验。
 * 这既是本地开发/预览的默认状态，也保证公开仓库不含任何真实码。
 *
 * 真实码池放在 private/codes_real.js（已在 .gitignore 中排除，不会上传）。
 * build.py / deploy.sh 在打包时会自动检测并优先使用 private/codes_real.js，
 * 因此线上产物仍带完整码池，而仓库里只看得到这个空模板。
 *
 * 生成新码： node tools/gen-codes.js 50 YC
 *   → 自动写 private/codes_real.js，明文在 private/codes-plaintext.csv
 * ------------------------------------------------------------------
 */
window.CODE_POOL = { hash: true, list: [] };
