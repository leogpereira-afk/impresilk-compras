// Entrada com Google no Compras: o trecho copiado do Painel e a tela daqui.
// Sem rede, sem crachá de verdade. O DOM é o do jsdom, no mesmo contexto dos scripts.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { JSDOM } = createRequire(import.meta.url)('jsdom');
let ok = 0, falhas = 0;
async function test(nome, fn) {
  try { await fn(); ok++; console.log('✓ ' + nome); }
  catch (e) { falhas++; console.error('✗ ' + nome + ': ' + e.message); }
}
function jwt(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return 'eyJhbGciOiJIUzI1NiJ9.' + b64 + '.assinatura';
}
function resposta(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
const TOKEN = jwt({ sis: 'compras', sub: 'leo', nome: 'Léo', papel: 'comprador' });

function pagina(opts = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div></body></html>', {
    url: 'https://leogpereira-afk.github.io/impresilk-compras/',
    runScripts: 'outside-only',
  });
  const w = dom.window;
  const ctx = dom.getInternalVMContext();
  w.VERSAO = 'teste';
  w.TOKEN = 't';
  w.API = 'https://fixture.invalid/nucleo';
  w.API_ARQ = 'https://fixture.invalid/acervo';
  w.API_AUTH = 'https://fixture.invalid/auth';
  Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => false });
  w.scrollTo = () => {};
  w.navigator.locks = { request: (_n, _o, fn) => Promise.resolve().then(() => fn({ name: 'compras' })) };
  const posts = [];
  w.fetch = async (_url, op) => {
    const body = JSON.parse(op.body);
    posts.push(body);
    if (body.action === 'configGoogle') return resposta({ clientId: opts.clientId === undefined ? 'abc.apps.googleusercontent.com' : opts.clientId });
    if (body.action === 'entrarGoogle') return opts.entrarGoogle ? opts.entrarGoogle(body) : resposta({
      ok: true, usuario: 'leo', nome: 'Léo', trocarSenha: false,
      crachas: { compras: { token: TOKEN, papel: 'comprador' }, painel: { token: 'nao-usar' } },
    });
    return resposta({ erro: 'não era esta porta' }, 404);
  };
  w.google = { accounts: { id: {
    initialize(op) { w.__gis = op; if (op.auto_select && opts.credencial !== false) op.callback({ credential: 'credencial-de-teste' }); },
    prompt() {},
    cancel() { w.__cancelou = true; },
    disableAutoSelect() { w.__off = true; },
    renderButton(el, op) { el.dataset.rendered = '1'; w.__botao = op; },
  } } };
  vm.runInContext(readFileSync('store.js', 'utf8'), ctx);
  vm.runInContext(readFileSync('auth.js', 'utf8'), ctx);
  vm.runInContext(readFileSync('entrada-google.js', 'utf8'), ctx);
  vm.runInContext('var TELAS = {};', ctx);
  vm.runInContext(readFileSync('app.js', 'utf8').replace(/^iniciarCompras\(\)\.catch\(.*\);$/m, ''), ctx);
  vm.runInContext(`
    function toast(){}
    function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
    confirmar = async () => true;
    render = function(){ window.__renders = (window.__renders||0)+1; const app = document.getElementById('app'); if (app) app.innerHTML = '<div id="pagina"></div>'; };
  `, ctx);
  return { w, run: (s) => vm.runInContext(s, ctx), posts };
}

await test('o trecho grava só o crachá do compras e apaga a trava do Sair', async () => {
  const { w, posts } = pagina();
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  const sem = await w.EntradaGoogle.entrarSistema('compras', 'compras_cracha');
  assert.equal(sem.motivo, 'sem-auto');
  assert.equal(posts.length, 0);
  w.localStorage.removeItem('impresilk_google_sem_auto');
  const r = await w.EntradaGoogle.entrarSistema('compras', 'compras_cracha');
  assert.equal(r.token, TOKEN);
  assert.equal(w.localStorage.getItem('compras_cracha'), TOKEN);
  assert.equal(w.localStorage.getItem('impresilk_google_sem_auto'), null);
  assert.equal(posts.some((p) => p.action === 'entrarGoogle' && p.idToken === 'credencial-de-teste'), true);
  assert.equal(w.__gis.auto_select, true);
  assert.equal(w.__gis.itp_support, true);
  assert.equal(w.__gis.use_fedcm_for_prompt, true);
  const deNovo = await w.EntradaGoogle.entrarSistema('compras', 'compras_cracha');
  assert.equal(deNovo.token, TOKEN);
  assert.equal(posts.filter((p) => p.action === 'entrarGoogle').length, 1);
});

await test('vínculo pendente não grava crachá', async () => {
  const { w } = pagina({ entrarGoogle: () => resposta({ erro: 'Seu vínculo com o Google está aguardando aprovação da direção — entre com sua senha.', motivo: 'pendente' }, 401) });
  const r = await w.EntradaGoogle.entrarSistema('compras', 'compras_cracha');
  assert.equal(r.motivo, 'pendente');
  assert.match(r.erro, /aprovação/);
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
});

await test('Sair desliga a entrada automática e o crachá some', async () => {
  const { w, run } = pagina();
  w.localStorage.setItem('compras_cracha', 'tok-velho');
  run("S.usuarioId='leo'");
  await run('sair()');
  assert.equal(w.localStorage.getItem('impresilk_google_sem_auto'), '1');
  assert.equal(w.__off, true);
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
  assert.equal(run('S.usuarioId'), '');
});

await test('ao abrir, Entrando… vira sessão com o nome do crachá', async () => {
  const { w, run } = pagina();
  let viu = false;
  const obs = new w.MutationObserver(() => { if (w.document.body.textContent.includes('Entrando…')) viu = true; });
  obs.observe(w.document.body, { childList: true, subtree: true, characterData: true });
  await w.iniciarCompras();
  obs.disconnect();
  assert.equal(viu, true);
  assert.equal(w.localStorage.getItem('compras_cracha'), TOKEN);
  assert.equal(run('S.quem'), 'Léo');
  assert.equal(run('S.perfil'), 'escritorio');
  assert.equal(run('S.usuarioId'), 'leo');
  assert.equal(w.document.getElementById('pagina') != null, true);
});

await test('depois do Sair a próxima abertura não entra sozinha', async () => {
  const { w, posts, run } = pagina();
  w.localStorage.setItem('compras_cracha', 'tok-velho');
  run("S.usuarioId='leo'");
  await run('sair()');
  posts.length = 0;
  await w.iniciarCompras();
  assert.equal(posts.some((p) => p.action === 'entrarGoogle'), false);
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
  assert.equal(w.localStorage.getItem('impresilk_google_sem_auto'), '1');
});

await test('sem o trecho do Google a senha continua na tela, aberta', async () => {
  const { w } = pagina();
  w.EntradaGoogle = undefined;
  w.telaEntrar();
  assert.equal(w.document.getElementById('abrirSenha'), null);
  assert.equal(w.document.getElementById('blocoGoogle'), null);
  assert.equal(w.document.getElementById('loginSenha').hidden, false);
  assert.equal(w.document.getElementById('btnEntrar').textContent, 'Entrar');
});

await test('rota pública não tenta o Google', async () => {
  const { w, posts } = pagina();
  w.location.hash = '#/solicitar';
  await w.iniciarCompras();
  assert.equal(posts.length, 0);
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
});

await test('a senha fica recolhida atrás do botão com aria-expanded', async () => {
  const { w } = pagina();
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  w.localStorage.setItem('compras_usuario', 'leo');
  w.telaEntrar();
  const abrir = w.document.getElementById('abrirSenha');
  const box = w.document.getElementById('loginSenha');
  assert.equal(abrir.textContent, 'Não tem Google? Entrar com usuário e senha');
  assert.equal(abrir.getAttribute('aria-expanded'), 'false');
  assert.equal(abrir.getAttribute('aria-controls'), 'loginSenha');
  assert.equal(abrir.tagName, 'BUTTON');
  assert.equal(box.hidden, true);
  assert.equal(w.document.getElementById('usuario').value, 'leo');
  abrir.click();
  assert.equal(abrir.getAttribute('aria-expanded'), 'true');
  assert.equal(box.hidden, false);
  abrir.click();
  assert.equal(abrir.getAttribute('aria-expanded'), 'false');
  assert.equal(box.hidden, true);
});

await test('sem client id a senha abre com aviso', async () => {
  const { w } = pagina({ clientId: '' });
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  w.telaEntrar();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.document.getElementById('loginSenha').hidden, false);
  assert.equal(w.document.getElementById('abrirSenha').hidden, true);
  assert.match(w.document.getElementById('erroEntrar').textContent, /Entre com usuário e senha/);
});

await test('botão do Google que não carrega abre a senha', async () => {
  const { w } = pagina();
  w.google.accounts.id.initialize = () => { throw new Error('bloqueado'); };
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  w.telaEntrar();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.document.getElementById('loginSenha').hidden, false);
  assert.match(w.document.getElementById('erroEntrar').textContent, /Não consegui carregar o botão do Google/);
  assert.equal(w.document.getElementById('blocoGoogle').hidden, true);
});

await test('o botão troca o ID token pelo crachá e libera a próxima entrada automática', async () => {
  const { w, run, posts } = pagina();
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  w.telaEntrar();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.document.getElementById('botaoGoogle').dataset.rendered, '1');
  assert.equal(w.__botao.locale, 'pt-BR');
  assert.equal(w.__botao.text, 'signin_with');
  assert.equal(w.__gis.auto_select, false);
  await w.__gis.callback({ credential: 'clique-no-botao' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.some((p) => p.action === 'entrarGoogle' && p.idToken === 'clique-no-botao'), true);
  assert.equal(w.localStorage.getItem('compras_cracha'), TOKEN);
  assert.equal(w.localStorage.getItem('impresilk_google_sem_auto'), null);
  assert.equal(run('S.quem'), 'Léo');
  assert.equal(run('S.perfil'), 'escritorio');
});

await test('conta sem papel no Compras não grava crachá e avisa', async () => {
  const { w } = pagina({ entrarGoogle: () => resposta({ ok: true, crachas: { painel: { token: 'so-painel' } } }) });
  await w.iniciarCompras();
  w.telaEntrar();
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
  assert.match(w.document.getElementById('erroEntrar').textContent, /não tem acesso ao Compras/);
  assert.equal(w.document.getElementById('loginSenha').hidden, false);
});

await test('Google recusado mostra a frase do servidor e abre a senha', async () => {
  const { w } = pagina({ entrarGoogle: () => resposta({ erro: 'Conta Google não vinculada — entre com sua senha e vincule.', motivo: 'nao_vinculada' }, 401) });
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  w.telaEntrar();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  await w.__gis.callback({ credential: 'solta' });
  await new Promise((r) => setTimeout(r, 0));
  assert.match(w.document.getElementById('erroEntrar').textContent, /não vinculada/);
  assert.equal(w.document.getElementById('loginSenha').hidden, false);
  assert.equal(w.document.getElementById('abrirSenha').getAttribute('aria-expanded'), 'true');
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
  assert.equal(w.localStorage.getItem('impresilk_google_sem_auto'), '1');
});

await test('a senha continua igual e não religa a entrada automática', async () => {
  const { w, run } = pagina();
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  w.telaEntrar();
  const usuario = w.document.getElementById('usuario');
  const senha = w.document.getElementById('senha');
  usuario.value = 'leo';
  senha.value = 'segredo';
  let pedido;
  run('AUTH.login = async (u, s) => { window.__login = [u, s]; localStorage.setItem("compras_cracha", "tok-senha"); return { usuario: "leo", nome: "Léo", papel: "solicitante" }; }');
  w.document.getElementById('btnEntrar').click();
  pedido = Promise.resolve();
  await pedido;
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.__login[0], 'leo');
  assert.equal(w.__login[1], 'segredo');
  assert.equal(w.localStorage.getItem('compras_cracha'), 'tok-senha');
  assert.equal(w.localStorage.getItem('impresilk_google_sem_auto'), '1');
  assert.equal(run('S.perfil'), 'obra');
  assert.equal(run('S.quem'), 'Léo');
});

await test('fila de outra pessoa não aceita o crachá do Google', async () => {
  const { w, run } = pagina();
  w.localStorage.setItem('impresilk_google_sem_auto', '1');
  run("S.usuarioId='ana'; S.fila=[{seq:1}]");
  w.telaEntrar();
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  await w.__gis.callback({ credential: 'de-leo' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(w.localStorage.getItem('compras_cracha'), null);
  assert.match(w.document.getElementById('erroEntrar').textContent, /outro usuário/);
  assert.equal(w.document.getElementById('loginSenha').hidden, false);
});

await test('o crachá com acento no nome decodifica', () => {
  const { w } = pagina();
  const corpo = w.payloadCracha(TOKEN);
  assert.equal(corpo.nome, 'Léo');
  assert.equal(corpo.sub, 'leo');
  assert.equal(corpo.sis, 'compras');
});

await test('a página, o cache e o texto da entrada estão ligados', () => {
  const html = readFileSync('index.html', 'utf8');
  const sw = readFileSync('sw.js', 'utf8');
  const app = readFileSync('app.js', 'utf8');
  assert.match(html, /src="entrada-google\.js"/);
  assert.match(sw, /entrada-google\.js/);
  assert.match(sw, /compras-shell-v36/);
  assert.match(app, /EntradaGoogle\.entrarSistema\('compras', 'compras_cracha'\)/);
  assert.match(app, /EntradaGoogle\.aoSair\(\)/);
  assert.match(app, /Não tem Google\? Entrar com usuário e senha/);
  assert.match(app, /aria-expanded/);
  assert.match(app, /8000/);
});

console.log(falhas ? `\n${falhas} falha(s)` : `\n${ok} ok`);
process.exit(falhas ? 1 : 0);
