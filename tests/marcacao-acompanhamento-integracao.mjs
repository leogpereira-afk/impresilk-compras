import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const dom=new JSDOM('<header></header><main></main>',{runScripts:'outside-only',url:'https://compras.invalid/'});
const w=dom.window, doc=w.document, main=doc.querySelector('main');
w.eval(['ui.js','qualificacao.js','compras.js','vinculo-os.js','rede.js','produtos.js','transporte.js','detalhes-acompanhamento.js','acompanhamento.js']
  .map(f=>readFileSync(f,'utf8')).join('\n')+'\nwindow.abrirGrade=TELAS.acompanhamento;');
const sc={id:'sc',codigo:'Solicitação de teste',criadoEm:'2026-11-01T12:00:00Z',situacao:'em_compra',itens:[
  {id:'a',descricao:'Chapa A',qtd:2,unid:'un'},{id:'b',descricao:'Chapa B',qtd:3,unid:'un'}]};
const oc={id:'oc',codigo:'Ordem de teste',situacao:'parcial',scIds:['sc'],itens:[
  {id:'oa',origemScId:'sc',origemScItemId:'a',descricao:'Chapa A',qtd:2,unid:'un'},
  {id:'ob',origemScId:'sc',origemScItemId:'b',descricao:'Chapa B',qtd:3,unid:'un'}
],recebimentos:[{id:'anterior',itens:[{itemId:'oa',qtd:2}]}]};
w.S={perfil:'escritorio',quem:'Pessoa fictícia',reg:{sc:[sc],oc:[oc],cot:[],transp:[]},cfg:{obras:[],unidades:['un'],empresa:{}}};
w.lista=c=>w.S.reg[c] || [];
w.achar=(c,id)=>w.lista(c).find(r=>r.id===id);
w.podeVer=()=>true;w.toast=()=>{};
w.cabecalho=(_,__,html)=>{doc.querySelector('header').innerHTML=html;};
w.render=()=>w.abrirGrade(main);
w.historiar=(r,msg)=>[...(r.historico||[]),{o_que:msg}];
w.salvar=(col,registro)=>{const i=w.S.reg[col].findIndex(r=>r.id===registro.id);w.S.reg[col][i]=structuredClone(registro);return registro;};
w.abrirModal=op=>{const fundo=doc.createElement('aside');fundo.innerHTML=op.corpo;doc.body.appendChild(fundo);w.modal={fundo,op};return fundo;};
w.fecharEste=fundo=>fundo.remove();
w.render();
async function receber(qtd){
  const botao=main.querySelector('[data-item-acomp="b"] [data-marcar-recebido]');assert(botao);botao.click();
  const {fundo,op}=w.modal;const campos=[...fundo.querySelectorAll('[data-rec]')];
  assert.equal(campos.length,1);assert.equal(campos[0].dataset.rec,'ob');
  campos[0].value=String(qtd);campos[0].dispatchEvent(new w.Event('input',{bubbles:true}));
  await op.acoes.at(-1).aoClicar(fundo);
  assert.equal(fundo.isConnected,false);
}
await receber(1);
assert.equal(w.S.reg.oc[0].recebimentos.length,2);
assert.equal(w.S.reg.oc[0].recebimentos[1].itens[0].qtd,1);
assert.match(main.querySelector('[data-item-acomp="b"]').textContent,/1\s*\/\s*3/);
assert.match(main.querySelector('.acomp-status').textContent,/PARCIALMENTE RECEBIDO/);
w.render();assert.match(main.querySelector('[data-item-acomp="b"]').textContent,/1\s*\/\s*3/);
await receber(2);
assert.equal(w.S.reg.oc[0].situacao,'entregue');
assert.match(main.querySelector('[data-item-acomp="b"]').textContent,/Recebido.*3\s*\/\s*3/);
assert.equal(main.querySelector('[data-item-acomp="b"] [data-marcar-recebido]'),null);
assert.match(main.querySelector('.acomp-status').textContent,/RECEBIDO/);
dom.window.close();
console.log('Marcação na grade registra 1 de 3 e depois 2 de 3 na ordem correta; situação e saldo são atualizados.');
