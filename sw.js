/* Service worker — deixa o app abrir sem internet (a obra costuma ter sinal ruim).
   Regra do kit: SUBIR o número do CACHE a cada publicação, senão o navegador
   continua servindo o arquivo velho. */
const CACHE = 'compras-shell-v35';
const ARQUIVOS = [
  './acompanhamento.css', './acompanhamento.js', './detalhes-acompanhamento.js', './detalhes-acompanhamento.css', './rh-solicitante.js',
  './silk-design.css', './icons/silk-compacto.webp',
  './icons/logo-impresilk.png', './icons/logo-impresilk-branco.png', './', './index.html', './styles.css', './config.js', './store.js', './ui.js',
  './pdf.js', './qualificacao.js', './compras.js', './os-ordem.js', './vinculo-os.js', './acervo.js', './cotacao.js', './app.js', './inteligencia.js', './conferencia.js', './rede.js', './produtos.js', './transporte.js',
  './libs/jspdf.umd.min.js', './auth.js', './entrada-google.js',
  './manifest.webmanifest', './favicon.svg', './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png'
];

// O pacote de publicação contém a assinatura de cada arquivo. A primeira
// visita já baixou os scripts e estilos. Reutilizá-los apenas se o navegador
// confirmar que os bytes são exatamente os da versão a instalar.
const INTEGRIDADE = {};
const URLS = new Set(ARQUIVOS.map(caminho => new URL(caminho, self.location).href));
async function instalar() {
  const cache = await caches.open(CACHE);
  const verificar = Object.keys(INTEGRIDADE).length > 0 && 'integrity' in Request.prototype;
  const pedidos = ARQUIVOS.map(caminho => {
    if (!verificar) return new Request(caminho, {cache: 'reload', redirect: 'error'});
    const integrity = INTEGRIDADE[caminho];
    if (!integrity) throw Error('Arquivo sem integridade: ' + caminho);
    return new Request(caminho, {cache: 'force-cache', integrity, redirect: 'error'});
  });
  try {
    // Uma única operação para o pacote inteiro: falha de quota ou leitura
    // não pode deixar o HTML novo junto a scripts de uma versão anterior.
    await cache.addAll(pedidos);
  } catch (erro) {
    if (!verificar || erro.name === 'QuotaExceededError') throw erro;
    // Diagnosticar os acertos sem sair à rede. O segundo lote confere os
    // hashes de todos os arquivos e recarrega só os ausentes ou divergentes.
    const segunda = await Promise.all(pedidos.map(async pedido => {
      try {
        const r = await fetch(new Request(pedido, {mode: 'same-origin', cache: 'only-if-cached'}));
        if (r.ok && !r.redirected && r.status !== 206) return new Request(pedido);
      } catch { /* arquivo ausente ou desatualizado */ }
      return new Request(pedido, {cache: 'reload'});
    }));
    await cache.addAll(segunda);
  }
  await self.skipWaiting();
}
self.addEventListener('install', e => e.waitUntil(instalar()));

self.addEventListener('activate', e => {
  // O domínio é compartilhado com DRE, Brief e outros sistemas.
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('compras-shell-v') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Links de entrada podem incluir parâmetros. Nunca guardar esses links,
  // documentos, anexos ou respostas da API como arquivos do aplicativo.
  const entrada = req.mode === 'navigate' && ['./', './index.html'].some(p => {
    const base = new URL(p, self.location);
    return url.origin === base.origin && url.pathname === base.pathname;
  });
  if (!URLS.has(url.href) && !entrada) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE).catch(() => null);
    const copia = await cache?.match(entrada ? './index.html' : req);
    return copia || fetch(req);
  })());
});
