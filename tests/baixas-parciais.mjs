import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<header></header><main></main>', {runScripts:'outside-only',url:'https://compras.test/'});
const w = dom.window, doc = w.document, tela = doc.querySelector('main');
const sc = {id:'sol', situacao:'aprovada', codigo:'Solicitação de teste', criadoEm:'2026-01-31T14:00:00Z', historico:[{o_que:'Solicitação criada no painel',em:'2026-01-30T14:00:00Z'}], itens:[
  {id:'item-a',materialId:'mat-a',descricao:'Chapa A',unid:'un',qtd:10},
  {id:'item-b',materialId:'mat-b',descricao:'Rolo B',unid:'un',qtd:3}
]};
const reg = {sc:[sc],oc:[],cot:[],mat:[{id:'mat-a',nome:'Chapa A',unidade:'un'},{id:'mat-b',nome:'Rolo B',unidade:'un'}],
  forn:[{id:'forn',nome:'Fornecedor exemplo',origemMubi:'teste',ativo:true}],
  transp:[{id:'t1',nome:'Transportadora A'},{id:'t2',nome:'Transportadora B'}]};
w.S = {perfil:'escritorio',quem:'Exemplo', reg, cfg:{obras:[],unidades:['un'],empresa:{}}, _catalogo:{produtos:[]}};
w.eval(['ui.js','qualificacao.js','compras.js','rede.js','produtos.js','transporte.js','detalhes-acompanhamento.js','acompanhamento.js'].map(f=>readFileSync(f,'utf8')).join('\n')+'\nwindow.telasTeste=TELAS;');
w.lista = c => reg[c] || [];
w.achar = (c,id) => w.lista(c).find(r=>r.id===id);
w.ehDirecao = () => true;
w.podeVer = () => true;
w.historiar = (r,msg) => [...(r.historico||[]),{o_que:msg}];
w.cabecalho = (titulo,sub,html) => {doc.querySelector('header').innerHTML=html||'';};
w.irPara = () => {};
w.render = () => {};
w.toast = () => {};
w.salvar = (c,registro) => {
  const item = structuredClone(registro);
  item.id ||= 'novo-'+w.lista(c).length;
  const i = reg[c].findIndex(r=>r.id===item.id);
  if (i<0) reg[c].push(item); else reg[c][i]=item;
  return item;
};
w.abrirModal = op => {
  const fundo = doc.createElement('aside');
  fundo.innerHTML=op.corpo;
  doc.body.appendChild(fundo);
  w.modal = {fundo,op}; return fundo;
};
w.fecharEste = fundo => fundo.remove();
const preencher = (campo,valor,tipo='input')=>{
  assert(campo); campo.value=valor;campo.dispatchEvent(new w.Event(tipo,{bubbles:true}));
};
const detalhes = () => {w.renderDetalhesCompraSC(tela,w.achar('sc','sol'));return [...tela.querySelectorAll('.acomp-item')];};
const saldos = item => [...item.querySelectorAll('dl dd')].map(e=>e.textContent.trim());

w.telasTeste.compras(tela,['nova','sol','item-a']);
assert.equal(doc.querySelectorAll('#itensOC [data-item]').length,1);
assert.equal(doc.querySelector('#itensOC [data-i=materialId]').value,'mat-a');
preencher(doc.querySelector('[data-i=qtd]'),'4');
preencher(doc.querySelector('#selForn'),'forn','change');
preencher(doc.querySelector('[data-campo=transportadoraId]'),'t1','change');
const emissao = doc.querySelector('[data-campo=dataEmissao]'), prazo=doc.querySelector('#ocPrazoDias'), previsao=doc.querySelector('[data-campo=entregaPrevista]');
preencher(emissao,'2026-01-30');preencher(prazo,'5');assert.equal(previsao.value,'2026-02-04');
preencher(previsao,'2026-02-05');assert.equal(prazo.value,'6');
preencher(emissao,'2026-01-31');assert.equal(previsao.value,'2026-02-06');
preencher(prazo,'0');assert.equal(previsao.value,emissao.value);
preencher(prazo,'2');
doc.getElementById('salvarOC').click();
await new Promise(r=>setTimeout(r,0));
assert.equal(reg.oc.length,1,doc.querySelector('#ocErro').textContent);
const ordem = reg.oc[0];ordem.situacao='confirmada';
assert.equal(ordem.itens[0].origemScItemId,'item-a');assert.equal(ordem.itens[0].qtd,4);
let [a,b]=detalhes();
assert.deepEqual(saldos(a),['10 un','4 un','6 un','0 un','4 un']);
assert.deepEqual(saldos(b),['3 un','0 un','3 un','0 un','0 un']);
assert.match(a.textContent,/Transportadora A/);assert.match(a.textContent,/2 dias corridos/);
assert.equal(a.querySelector('[data-tipo-contador=prazo]').dataset.diaContador,'2026-02-02');
assert.equal(a.querySelector('[data-tipo-contador=ordem]').dataset.diaContador,'2026-01-31');
async function receber(quantidade, data) {
  const botoes = detalhes()[0].querySelectorAll('[data-acomp-receber]');
  assert.equal(botoes.length,1);botoes[0].click();
  const {fundo,op}=w.modal;
  const campos = [...fundo.querySelectorAll('[data-rec]')];assert.equal(campos.length,1);
  preencher(campos[0],String(quantidade));
  preencher(fundo.querySelector('[data-campo=transportadoraId]'),'t2','change');
  await op.acoes.at(-1).aoClicar(fundo);
  const ultima=reg.oc.find(o=>o.id===botoes[0].dataset.acompOc);
  ultima.recebimentos.at(-1).em=data;
}
await receber(2,'2026-02-01T15:00:00Z');
[a,b]=detalhes();assert.deepEqual(saldos(a),['10 un','4 un','6 un','2 un','2 un']);
assert.match(a.querySelector('li').textContent,/2 un recebidos em 01\/02\/2026 · Transportadora B/);
assert.equal(reg.oc[0].situacao,'parcial');
await receber(2,'2026-02-02T15:00:00Z');
[a,b]=detalhes();assert.equal(reg.oc[0].situacao,'entregue');assert.equal(a.querySelector('[data-tipo-contador=ordem]'),null);
assert.match(a.textContent,/Entregue em 2 dias/);assert(a.querySelector('[data-tipo-contador=idade]'));
reg.oc.push({...ordem,id:'segunda',situacao:'confirmada',dataEmissao:'2026-02-03',recebimentos:[],itens:[{...ordem.itens[0],id:'segunda-linha',qtd:6}]});
await receber(6,'2026-02-07T02:00:00Z'); // Ainda é sexta-feira, 06/02, em São Paulo.
[a,b]=detalhes();
assert.deepEqual(saldos(a),['10 un','10 un','0 un','10 un','0 un']);assert.match(a.textContent,/Recebido em 7 dias/);
assert.equal(a.querySelector('[data-dia-contador]'),null);assert(b.querySelector('[data-tipo-contador=idade]'));
assert.equal(w.textoContadorSC('2026-11-30','2026-12-01','prazo'),'1 dia de atraso');
assert.equal(w.textoContadorSC('2026-12-02','2026-12-01','prazo'),'Falta 1 dia para a entrega');
assert.equal(w.textoContadorSC('2026-01-31','2026-01-31','prazo'),'Entrega prevista hoje');
assert.equal(w.diasEntreCompra('2026-02-29','2026-03-01'),null);
dom.window.close();
console.log('Baixas por item: pedido de 10, compra de 4, duas entregas de 2 e segunda compra de 6; transportadoras, datas e encerramento de contadores conferidos.');
