// Executar sobre o pacote público montado, nunca sobre o código-fonte.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const pasta = '_site';
const original = readFileSync('sw.js','utf8');
const marcador = 'const INTEGRIDADE = {};';
const declaracao = original.match(/const ARQUIVOS = \[([\s\S]+?)\];/)?.[1];
if (!declaracao || !original.includes(marcador)) throw Error('Lista de instalação ausente');
const integridade = {};
for (const [,url] of declaracao.matchAll(/'([^']+)'/g)) {
  if (!url.startsWith('./') || url.includes('..') || url in integridade) throw Error('Caminho inválido ou repetido');
  const arquivo = url === './' ? 'index.html' : url;
  integridade[url] = 'sha256-' + createHash('sha256').update(readFileSync(join(pasta,arquivo))).digest('base64');
}
for (const [,caminho] of readFileSync(join(pasta,'index.html'),'utf8').matchAll(/(?:src|href)="([^"]+)"/g)) {
  if (!caminho.includes('://') && !integridade['./'+caminho]) throw Error('Falta arquivo offline: '+caminho);
}
writeFileSync(join(pasta,'sw.js'), original.replace(marcador, 'const INTEGRIDADE = '+JSON.stringify(integridade)+';'));
console.log('Arquivos verificados no pacote de Compras:', Object.keys(integridade).length);
