#!/usr/bin/env python3
"""
生成作品集截图 → docs/shots/*.png
用法: python3 tools/shots.py        依赖: 本机 Google Chrome

原理：把源码内联成一个临时页面 _shots_harness.html；页面按 URL hash 切到指定界面，
再用无头 Chrome 截图。截图使用空兑换码池（开放模式），不含任何真实兑换码。
"""
import io, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "docs", "shots")
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
HARNESS = os.path.join(ROOT, "_shots_harness.html")

def build_harness():
    def rd(p): return io.open(os.path.join(ROOT, p), encoding="utf-8").read()
    css = re.search(r"<style>([\s\S]*?)</style>", rd("index.html")).group(1)
    body = re.search(r"<body>([\s\S]*?)</body>", rd("index.html")).group(1)
    body = re.sub(r'<script src="[^"]+"></script>', "", body)
    scripts = ["data/questions.js", "data/occupations.js", "engine/score.js",
               "data/actions.js", "engine/crypto.js", "engine/codes.js", "engine/ui.js"]

    cfg = """<script>
    window.__CONFIG = { codes: {hash:true,list:[]}, emailEndpoint: null,
      brand:{name:"职业天赋罗盘",contact:"",site:"career.youngyeah.online"} };
    </script>"""
    js = "\n".join("<script>\n%s\n</script>" % rd(s) for s in scripts)

    driver = """<script>
    (function(){
      var spec = (location.hash||"#cover").slice(1), parts = spec.split(":"),
          what = parts[0]||"cover", arg = parts[1]||"SER";

      var PRESETS = {
        SER:{p1:{S:92,E:88,R:55,I:25,A:22,C:30},p2:{O:55,C5:65,E5:88,A5:70,N5:72}},
        RIC:{p1:{R:90,I:75,C:72,S:22,A:30,E:25},p2:{O:45,C5:82,E5:25,A5:40,N5:78}},
        AIC:{p1:{A:90,I:78,C:55,R:35,S:40,E:22},p2:{O:88,C5:52,E5:30,A5:58,N5:60}},
        ESA:{p1:{E:90,S:85,A:62,I:35,C:30,R:25},p2:{O:70,C5:58,E5:85,A5:75,N5:70}},
        FLAT:{p1:{R:50,I:50,A:50,S:50,E:50,C:50},p2:{O:50,C5:50,E5:50,A5:50,N5:50}}
      };
      function answers(code){
        var cfg = PRESETS[code]||PRESETS.SER, a = {};
        ALL_ITEMS.forEach(function(q){
          if (q.sec===1){ var t=(cfg.p1[q.k]||50)/100*4+1; a[q.id]=Math.max(1,Math.min(5,Math.round(t))); }
          else if (q.sec===2){ var t=(cfg.p2[q.k]||50)/100*4+1, v=Math.max(1,Math.min(5,Math.round(t))); a[q.id]=q.r?6-v:v; }
          else { var sc=function(o){var ri=o.hit.RI,s=0;for(var k in ri)s+=ri[k]*(cfg.p1[k]||0);return s;};
                 a[q.id]= sc(q.a)>=sc(q.b)?1:2; }
        });
        return a;
      }
      // 通过真实 DOM 点击推进（不依赖内部私有函数）
      function clickOpt(v){
        var opts=document.getElementById("opts").children;
        var q=ALL_ITEMS[App.__idx_peek ? App.__idx_peek() : 0];
        return opts;
      }
      function setIdx(i){ /* 直接改内部状态需要 hook，这里用点击流 */ }

      if (what==="cover") return;

      if (what==="gate"){ App._showGate(""); return; }

      // 答完第一部分（30 题），停在第 12 题附近展示分段进度与计时
      if (what==="quiz"){
        App._begin();
        var a=answers("SER"), n=0;
        for (var i=0;i<ALL_ITEMS.length && n<12;i++){
          if (ALL_ITEMS[i].sec!==1) continue;
          App._pick(ALL_ITEMS[i].id, a[ALL_ITEMS[i].id]);
          App._next(); n++;
        }
        App._render();
        return;
      }

      // 答完第一部分后点"下一题" → 触发第 1→2 部分过渡页
      if (what==="trans"){
        App._begin();
        var a2=answers("SER");
        for (var i=0;i<ALL_ITEMS.length;i++){
          if (ALL_ITEMS[i].sec!==1) break;
          App._pick(ALL_ITEMS[i].id, a2[ALL_ITEMS[i].id]);
          App._next();
        }
        // 此时 idx 已在第二部分第 1 题、遮罩已弹出
        return;
      }

      if (what==="result" || what==="print"){
        var ans=answers(arg);
        var prof=Score.buildProfile(ans,ALL_ITEMS);
        var matched=Score.matchOccupations(prof,OCC_RAW);
        App._renderResult({ prof:prof, matched:matched, top:Score.diversify(matched,10),
          label:Score.buildLabel(prof), talents:Score.buildTalents(prof),
          hidden:Score.buildHidden(prof), drains:Score.buildDrains(prof),
          avoid:Score.antiMatch(prof,OCC_RAW,matched,10).slice(0,3) });
        if (what==="print"){ document.body.classList.add("shot-print"); }
        return;
      }
    })();
    </script>"""
    return ('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>shots</title><style>%s</style></head><body>%s%s%s%s</body></html>'
            % (css, body, cfg, js, driver))

def shot(name, spec, w, h):
    out = os.path.join(OUT, name)
    URL = "file://%s#%s" % (HARNESS, spec)
    cmd = [CHROME, "--headless", "--disable-gpu", "--hide-scrollbars",
           "--force-device-scale-factor=2", "--window-size=%d,%d" % (w, h),
           "--virtual-time-budget=6000", "--screenshot=" + out, URL]
    subprocess.run(cmd, capture_output=True, text=True)
    ok = os.path.exists(out)
    print(("  ✓ " if ok else "  ✗ ") + name + ("  %.0f KB" % (os.path.getsize(out)/1024) if ok else ""))
    return ok

if __name__ == "__main__":
    if not os.path.exists(CHROME): sys.exit("未找到 Chrome: " + CHROME)
    os.makedirs(OUT, exist_ok=True)
    io.open(HARNESS, "w", encoding="utf-8").write(build_harness())
    print(" harness 已生成，开始截图…")
    shot("01-cover.png",       "cover",        520, 900)
    shot("02-gate.png",        "gate",         520, 780)
    shot("03-quiz.png",        "quiz",         520, 860)
    shot("04-transition.png",  "trans",        520, 720)
    shot("05-result-top.png",  "result:RIC",   520, 1500)
    shot("05-result-full.png", "result:RIC",   520, 9000)
    print("✓ 完成 → docs/shots/")
