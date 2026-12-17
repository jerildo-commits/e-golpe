// Service worker do app. Ao mudar html/css/js, suba a VERSAO para os celulares baixarem o novo.
// Ao mudar aqui, mude também VERSAO_APP no app.js (mesmo número).
const VERSAO = 'v29';
const CACHE_APP = 'golpe-app-' + VERSAO;
const CACHE_EXTRA = 'golpe-extra'; // Tesseract e dados de idioma (não precisa limpar a cada versão)

const ARQUIVOS_APP = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'golpes.json',
  'manifest.webmanifest',
  'icone-192.png',
  'icone-512.png',
  'icone-maskable-512.png',
  'fontes/atkinson-hyperlegible-next-latin.woff2'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_APP).then(c => c.addAll(ARQUIVOS_APP)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(nomes => Promise.all(nomes
        .filter(n => n.startsWith('golpe-app-') && n !== CACHE_APP)
        .map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// Botão Compartilhar do celular (texto, link ou foto) chega aqui como POST.
// O site do GitHub não aceita POST: o próprio service worker guarda o que veio e abre o app.
const CACHE_COMPARTILHADO = 'golpe-compartilhado';

async function receberCompartilhado(req) {
  const destino = new URL('./?compartilhado=1', self.registration.scope).href;
  try {
    const dados = await req.formData();
    const cache = await caches.open(CACHE_COMPARTILHADO);
    await cache.delete('texto'); await cache.delete('imagem');
    const texto = { title: dados.get('title') || '', text: dados.get('text') || '', url: dados.get('url') || '' };
    await cache.put('texto', new Response(JSON.stringify(texto), { headers: { 'Content-Type': 'application/json' } }));
    const img = dados.getAll('imagem').find(f => f && typeof f !== 'string' && f.size);
    if (img) await cache.put('imagem', new Response(img, { headers: { 'Content-Type': img.type || 'image/png' } }));
  } catch (err) {
    console.warn('compartilhar:', err);
  }
  return Response.redirect(destino, 303);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartilhar')) {
    e.respondWith(receberCompartilhado(req));
    return;
  }
  if (req.method !== 'GET') return;

  // Lista de golpes: rede primeiro, cache como reserva
  if (url.origin === location.origin && url.pathname.endsWith('/golpes.json')) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(resp => {
          if (resp.ok) { const copia = resp.clone(); caches.open(CACHE_APP).then(c => c.put('golpes.json', copia)); }
          return resp;
        })
        // Sem internet: usa a cópia guardada e avisa o app (cabeçalho X-Golpe-Offline).
        .catch(() => caches.match('golpes.json').then(r => r && r.text().then(t => new Response(t, {
          status: 200, headers: { 'Content-Type': 'application/json', 'X-Golpe-Offline': '1' }
        }))))
    );
    return;
  }

  // Áudios do resultado: o navegador busca direto (o iPhone pede pedaços do arquivo e o cache não responde bem a isso).
  // Sem internet, o app usa a voz do celular no lugar. Os vídeos da pasta videos/ também vão direto (são grandes).
  if (url.origin === location.origin && (url.pathname.includes('/audios/') || url.pathname.includes('/videos/'))) return;

  // Arquivos do próprio app: cache primeiro
  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req).catch(() => caches.match('index.html')))
    );
    return;
  }

  // Tesseract (CDN) e dados de idioma: guarda depois do primeiro uso
  e.respondWith(
    caches.open(CACHE_EXTRA).then(c => c.match(req).then(r => r || fetch(req).then(resp => {
      if (resp.ok || resp.type === 'opaque') c.put(req, resp.clone());
      return resp;
    })))
  );
});
