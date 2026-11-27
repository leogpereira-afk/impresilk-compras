import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<header></header><main></main>', {runScripts:'outside-only', url:'https://compras.invalid/'});
const w = dom.window, doc = w.document, main = doc.querySelector('main');
w.eval(['ui.js','qualificacao.js','compras.js','vinculo-os.js','transporte.js','detalhes-acompanhamento.js','acompanhamento.js']
  .map(f=>readFileSync(f,'utf8')).join('\n')+'\nwindow.abrirGrade=TELAS.acompanhamento;');
const sc = {id:'sc-ficticia', codigo:'SC exemplo', criadoEm:'2026-11-01T12:00:00Z', situacao:'em_compra',
  os:{numero:'Exemplo'}, itens:[
    {id:'a',descricao:'Material A',qtd:2,unid:'un'},
    {id:'b',descricao:'Material B',qtd:3,unid:'un'}
  ]};
const oc = {id:'oc-ficticia',codigo:'OC exemplo',situacao:'parcial',scIds:[sc.id],itens:[
  {id:'oc-a',origemScId:sc.id,origemScItemId:'a',descricao:'Material A',qtd:2,unid:'un'},
  {id:'oc-b',origemScId:sc.id,origemScItemId:'b',descricao:'Material B',qtd:3,unid:'un'}
],recebimentos:[{id:'rec-ficticio',itens:[{itemId:'oc-a',qtd:2},{itemId:'oc-b',qtd:1}]}]};
w.S={perfil:'escritorio',reg:{sc:[sc],oc:[oc],cot:[]}};
w.lista=col=>w.S.reg[col] || [];
w.achar=(col,id)=>w.lista(col).find(r=>r.id===id);
w.podeVer=()=>true;
w.cabecalho=(_,__,acoes)=>{doc.querySelector('header').innerHTML=acoes;};
w.render=()=>w.abrirGrade(main);
let novas=0, aberto=null;
w.novaSolicitacaoInterna=()=>{novas++;};
w.telaReceberOC=(ordem,itemId)=>{aberto={ordem:ordem.id,itemId};};
w.toast=()=>{};
w.render();

const materiais=main.querySelector('.acomp-materiais');
assert.match(materiais.textContent,/Material A/);
assert.match(materiais.textContent,/Material B/);
const itens=[...materiais.querySelectorAll('[data-item-acomp]')];
assert.equal(itens.length,2,'cada material deve ter uma marcação própria na tabela');
assert.match(itens[0].textContent,/Recebido/i);
assert.match(itens[1].textContent,/1\s*\/\s*3|1\s+de\s+3/i);
assert.equal(itens[0].querySelector('[data-marcar-recebido]'),null,'material completo não deve permitir baixa duplicada');
const marcar=itens[1].querySelector('[data-marcar-recebido]');
assert(marcar,'deve ser possível abrir o recebimento do item pendente');
marcar.click();
assert.deepEqual(aberto,{ordem:'oc-ficticia',itemId:'oc-b'});
assert.equal(oc.recebimentos.length,1,'abrir o formulário não registra recebimento');
doc.querySelector('#acomp-nova-grade').click();
assert.equal(novas,1,'botão sobre a tabela abre o cadastro de demanda');

// A confirmação de uma ordem nunca pode baixar outra quando há duas para o mesmo item.
const segunda={id:'oc-2',codigo:'OC segunda',situacao:'confirmada',scIds:[sc.id],itens:[
  {id:'oc-b2',origemScId:sc.id,origemScItemId:'b',descricao:'Material B',qtd:1,unid:'un'}
],recebimentos:[]};
w.S.reg.oc.push(segunda);w.render();
const acoes=[...main.querySelectorAll('[data-item-acomp="b"] [data-marcar-recebido]')];
assert.equal(acoes.length,2);
assert.match(acoes[0].textContent,/OC exemplo/);assert.match(acoes[1].textContent,/OC segunda/);
acoes[1].click();assert.deepEqual(aberto,{ordem:'oc-2',itemId:'oc-b2'});

// Uma tela aberta antes do cancelamento deve recusar a ação desatualizada.
aberto=null;segunda.situacao='cancelada';acoes[1].click();assert.equal(aberto,null);
w.podeVer=()=>false;w.render();
assert.equal(main.querySelector('[data-marcar-recebido]'),null,'perfil sem permissão não registra recebimento');
w.podeVer=()=>true;w.abaPodeEscrever=()=>false;w.render();
assert.equal(main.querySelector('[data-marcar-recebido]'),null,'aba somente para consulta não oferece recebimento');
assert.equal(doc.querySelector('#acomp-nova-grade').disabled,true,'aba somente para consulta não cria demanda');
assert.equal(doc.querySelector('#acomp-nova').disabled,true);
dom.window.close();
console.log('Acompanhamento mostra o recebido por material e abre o recebimento do item e uma nova demanda.');
