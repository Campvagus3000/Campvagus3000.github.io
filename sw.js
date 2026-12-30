/* sw.js — Мирмекариум. Сохранить как C:\Myrmekarium\site\sw.js, кодировка UTF-8 (без BOM) */
const V = 'myrm-7';
const STATE = 'myrm-state-v1';
const STATE_KEY = '/__state__';
const PEND_KEY = '/__pending__';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];
const DAY = 864e5;

const FEED = {
  Messor: 'семенная смесь + гаммарус',
  Pogonomyrmex: 'семена + насекомое',
  Camponotus: 'сверчок + капля сиропа',
  Lasius: 'сироп + насекомое',
  Formica: 'сироп + насекомое',
  Tetramorium: 'пинхед + сироп',
  Acromyrmex: 'свежий лист для грибницы'
};

function plural(n, a, b, c) {
  const m = n % 100;
  if (m >= 11 && m <= 14) return c;
  const k = n % 10;
  return k === 1 ? a : (k >= 2 && k <= 4 ? b : c);
}
function sod(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function dueDays(c, now) {
  if (!c.lastFed) return 0;
  return Math.round((sod(c.lastFed + c.feedEvery * DAY) - sod(now)) / DAY);
}

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(V);
    await Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== V && k !== STATE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.pathname.endsWith('/sw.js')) return;
  if (url.pathname === STATE_KEY || url.pathname === PEND_KEY) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      const c = await caches.open(V);
      try {
        const fresh = await fetch(req, { cache: 'no-store' });
        if (fresh && fresh.ok) c.put('./index.html', fresh.clone());
        return fresh;
      } catch (_) {
        return (await c.match('./index.html')) || (await c.match('./')) || Response.error();
      }
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(V);
    const hit = await c.match(req);
    const net = fetch(req).then(r => {
      if (r && (r.ok || r.type === 'opaque')) c.put(req, r.clone());
      return r;
    }).catch(() => null);
    return hit || (await net) || Response.error();
  })());
});

async function readState() {
  try {
    const c = await caches.open(STATE);
    const r = await c.match(STATE_KEY);
    return r ? await r.json() : null;
  } catch (_) { return null; }
}
async function writeState(s) {
  try {
    const c = await caches.open(STATE);
    await c.put(STATE_KEY, new Response(JSON.stringify(s), { headers: { 'Content-Type': 'application/json' } }));
  } catch (_) {}
}
async function writePending(list) {
  try {
    const c = await caches.open(STATE);
    await c.put(PEND_KEY, new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } }));
  } catch (_) {}
}

function inQuietHours(p, now) {
  const h = new Date(now).getHours();
  const from = typeof p.nFrom === 'number' ? p.nFrom : 9;
  const to = typeof p.nTo === 'number' ? p.nTo : 21;
  if (from === to) return false;
  return from <= to ? (h < from || h >= to) : (h < from && h >= to);
}

async function checkDue(force) {
  const s = await readState();
  if (!s || !s.prefs || !s.prefs.notif) return;
  const now = Date.now();
  if (!force) {
    if (inQuietHours(s.prefs, now)) return;
    const gap = (s.prefs.nGap || 12) * 36e5;
    if (now - (s.prefs.lastDigest || 0) < gap) return;
  }
  const due = (s.colonies || []).filter(c => dueDays(c, now) <= 0);
  if (!due.length) return;

  const names = due.slice(0, 3).map(c => c.name).join(', ');
  const rest = due.length > 3 ? ' и ещё ' + (due.length - 3) : '';
  const over = due.filter(c => dueDays(c, now) < 0).length;

  const title = due.length === 1
    ? 'Пора покормить: ' + due[0].name
    : 'Пора покормить · ' + due.length + ' ' + plural(due.length, 'колония', 'колонии', 'колоний');
  const body = due.length === 1
    ? (FEED[due[0].genus] || 'кормление') + ' · ' + due[0].species
    : names + rest + (over ? ' · просрочено: ' + over : '');

  await self.registration.showNotification(title, {
    tag: 'feed-digest',
    renotify: true,
    body,
    icon: './icon-192.png',
    badge: './icon-192.png',
    data: { ids: due.map(c => c.id), url: './?due=1' },
    actions: [
      { action: 'fed', title: 'Покормил всех' },
      { action: 'open', title: 'Открыть журнал' }
    ]
  });

  s.prefs.lastDigest = now;
  await writeState(s);
}

async function markAllFed(ids) {
  const s = await readState();
  if (!s) return;
  const now = Date.now();
  const set = new Set(ids || []);
  const touched = [];
  (s.colonies || []).forEach(c => {
    if (set.has(c.id)) { c.lastFed = now; touched.push({ id: c.id, ts: now }); }
  });
  s.prefs.lastDigest = now;
  await writeState(s);
  if (touched.length) await writePending(touched);
}

async function openApp(url) {
  const list = await clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of list) {
    if ('focus' in c) { c.postMessage({ type: 'APPLY_PENDING' }); return c.focus(); }
  }
  return clients.openWindow(url || './');
}

async function clearFeed() {
  const list = await self.registration.getNotifications();
  list.forEach(n => { if (n.tag && n.tag.indexOf('feed-') === 0) n.close(); });
}

self.addEventListener('periodicsync', e => {
  if (e.tag === 'feed-check') e.waitUntil(checkDue(false));
});

self.addEventListener('sync', e => {
  if (e.tag === 'feed-check') e.waitUntil(checkDue(false));
});

self.addEventListener('push', e => {
  let data = null;
  try { data = e.data ? e.data.json() : null; } catch (_) {}
  if (data && data.title) {
    e.waitUntil(self.registration.showNotification(data.title, {
      body: data.body || '', tag: data.tag || 'feed-digest',
      icon: './icon-192.png', badge: './icon-192.png', data: { url: data.url || './' }
    }));
  } else {
    e.waitUntil(checkDue(false));
  }
});

self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type === 'SKIP_WAITING') { self.skipWaiting(); return; }
  if (d.type === 'CHECK_DUE') { e.waitUntil(checkDue(!!d.force)); return; }
  if (d.type === 'CLEAR_FEED') { e.waitUntil(clearFeed()); return; }
  if (d.type === 'TEST') {
    e.waitUntil(self.registration.showNotification('Мирмекариум · проверка связи', {
      tag: 'feed-test',
      body: 'Уведомления работают. Так будет выглядеть напоминание о кормлении.',
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { url: './' }
    }));
  }
});

self.addEventListener('notificationclick', e => {
  const n = e.notification;
  const data = n.data || {};
  n.close();
  if (e.action === 'fed') {
    e.waitUntil((async () => { await markAllFed(data.ids); await openApp(data.url); })());
    return;
  }
  e.waitUntil(openApp(data.url));
});