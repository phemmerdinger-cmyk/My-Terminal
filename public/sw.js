// Minimal service worker so the site can be installed as an app. It doesn't cache anything,
// so prices and news are always live.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',()=>{});

// Phone alerts sent by your own server (server.js, "Phone alerts")
self.addEventListener('push',e=>{ let m={}; try{ m=e.data.json(); }catch{}
  e.waitUntil(self.registration.showNotification(m.title||'Market Desk',{body:m.body||'',tag:m.tag||undefined,icon:'/icon-192-owner.png',badge:'/icon-192-owner.png',data:{url:m.url||'/'}})); });
self.addEventListener('notificationclick',e=>{ e.notification.close(); const to=new URL((e.notification.data||{}).url||'/',self.location.origin); if(to.origin!==self.location.origin) return;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(all=>{ const w=all.find(c=>new URL(c.url).pathname===to.pathname); return w?w.focus().then(c=>c&&c.navigate?c.navigate(to.href).catch(()=>{}):0):self.clients.openWindow(to.href); })); });
