import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const dom=new JSDOM('<header></header><main></main>',{runScripts:'outside-only',url:'https://compras.invalid/'});
const w=dom.window, doc=w.document, main=doc.querySelector('main');
for (const nome of ['styles.css','silk-design.css','acompanhamento.css','detalhes-acompanhamento.css']) {
  const estilo=doc.createElement('style');estilo.textContent=readFileSync(nome,'utf8');doc.head.appendChild(estilo);
}
w.eval(['ui.js','qualificacao.js','compras.js','vinculo-os.js','rede.js','produtos.js','transporte.js','detalhes-acompanhamento.js','acompanhamento.js']
  .map(f=>readFileSync(f,'utf8')).join('\n')+'\nwindow.abrirGrade=TELAS.acompanhamento;');
const sc={id:'s',codigo:'SC exemplo',criadoEm:'2026-11-01T12:00:00Z',situacao:'aprovada',
  conferenciaAcompanhamento:{status:'COMPRADO'},itens:[{id:'a',descricao:'Chapa A',qtd:2,unid:'un'},
  {id:'b',descricao:'Chapa B',qtd:3,unid:'un'}]};
w.S={perfil:'escritorio',quem:'Pessoa fictícia',reg:{sc:[sc],oc:[],cot:[],transp:[]},cfg:{obras:[],unidades:['un'],empresa:{}}};
w.lista=c=>w.S.reg[c] || [];
w.achar=(c,id)=>w.lista(c).find(r=>r.id===id);
w.podeVer=()=>true;w.toast=()=>{};w.puxar=async()=>{};w.gravarCache=async()=>{};
w.cabecalho=(_,__,html)=>{doc.querySelector('header').innerHTML=html;};
w.render=()=>w.abrirGrade(main);
const chamadas=[];let falhar=false;
w.api=async(acao,p)=>{
  chamadas.push({acao,p:JSON.parse(JSON.stringify(p))});
  if(falhar)throw Object.assign(new Error(falhar===409?'O recebimento mudou em outro aparelho.':'Sem conexão'),{status:falhar===409?409:0});
  const atual=w.S.reg.sc[0];const evento={id:p.operacaoId,itemId:p.itemId,qtd:p.recebidoTotal,anterior:p.recebidoAnterior,em:'2026-11-27T20:00:00Z',por:'Pessoa fictícia'};
  const registro={...atual,recebimentosSemOrdem:[...(atual.recebimentosSemOrdem||[]),evento],situacao:'em_compra'};
  return {ok:true,id:p.id,registro};
};
const linha=()=>main.querySelector('.acomp-pedido');
const item=id=>linha().querySelector('[data-item-acomp="'+id+'"]');
const dialog=()=>doc.querySelector('.fundo-modal');
const tick=()=>new Promise(r=>setTimeout(r,0));
async function salvar(id,valor){
  const botao=item(id).querySelector('[data-marcar-sem-ordem]');assert(botao);botao.click();
  assert.match(dialog().textContent,/sem ordem/i);
  assert.equal(w.getComputedStyle(dialog().querySelector('[data-atualizar-sem-ordem]')).display,'none','atualização só aparece após conflito');
  const campo=dialog().querySelector('[data-recebido-sem-ordem]');assert(campo);campo.value=valor;
  [...dialog().querySelectorAll('footer button')].find(b=>b.textContent==='Salvar recebimento').click();
  await tick();
}
w.render();assert.match(linha().textContent,/COMPRADO/);
await salvar('a','1');
assert.equal(dialog(),null);assert.equal(chamadas.at(-1).acao,'registrarRecebimentoSemOrdem');
assert.equal(chamadas.at(-1).p.recebidoTotal,1);assert.equal(chamadas.at(-1).p.recebidoAnterior,0);
assert.match(item('a').textContent,/sem ordem/i);assert.match(item('a').textContent,/1\s*\/\s*2/);
assert.match(linha().querySelector('.acomp-status').textContent,/PARCIALMENTE RECEBIDO/);
assert.equal(w.saldoScPorItem(w.S.reg.sc[0])[0].faltaComprar,1,'o valor sem ordem reduz o saldo disponível para compra');
w.render();assert.match(item('a').textContent,/1\s*\/\s*2/);
await salvar('a','2');await salvar('b','3');
assert.match(linha().querySelector('.acomp-status').textContent,/RECEBIDO/);
assert.match(item('a').textContent,/2\s*\/\s*2/);
w.S.reg.cot=[{id:'cotacao',situacao:'aberta',scIds:['s'],itens:[]}];w.render();
assert.match(linha().querySelector('.acomp-aviso').textContent,/Cotação em aberto/);
assert.equal(w.linhasAcompanhamento()[0].finalizada,false,'não oferece arquivamento com cotação aberta');
w.S.reg.cot=[];w.render();
await salvar('a','0');assert.match(linha().querySelector('.acomp-status').textContent,/PARCIALMENTE RECEBIDO/);
falhar=true;await salvar('a','1');assert.match(dialog().querySelector('[role=alert]').textContent,/Sem conexão/);
assert.equal(dialog().querySelector('[data-recebido-sem-ordem]').value,'1','falha mantém o valor digitado');
const primeiroEnvio=chamadas.at(-1).p.operacaoId;falhar=false;
[...dialog().querySelectorAll('footer button')].find(b=>b.textContent==='Salvar recebimento').click();await tick();
assert.equal(chamadas.at(-1).p.operacaoId,primeiroEnvio,'repetir após falha não gera outro identificador');
item('a').querySelector('[data-marcar-sem-ordem]').click();
const invalido=dialog().querySelector('[data-recebido-sem-ordem]');invalido.value='abc';
const antes=chamadas.length;[...dialog().querySelectorAll('footer button')].find(b=>b.textContent==='Salvar recebimento').click();await tick();
assert.equal(chamadas.length,antes,'entrada inválida não apaga uma marcação anterior');
assert.match(dialog().querySelector('[role=alert]').textContent,/quantidade válida/);
doc.querySelector('.fundo-modal footer button').click();
falhar=409;await salvar('a','2');
assert.match(dialog().querySelector('[role=alert]').textContent,/mudou em outro aparelho/);
assert.notEqual(w.getComputedStyle(dialog().querySelector('[data-atualizar-sem-ordem]')).display,'none','conflito oferece atualizar os dados');
falhar=false;dialog().querySelector('[data-atualizar-sem-ordem]').click();await tick();assert.equal(dialog(),null);
w.podeVer=()=>true;w.abaPodeEscrever=()=>false;w.render();
assert.equal(main.querySelector('[data-marcar-sem-ordem]'),null);
dom.window.close();
console.log('Acompanhamento registra, corrige, sincroniza e identifica recebimentos sem ordem por item.');
