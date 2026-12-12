import os, json, hashlib, shutil
HERE=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.dirname(HERE); os.chdir(HERE)
src=open('app.html').read()
data=open('data.json').read().replace('<','\\u003c')
i_body=src.index('<div class="app" id="app">')
i_js=src.index('<script>\n"use strict";')
head=src[:i_body]; body=src[i_body:i_js]
js=src[i_js+len('<script>\n'):src.rindex('</script>')]
js+='''
/* offline support for the installed app */
if(STANDALONE && 'serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){
  window.addEventListener('load',()=>{ navigator.serviceWorker.register('sw.js').catch(()=>{}); });
}
'''
head=head.replace('<meta name="claude:viewport-fit-sides" content="cover">\n','')
head=head.replace('<meta name="theme-color" content="#F2F5F3">','<meta name="theme-color" content="#F2F5F3" media="(prefers-color-scheme: light)">\n<meta name="theme-color" content="#0E1513" media="(prefers-color-scheme: dark)">')
csp="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; manifest-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'"
extra_css='<style>html{color-scheme:light}body{margin:0;padding-top:env(safe-area-inset-top,0px)}[hidden]{display:none!important}</style>'
doc=f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="{csp}">
<meta name="referrer" content="no-referrer">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-192.png">
{extra_css}
{head}</head>
<body>
{body}<script type="application/json" id="hskdata">{data}</script>
<script src="app.js"></script>
</body>
</html>
'''
os.makedirs(OUT,exist_ok=True)
open(f'{OUT}/index.html','w').write(doc)
open(f'{OUT}/app.js','w').write(js)
pass  # icons are written to the repo root by icons.js
json.dump({"name":"HSK Trainer","short_name":"HSK Trainer","start_url":"./","scope":"./","display":"standalone",
  "background_color":"#F2F5F3","theme_color":"#1E6B5C","lang":"en",
  "icons":[{"src":"icon-192.png","sizes":"192x192","type":"image/png"},{"src":"icon-512.png","sizes":"512x512","type":"image/png","purpose":"any maskable"}]},
  open(f'{OUT}/manifest.webmanifest','w'),indent=1)
files=['./','index.html','app.js','manifest.webmanifest','icon-180.png','icon-192.png','icon-512.png']
ver=hashlib.sha256((doc+js).encode()).hexdigest()[:10]
open(f'{OUT}/sw.js','w').write(f'''// Offline cache for HSK Trainer. Only files from this site are cached; nothing else is fetched.
const CACHE='hsk-trainer-{ver}';
const FILES={json.dumps(files)};
self.addEventListener('install',e=>{{ e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting())); }});
self.addEventListener('activate',e=>{{ e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())); }});
self.addEventListener('fetch',e=>{{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin) return;
  e.respondWith(caches.match(e.request,{{ignoreSearch:true}}).then(hit=>hit||fetch(e.request).then(r=>{{ if(r.ok){{ const cp=r.clone(); caches.open(CACHE).then(c=>c.put(e.request,cp)); }} return r; }})));
}});
''')
print('built',OUT,ver)
