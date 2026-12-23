const VERSION='v5-2026-12-24';
const CORE=["index.html", "styles.css", "app.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "data/questions.json", "data/gallery.json", "data/wordbook.json", "data/policy_mcq.json", "assets/img/pol-002-000.jpg", "assets/img/pol-009-001.jpg", "assets/img/pol-010-002.jpg", "assets/img/pol-010-003.jpg", "assets/img/pol-010-004.jpg", "assets/img/pol-010-005.jpg", "assets/img/pol-011-006.jpg", "assets/img/pol-011-007.jpg", "assets/img/pol-011-008.jpg", "assets/img/pol-012-009.jpg", "assets/img/pol-012-010.jpg", "assets/img/pol-012-011.jpg", "assets/img/pol-012-012.jpg", "assets/img/pol-012-013.jpg", "assets/img/pol-013-014.jpg", "assets/img/pol-013-015.jpg", "assets/img/pol-013-016.jpg", "assets/img/pol-014-017.jpg", "assets/img/pol-014-018.jpg", "assets/img/pol-014-019.jpg", "assets/img/pol-014-020.jpg", "assets/img/pol-015-021.jpg", "assets/img/pol-015-022.jpg", "assets/img/pol-015-023.jpg", "assets/img/pol-015-024.jpg", "assets/img/pol-016-025.jpg", "assets/img/pol-016-026.jpg", "assets/img/pol-017-027.jpg", "assets/img/pol-018-028.jpg", "assets/img/pol-019-029.jpg", "assets/img/pol-019-030.jpg", "assets/img/pol-019-031.jpg", "assets/img/pol-020-032.jpg"];
self.addEventListener('install',e=>{e.waitUntil(caches.open(VERSION).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()));});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==VERSION).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET'||!req.url.startsWith(self.location.origin)) return;
  if(req.mode==='navigate'){e.respondWith(caches.match('index.html').then(r=>r||fetch(req)));return;}
  e.respondWith(caches.match(req).then(hit=>hit||fetch(req).then(res=>{const c=res.clone();caches.open(VERSION).then(x=>x.put(req,c)).catch(()=>{});return res;}).catch(()=>caches.match('index.html'))));
});
