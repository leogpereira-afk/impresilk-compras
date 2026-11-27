import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<header></header><main></main>', { runScripts:'outside-only', url:'https://teste.invalid/#/acompanhamento' });
const w = dom.window, doc = w.document, main = doc.querySelector('main');
const scripts = ['ui.js','qualificacao.js','compras.js','vinculo-os.js','transporte.js','detalhes-acompanhamento.js','acompanhamento.js'];
w.eval(scripts.map(f => readFileSync(f,'utf8')).join('\n')+'\nwindow.grade=TELAS.acompanhamento;');
const sc = {id:'solicitacao-ficticia',criadoEm:'2026-04-05T10:00:00Z',situacao:'nova',origem:'planilha de compras',itens:[],
  planilhaCompras:{osTexto:'estoque / projeto anterior',status:'ORÇANDO',materialTexto:'Duas amostras',setorTexto:'Setor de teste',solicitanteTexto:'Pessoa de teste'}};
const oc = {id:'ordem-ficticia',itens:[]};
const cot = {id:'cotacao-ficticia',itens:[]};
w.S = {perfil:'direcao',reg:{sc:[sc],oc:[oc],cot:[cot]}};
w.lista = c => w.S.reg[c];
w.achar = (c,id) => w.lista(c).find(r=>r.id===id);
w.abaPodeEscrever = () => true;
w.cabecalho = (_,__,acoes) => { doc.querySelector('header').innerHTML=acoes; };
w.podeVer = () => true;
let renders = 0, pulls = 0;
w.render = () => { renders++; w.grade(main); };
w.puxar = async() => { pulls++; };
w.toast = () => {};
const pendentes = new Map(), gravacoes = [];
function osPCP(numero) {
  return {numero,cliente:'Cliente fictício '+numero,servico:'Serviço fictício',itens:[{descricao:'Ignorar item',qtd:10}]};
}
w.api = async (action, p) => {
  if (action === 'buscarOS') return new Promise(resolve => pendentes.set(p.numero,resolve));
  assert.equal(action,'vincularOSAcompanhamento');
  gravacoes.push(JSON.parse(JSON.stringify(p)));
  const reg = w.achar(p.tipo,p.id);
  if ((reg.os?.numero || null) !== p.numeroAnterior) throw Object.assign(new Error('O vínculo mudou no servidor.'),{status:409});
  reg.os = osPCP(p.numero);
  reg.vinculoOSAcompanhamento = {numero:p.numero,em:'2026-05-01T10:00:00Z',por:'Pessoa de teste'};
  return {ok:true,tipo:p.tipo,id:p.id,os:reg.os,vinculoOSAcompanhamento:reg.vinculoOSAcompanhamento};
};
const dialog = () => doc.querySelector('.fundo-modal');
const confirmar = () => dialog().querySelector('footer .primario');
const campo = () => dialog().querySelector('[data-campo=osNumero]');
const input = (e,valor) => { e.value=valor;e.dispatchEvent(new w.Event('input',{bubbles:true})); };
const select = (e,valor) => { e.value=valor;e.dispatchEvent(new w.Event('change',{bubbles:true})); };
const depois = () => new Promise(r=>setTimeout(r,0));
function consultar(numero) {input(campo(),numero);dialog().querySelector('[data-buscar-os]').click();}
async function responder(numero, os = osPCP(numero)) {
  assert(pendentes.has(numero));pendentes.get(numero)({ok:true,os});pendentes.delete(numero);await depois();
}
w.render();
const qt = () => main.querySelectorAll('.acomp-pedido').length;
const vincular = () => main.querySelector('.acomp-vincular-os');
assert.equal(vincular().textContent,'Vincular O.S.');
assert.match(main.querySelector('.acomp-editar-status').textContent,/Alterar status/);
vincular().click();
assert.equal(campo().value,'','Texto livre não preenche um número por inferência.');
assert(confirmar().disabled);
consultar('101');
consultar('102');await responder('101');
assert(confirmar().disabled,'Resposta antiga da busca não pode ser confirmada.');
await responder('102',null);
assert.match(dialog().textContent,/não encontrada no PCP/);
consultar('103');await responder('103');
assert(!dialog().querySelector('#scUsarItens'));
assert.match(dialog().textContent,/Cliente fictício 103/);
input(campo(),'104');assert(confirmar().disabled);
consultar('104');await responder('104');
confirmar().click();await depois();
assert.equal(dialog(),null);
assert.equal(pulls,1);assert.equal(sc.itens.length,0);assert.equal(sc.planilhaCompras.osTexto,'estoque / projeto anterior');
assert.deepEqual(gravacoes[0],{tipo:'sc',id:sc.id,numero:'104',numeroAnterior:null});
assert.equal(main.querySelector('.acomp-numero-os').textContent,'104');assert.equal(vincular().textContent,'Alterar O.S.');
main.querySelector('.acomp-expandir').click();
assert.match(main.querySelector('.acomp-detalhes').textContent,/O.S. original da planilha · estoque \/ projeto anterior/);
for(const termo of ['projeto anterior','104','Cliente fictício']) {
  input(main.querySelector('#acomp-busca'),termo);assert.equal(qt(),1);
}
select(main.querySelector('#acomp-vinculo'),'sem');assert.equal(qt(),0);
select(main.querySelector('#acomp-vinculo'),'com');assert.equal(qt(),1);
main.querySelector('#acomp-limpar').click();
vincular().click();consultar('105');await responder('105');
sc.os=osPCP('106');confirmar().click();await depois();
assert.match(dialog().querySelector('[role=alert]').textContent,/mudou no servidor/);
assert(confirmar().disabled);
dialog().querySelector('[data-rever-os]').click();await depois();
assert.equal(campo().value,'106');
consultar('107');await responder('107');confirmar().click();await depois();
assert.equal(gravacoes.at(-1).numeroAnterior,'106');
assert.equal(sc.os.numero,'107');
sc.arquivadoAcompanhamento={mes:'2026-04'}; w.render();
main.querySelector('[data-arquivo=arquivados]').click();
assert(!main.querySelector('.acomp-editar-status'));assert(vincular());vincular().click();
consultar('108');await responder('108');confirmar().click();await depois();
assert.ok(sc.arquivadoAcompanhamento);assert.equal(qt(),1);
const ficha=doc.createElement('section');doc.body.append(ficha);
for(const [tipo,r] of [['cot',cot],['oc',oc]]) {
  w.montarVinculoOS(ficha,tipo,r);ficha.querySelector('button').click();
  consultar('109');await responder('109');confirmar().click();await depois();
  assert.equal(r.os.numero,'109');assert(!('recebimentos' in r));
}
oc.scIds=[sc.id];w.montarVinculoOS(ficha,'oc',oc);assert(!ficha.querySelector('button'));
w.abrirVinculoOS('oc',oc);assert(!dialog());
sc._pendente=true;w.render();assert(!vincular());delete sc._pendente;
w.S.perfil='obra';w.render();assert(!vincular());
w.montarVinculoOS(ficha,'sc',sc);assert(!ficha.querySelector('button'));assert.match(ficha.textContent,/O.S. 108/);
w.S.perfil='escritorio';w.abaPodeEscrever=()=>false;w.render();assert(!vincular());w.abrirVinculoOS('sc',sc);assert(!dialog());
w.abaPodeEscrever=()=>true;w.abrirVinculoOS('sc',sc);
consultar('110');dialog().querySelector('footer button').click();await responder('110');
assert(!dialog());assert.equal(gravacoes.at(-1).numero,'109','Buscar e voltar não grava.');
w.abrirVinculoOS('sc',sc);consultar('111');await responder('111');
const n = renders;
w.location.hash='#/compras';confirmar().click();await depois();assert.equal(renders,n,'Não redesenha outra rota após uma gravação.');
console.log('Vínculo de O.S.: busca no PCP, resposta atrasada, O.S. inexistente, confirmação, troca concorrente, filtros, origem, arquivo e acesso somente leitura conferidos.');
dom.window.close();
