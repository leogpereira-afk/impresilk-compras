import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { servidor } from './backend-auditoria.mjs';

const ORIGENS = [
  'https://leogpereira-afk.github.io',
  'https://www.minaslab.online',
  'https://minaslab.online',
  'https://domoconstrutora.com.br',
  'https://www.domoconstrutora.com.br',
  'https://impresilk.com.br',
  'https://www.impresilk.com.br',
];
const ALLOW_HEADERS = 'authorization, apikey, content-type, x-token, x-senha, x-quem';
const ALLOW_METHODS = 'POST, OPTIONS';

function code(file) {
  return stripTypeScriptTypes(readFileSync(file, 'utf8'))
    .replace(/^import[\s\S]*?from\s+["'][^"']+["'];\s*/gm, '')
    .replace(/\bexport /g, '');
}

const ctx = vm.createContext({ Request, Response, Headers });
vm.runInContext(code('supabase/functions/_shared/cors.ts') +
  '\nthis.ORIGENS_PERMITIDAS = ORIGENS_PERMITIDAS; this.cabecalhosCors = cabecalhosCors; this.comCors = comCors;', ctx);

function conferirBase(headers) {
  assert.equal(headers.get('access-control-allow-headers'), ALLOW_HEADERS);
  assert.equal(headers.get('access-control-allow-methods'), ALLOW_METHODS);
  assert.equal(headers.get('vary'), 'Origin');
}

function conferirPermitida(headers, origem) {
  conferirBase(headers);
  assert.equal(headers.get('access-control-allow-origin'), origem);
  assert.equal(headers.get('access-control-allow-origin').includes(','), false);
  assert.notEqual(headers.get('access-control-allow-origin'), '*');
}

function conferirSemReflexo(headers, origemProibida) {
  conferirBase(headers);
  const acao = headers.get('access-control-allow-origin');
  if (origemProibida) assert.notEqual(acao, origemProibida);
  assert.notEqual(acao, '*');
  assert.equal(acao, null);
}

let checks = 0;
function ok(nome) { checks++; console.log('✓ ' + nome); }

assert.deepEqual([...ctx.ORIGENS_PERMITIDAS], ORIGENS);
ok('a allowlist tem exatamente as 7 origens oficiais');

for (const origem of ORIGENS) {
  const cors = ctx.cabecalhosCors(origem);
  assert.equal(cors['access-control-allow-origin'], origem);
  assert.equal(cors['vary'], 'Origin');
  assert.equal(String(cors['access-control-allow-origin']).includes(','), false);
}
ok('cada origem oficial é refletida sozinha, nunca concatenada');

{
  const cors = ctx.cabecalhosCors(null);
  assert.equal(cors['access-control-allow-origin'], undefined);
  assert.equal(cors['vary'], 'Origin');
  assert.equal(cors['access-control-allow-headers'], ALLOW_HEADERS);
  assert.equal(cors['access-control-allow-methods'], ALLOW_METHODS);
}
ok('sem Origin os cabeçalhos CORS de método e headers permanecem');

for (const origem of ['https://evil.example', 'http://impresilk.com.br', 'https://impresilk.com.br.evil.example', 'null']) {
  const cors = ctx.cabecalhosCors(origem);
  assert.equal(cors['access-control-allow-origin'], undefined);
  assert.equal(cors['vary'], 'Origin');
}
ok('origem fora da allowlist não é refletida');

{
  const req = new Request('https://fn.invalid', { method: 'OPTIONS', headers: { origin: ORIGENS[0] } });
  const { json, preflight } = ctx.comCors(req);
  const pre = preflight();
  assert.equal(pre.status, 204);
  conferirPermitida(pre.headers, ORIGENS[0]);
  const res = json({ ok: true });
  assert.equal(res.status, 200);
  conferirPermitida(res.headers, ORIGENS[0]);
}
ok('preflight e json refletem a origem permitida');

{
  const req = new Request('https://fn.invalid', { method: 'POST' });
  const { json, preflight } = ctx.comCors(req);
  assert.equal(preflight(), null);
  const res = json({ ok: true, runtime: 'supabase' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, runtime: 'supabase' });
  conferirSemReflexo(res.headers, null);
}
ok('requisição sem Origin continua respondendo normalmente');

{
  const origem = 'https://evil.example';
  const req = new Request('https://fn.invalid', { method: 'OPTIONS', headers: { origin: origem } });
  const pre = ctx.comCors(req).preflight();
  assert.equal(pre.status, 204);
  conferirSemReflexo(pre.headers, origem);
}
ok('preflight de origem estranha não devolve essa origem');

const fonteCors = readFileSync('supabase/functions/_shared/cors.ts', 'utf8');
assert.equal(/access-control-allow-origin["']?\s*:\s*["']\*["']/.test(fonteCors), false);
assert.match(fonteCors, /access-control-allow-headers": "authorization, apikey, content-type, x-token, x-senha, x-quem"/);
assert.match(fonteCors, /access-control-allow-methods": "POST, OPTIONS"/);
for (const file of ['supabase/functions/compras-nucleo/index.ts', 'supabase/functions/compras-acervo/index.ts']) {
  const fonte = readFileSync(file, 'utf8');
  assert.match(fonte, /import \{ comCors \} from "\.\.\/_shared\/cors\.ts"/);
  assert.match(fonte, /const \{ json, preflight \} = comCors\(req\)/);
  assert.equal(fonte.includes('Access-Control-Allow-Origin'), false);
}
ok('as duas funções usam comCors(req) e o curinga * saiu do compartilhado');

const nucleo = 'supabase/functions/compras-nucleo/index.ts';
const acervo = 'supabase/functions/compras-acervo/index.ts';

for (const file of [nucleo, acervo]) {
  const h = servidor(file);
  for (const origem of ORIGENS) {
    const pre = await h.options(origem);
    assert.equal(pre.status, 204);
    conferirPermitida(pre.headers, origem);
    const res = await h.call({ action: 'ping' }, origem);
    conferirPermitida(res.headers, origem);
  }
  const semOrigem = await h.call({ action: 'ping' });
  conferirSemReflexo(semOrigem.headers, null);
  if (file === nucleo) {
    assert.equal(semOrigem.status, 200);
    assert.equal((await semOrigem.json()).ok, true);
  } else {
    // ping não existe no acervo: a função ainda responde JSON, sem quebrar.
    assert.equal(semOrigem.status, 400);
    assert.match((await semOrigem.json()).error, /Ação desconhecida/);
  }
  const estranha = await h.call({ action: 'ping' }, 'https://evil.example');
  conferirSemReflexo(estranha.headers, 'https://evil.example');
  const preEstranho = await h.options('https://evil.example');
  assert.equal(preEstranho.status, 204);
  conferirSemReflexo(preEstranho.headers, 'https://evil.example');
}
ok('compras-nucleo e compras-acervo aplicam a allowlist no preflight e no POST');

console.log(checks + ' verificações de CORS passaram');
