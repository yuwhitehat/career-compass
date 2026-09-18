#!/usr/bin/env python3
"""
打包成单文件 dist/index.html —— 可直接丢到任何静态托管 / OSS / 或本地双击打开
用法: python3 build.py
"""
import io, os, re, sys, hashlib

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "dist")
os.makedirs(DIST, exist_ok=True)

html = io.open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()

# 按 index.html 中的引用顺序内联，保证依赖顺序
scripts = re.findall(r'<script src="([^"]+)"></script>', html)
if not scripts:
    sys.exit("未找到 <script src=...> 引用")

# 真实兑换码池不进仓库：private/codes_real.js 存在时覆盖 data/codes.js。
# 这样线上产物带真实码池，而 GitHub 上的 data/codes.js 始终是空模板。
LOCAL_POOL = os.path.join(ROOT, "private", "codes_real.js")
override = {}
if os.path.exists(LOCAL_POOL):
    override["data/codes.js"] = LOCAL_POOL
    print("  兑换码池: private/codes_real.js（本地私有，不入库）")
else:
    print("  兑换码池: data/codes.js（空模板 → 开放模式，不校验兑换码）")

def read_script(rel):
    src = override.get(rel, os.path.join(ROOT, rel))
    return io.open(src, encoding="utf-8").read()

inline = "\n".join(
    "<script>\n" + read_script(s) + "\n</script>"
    for s in scripts
)
# 用 lambda 避免 replacement 中的反斜杠被 re.sub 当作转义序列解析
out = re.sub(r'(?:<script src="[^"]+"></script>\s*)+', lambda _: inline + "\n", html, count=1)

# 注入构建信息
ver = hashlib.sha1(inline.encode()).hexdigest()[:8]
out = out.replace("<title>", "<meta name=\"build\" content=\"%s\"><title>" % ver)

dest = os.path.join(DIST, "index.html")
io.open(dest, "w", encoding="utf-8").write(out)
kb = os.path.getsize(dest) / 1024
print("✓ 已生成 %s" % dest)
print("  内联脚本: %s" % ", ".join(scripts))
print("  体积: %.1f KB   build: %s" % (kb, ver))
if kb > 400:
    print("  ⚠ 体积偏大，建议对职业库做 gzip（静态托管默认开启）")
