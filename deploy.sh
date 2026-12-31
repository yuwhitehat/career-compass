#!/bin/bash
# ==================================================================
# 打包 EdgeOne Pages 部署包
#   deploy/             ← 直接拖这个文件夹到 EdgeOne（或压成 zip）
#   deploy/dist.zip     ← 也可以直接上传这个 zip
# 结构要求（EdgeOne 规范）：
#   index.html          必须在根目录（否则首页 404）
#   edge-functions/api/ 函数目录
#   edgeone.json        项目配置
# ==================================================================
set -e
cd "$(dirname "$0")"

echo "▸ 重新构建前端产物..."
python3 build.py   # 会自动优先使用 private/codes_real.js（真实码池，不入库）

echo "▸ 同步哈希实现到 verify-code.js（保证与 engine/crypto.js 一致）..."
python3 tools/sync-verify-crypto.py

echo "▸ 清理旧的 deploy 目录..."
rm -rf deploy
mkdir -p deploy/edge-functions/api

echo "▸ 复制静态文件..."
cp dist/index.html deploy/index.html

echo "▸ 复制 Edge Functions..."
cp edge-functions/api/send-report.js deploy/edge-functions/api/
cp edge-functions/api/verify-code.js deploy/edge-functions/api/

echo "▸ 写入 edgeone.json..."
cat > deploy/edgeone.json << 'JSON'
{
  "headers": [
    {
      "source": "/api/*",
      "headers": [
        { "key": "Cache-Control", "value": "no-store" }
      ]
    },
    {
      "source": "/*",
      "headers": [
        { "key": "Cache-Control", "value": "no-cache, must-revalidate" },
        { "key": "X-Content-Type-Options", "value": "nosniff" },
        { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" }
      ]
    }
  ]
}
JSON

echo "▸ 打包 zip..."
(cd deploy && zip -qr ../dist.zip . -x ".*" && mv ../dist.zip .)

echo ""
echo "✓ 完成。目录结构："
find deploy -type f | sed 's|^|    |'
echo ""
echo "  下一步：把 deploy/ 文件夹（或 deploy/dist.zip）上传到 EdgeOne Pages"
