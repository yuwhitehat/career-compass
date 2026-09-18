#!/usr/bin/env python3
"""生成 dev-preview.html：内联样式+脚本，支持 #SER #RIC #AIC #CIE #IAS #ESA #FLAT 七种人格预览"""
import io, re, os
ROOT=os.path.dirname(os.path.abspath(__file__))
css=re.search(r'<style>([\s\S]*?)</style>', io.open(ROOT+'/index.html',encoding='utf-8').read()).group(1)
js="".join('<script>\n%s\n</script>\n'%io.open(ROOT+'/'+s,encoding='utf-8').read()
           for s in ['config.js','data/questions.js','data/occupations.js','engine/score.js','engine/crypto.js','engine/codes.js','engine/ui.js'])
runner='''<script>
const PRESETS={
  SER:{p1:{S:92,E:88,R:55,I:25,A:22,C:30},p2:{O:55,C5:65,E5:88,A5:70,N5:72}},
  RIC:{p1:{R:90,I:75,C:72,S:22,A:30,E:25},p2:{O:45,C5:82,E5:25,A5:40,N5:78}},
  AIC:{p1:{A:90,I:78,C:55,R:35,S:40,E:22},p2:{O:88,C5:52,E5:30,A5:58,N5:60}},
  CIE:{p1:{C:90,I:75,E:60,R:40,S:35,A:22},p2:{O:35,C5:90,E5:45,A5:72,N5:75}},
  IAS:{p1:{I:88,A:80,S:75,R:22,C:35,E:20},p2:{O:85,C5:48,E5:38,A5:78,N5:65}},
  ESA:{p1:{E:90,S:85,A:62,I:35,C:30,R:25},p2:{O:70,C5:58,E5:85,A5:75,N5:70}},
  FLAT:{p1:{R:50,I:50,A:50,S:50,E:50,E:50,C:50},p2:{O:50,C5:50,E5:50,A5:50,N5:50}}
};
function build(cfg){const a={};ALL_ITEMS.forEach(q=>{
  if(q.sec===1){const t=(cfg.p1[q.k]||50)/100*4+1;a[q.id]=Math.max(1,Math.min(5,Math.round(t)));}
  else if(q.sec===2){const t=(cfg.p2[q.k]||50)/100*4+1;let v=Math.max(1,Math.min(5,Math.round(t)));a[q.id]=q.r?6-v:v;}
  else{const sc=o=>{const ri=o.hit.RI;let s=0;for(const k in ri)s+=ri[k]*(cfg.p1[k]||0);return s;};a[q.id]=sc(q.a)>=sc(q.b)?1:2;}
});return a;}
const which=(location.hash||'').replace('#','').toUpperCase()||'SER';
const ans=build(PRESETS[which]||PRESETS.SER);
const prof=Score.buildProfile(ans,ALL_ITEMS), matched=Score.matchOccupations(prof,OCC_RAW);
App._renderResult({prof,matched,top:Score.diversify(matched,10),label:Score.buildLabel(prof),
  talents:Score.buildTalents(prof),hidden:Score.buildHidden(prof),drains:Score.buildDrains(prof),
  avoid:Score.antiMatch(prof,OCC_RAW,matched,10).slice(0,3)});
document.title='preview-'+which;
setTimeout(()=>{document.querySelectorAll('.btr i').forEach(e=>e.style.width=e.getAttribute('data-w')+'%');},50);
</script>'''
out=('<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">'
     '<meta name="viewport" content="width=device-width,initial-scale=1"><title>preview</title>'
     '<style>%s</style></head><body><div class="wrap"><div class="screen on" id="result"></div></div>%s%s</body></html>')%(css,js,runner)
io.open(ROOT+'/dev-preview.html','w',encoding='utf-8').write(out)
print('✓ dev-preview.html %.1f KB'%(len(out)/1024))
