// sw.js — Service worker: deixa o app abrir offline (casca/shell em cache).
// Os DADOS sincronizam pela fila do store.js; aqui só cuidamos dos estáticos.
//
// DISCIPLINA: bump no CACHE (v1 → v2 → …) A CADA deploy, senão os aparelhos
// ficam presos na versão antiga.
const CACHE = 'brief-shell-v66';
const SHELL = [
  './silk-design.css', './silk-compacto.webp',
  './', 'index.html', 'layout.html', 'manifest-layout.webmanifest', 'config.js', 'store.js?v=66', 'auth.js?v=56', 'app.js?v=66', 'snippets/entrada-google.js?v=65', 'layout-drafts.js?v=66', 'styles.css?v=66', 'pdf.js', 'prancha.js?v=64', 'favicon.svg',
  'silk-dashboard.webp', 'manifest.webmanifest', 'logo-impresilk.png', 'logo-impresilk-branco.png',
  'libs/jspdf.umd.min.js', 'libs/pdf-assets.js', 'libs/zip.js',
  'fonts/Poppins-500.woff2', 'fonts/Poppins-600.woff2', 'fonts/Poppins-700.woff2',
  'fonts/Spectral-400.woff2', 'fonts/Spectral-600.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

// O build preenche os hashes dos arquivos estáticos. Em desenvolvimento,
// sem hashes, a instalação continua buscando cada arquivo atualizado.
const INTEGRIDADE = {};
async function instalar() {
  const cache = await caches.open(CACHE);
  // O cache HTTP pode poupar a segunda transferência. A integridade é
  // conferida pelo navegador até para respostas locais e para o HTML.
  const verificar = Object.keys(INTEGRIDADE).length && 'integrity' in Request.prototype;
  const pedidos = await Promise.all(SHELL.map(async url => {
    if (!verificar) return new Request(url, {cache:'reload'});
    const integrity = INTEGRIDADE[url];
    if (!integrity) throw Error('Recurso sem integridade: ' + url);
    // Conferir sem rede antes de começar o lote. Um recurso antigo não
    // interrompe transferências já iniciadas dos demais arquivos.
    try {
      const local = await fetch(new Request(url, {integrity, mode:'same-origin', cache:'only-if-cached'}));
      if (local.ok && !local.redirected && local.status !== 206) {
        return new Request(url, {integrity, cache:'force-cache'});
      }
    } catch { /* Ausente ou divergente. Buscar da origem. */ }
    return new Request(url, {integrity, cache:'reload'});
  }));
  // addAll revalida os bytes e grava tudo ou nada. Mesmo sem espaço em
  // disco a versão ativa continua com os arquivos de um único pacote.
  await cache.addAll(pedidos);
  await self.skipWaiting();
}
self.addEventListener('install', e=>e.waitUntil(instalar()));


self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('brief-shell-v') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  const base = new URL('./', self.location.href);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  const local = url.pathname.slice(base.pathname.length);
  // Guardar só os arquivos do aplicativo, nunca serviços, anexos ou dados.
  if (!SHELL.some(x => x.replace(/^\.\//,'').split('?')[0] === local)) return;
  e.respondWith((async () => {
    try {
      // Só o instalador troca a casca. Uma navegação online não pode
      // sobrescrever a cópia íntegra se a atualização estiver incompleta.
      return await fetch(req);
    } catch {
      const cache = await caches.open(CACHE);
      return (await cache.match(req)) || (await cache.match(req,{ignoreSearch:true})) || Response.error();
    }
  })());
});
