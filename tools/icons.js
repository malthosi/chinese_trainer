const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const p=await b.newPage();
for(const n of [180,192,512]){
  await p.setViewportSize({width:n,height:n});
  await p.setContent(`<html><body style="margin:0"><div style="width:${n}px;height:${n}px;background:#1E6B5C;display:flex;align-items:center;justify-content:center;font:500 ${Math.round(n*0.58)}px 'Noto Sans CJK SC','Noto Sans SC',sans-serif;color:#F2F5F3">学</div></body></html>`);
  await p.screenshot({path:require('path').join(__dirname,'..',`icon-${n}.png`)});
}
await b.close();})();
