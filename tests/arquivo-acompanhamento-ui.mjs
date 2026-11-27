import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<header></header><main></main>',{runScripts:'outside-only',url:'https://compras.invalid/'});
const w = dom.window, doc = w.document, main = doc.querySelector('main');
w.eval(['ui.js','qualificacao.js','compras.js','vinculo-os.js','transporte.js','rede.js','detalhes-acompanhamento.js','acompanhamento.js'].map(f=>readFileSync(f,'utf8')).join('\n')+'\nwindow.grade=TELAS.acompanhamento;');
w.S = {perfil:'escritorio',reg:{sc:[],oc:[],cot:[]}};
w.lista = col => w.S.reg[col] || [];
w.achar = (col,id) => w.lista(col).find(r=>r.id===id);
w.podeVer = () => true;
w.render = () => w.grade(main);
w.cabecalho = (_,__,acoes) => {doc.querySelector('header').innerHTML=acoes;};
w.puxar = async()=>{};
w.toast = () => {};
let confirma=true;
const mensagens=[], chamadas=[];
w.confirmar = async(msg)=>{mensagens.push(msg);return confirma;};
w.api = async (acao,p) => {
  const args = JSON.parse(JSON.stringify(p));
  chamadas.push({acao,p:args});
  if (acao === 'arquivarAcompanhamento') {
    for (const id of args.ids) w.achar('sc',id).arquivadoAcompanhamento={mes:args.mes,em:'2026-04-02T12:00:00Z'};
    return {ok:true,arquivados:args.ids,recusados:[]};
  }
  if (acao === 'restaurarAcompanhamento') {
    delete w.achar('sc',p.id).arquivadoAcompanhamento;
  } else if (acao === 'alterarStatusAcompanhamento') {
    const sc=w.achar('sc',p.id);
    if (p.status === null) delete sc.conferenciaAcompanhamento;
    else sc.conferenciaAcompanhamento = {status:p.status,em:'2026-05-03T12:00:00Z',por:'Pessoa de teste'};
  } else assert.fail(acao);
  return {ok:true,id:p.id};
};
const montar=(id,status,extra={})=>({id,criadoEm:'2026-03-02T12:00:00Z',situacao:'nova',origem:'planilha de compras',itens:[],
  planilhaCompras:{osTexto:'OS '+id,materialTexto:'2 perfis\n1 chapa 5 × 2',solicitanteTexto:'Pessoa de teste',setorTexto:'Exemplo',
    carimboTexto:'02/03/2026 09:00:00',status},...extra});
w.S.reg.sc=Array.from({length:26},(_,i)=>montar('concluida-'+i,'RECEBIDO'));
const parc=montar('parcial','PARCIALMENTE RECEBIDO');
const vazio=montar('sem-status','');
const vinc=montar('vinc','COMPRADO',{ocIds:['oc1'],itens:[{id:'i',qtd:5,unid:'un',descricao:'Chapa'}]});
const nativa={id:'nativa',criadoEm:'2026-04-01T02:00:00Z',situacao:'nova',os:{numero:'Nativa'},itens:[{id:'k',qtd:4,descricao:'Perfil'}]};
w.S.reg.sc.push(parc,vazio,vinc,nativa,montar('abril','CANCELADO',{criadoEm:'2026-04-01T03:00:00Z'}));
w.S.reg.oc=[{id:'oc1',codigo:'OC de exemplo',situacao:'entregue',itens:[{id:'i',unid:'un',qtd:5}],recebimentos:[{em:'2026-03-04T12:00:00Z',itens:[{itemId:'i',qtd:5}]}]}];

const $=s=>main.querySelector(s);
const rows=()=>[...main.querySelectorAll('.acomp-pedido')];
const row=os=>rows().find(x=>x.querySelector('.acomp-numero-os').textContent===os);
const evento=(el,tipo)=>el.dispatchEvent(new w.Event(tipo,{bubbles:true}));
const selecionar=(el,v)=>{el.value=v;evento(el,'change');};
const esperar=()=>new Promise(r=>setTimeout(r,0));
const dialog=()=>doc.querySelector('.fundo-modal');
const clicarDialog=nome=>[...dialog().querySelectorAll('footer button')].find(b=>b.textContent===nome).click();
function escolherStatus(os,status) {
  row(os).querySelector('button.acomp-editar-status').click();
  const sel=dialog().querySelector('select');
  assert([...sel.options].some(o=>o.value===status));
  selecionar(sel,status); clicarDialog('Salvar status');
}

w.render();
assert.equal(rows().length,31);
assert.equal($('#acomp-arquivar').hidden,true);
assert.match(row('OS sem-status').querySelector('.acomp-status').textContent,/Sem status/);
assert(row('OS sem-status').querySelector('.acomp-status-vazio'));
assert(row('OS vinc').querySelector('.acomp-status-recebido'));assert.match(row('OS vinc').textContent,/Na planilha · COMPRADO/);
row('OS parcial').querySelector('.acomp-expandir').click();
assert.match(row('OS parcial').querySelector('.acomp-detalhes').textContent,/2 perfis\n1 chapa 5 × 2/);
assert.equal(row('OS parcial').querySelector('.acomp-item'),null);
assert.equal(row('OS parcial').querySelector('[data-tipo-contador=idade]').dataset.diaContador,'2026-03-02');
row('OS vinc').querySelector('.acomp-expandir').click();
assert(row('OS vinc').querySelector('a[href="#/compras/oc1"]'));
assert.equal(row('OS vinc').querySelector('a[href*="/nova/"]'),null);
row('OS vinc').querySelector('.acomp-editar-status').click();
assert.deepEqual([...dialog().querySelectorAll('option')].map(o=>o.value),['RECEBIDO']);
clicarDialog('Voltar');
const apiNormal=w.api;
w.api=async(acao,...args)=>{
  if(acao==='alterarStatusAcompanhamento'){
    vazio.conferenciaAcompanhamento={status:'COMPRADO',por:'Outra pessoa de teste'};
    throw Object.assign(new Error('O status mudou em outro aparelho.'),{status:409});
  }
  return apiNormal(acao,...args);
};
escolherStatus('OS sem-status','ORÇANDO');await esperar();
assert.match(dialog().querySelector('[role=alert]').textContent,/mudou em outro aparelho/);
assert(dialog().querySelector('footer .primario').disabled);
dialog().querySelector('[data-rever-status]').click();await esperar();
assert.equal(dialog().querySelector('select').value,'COMPRADO');
w.api=apiNormal;
clicarDialog('Voltar ao original');await esperar();
escolherStatus('OS sem-status','ORÇANDO');await esperar();
assert.equal(row('OS sem-status').querySelector('.acomp-status-orcando')!==null,true);
assert.match(row('OS sem-status').querySelector('.acomp-aviso').textContent,/Na planilha · Em branco/);
assert.deepEqual(chamadas.at(-1),{acao:'alterarStatusAcompanhamento',p:{id:'sem-status',status:'ORÇANDO',statusAnterior:null}});
row('OS sem-status').querySelector('.acomp-editar-status').click();
assert.match(dialog().textContent,/Pessoa de teste/);clicarDialog('Voltar ao original');await esperar();
assert.equal(vazio.conferenciaAcompanhamento,undefined);
escolherStatus('Nativa','RECEBIDO');await esperar();
assert.equal(nativa.conferenciaAcompanhamento.status,'RECEBIDO');
assert.equal(nativa.itens[0].qtd,4);assert.equal(w.S.reg.oc.length,1);
selecionar($('#acomp-mes'),'2026-03');assert.equal(rows().length,30);
confirma=false;await $('#acomp-arquivar').onclick();
assert.equal(w.S.reg.sc.filter(x=>x.arquivadoAcompanhamento).length,0);
assert.match(mensagens.at(-1),/28 pedidos/);
confirma=true;await $('#acomp-arquivar').onclick();
const lotes=chamadas.filter(c=>c.acao==='arquivarAcompanhamento');
assert.deepEqual(lotes.map(c=>c.p.ids.length),[25,3]);assert.equal(new Set(lotes.flatMap(x=>x.p.ids)).size,28);
assert.equal(rows().length,2);assert(!parc.arquivadoAcompanhamento);
$('[data-arquivo="arquivados"]').click();assert.equal(rows().length,28);
assert.equal($('.acomp-editar-status'),null);
row('OS vinc').querySelector('.acomp-restaurar').click();await esperar();
assert.equal(rows().length,27);assert.equal(vinc.arquivadoAcompanhamento,undefined);
$('[data-arquivo="ativos"]').click();assert.equal(rows().length,3);
const pendente = {id:'teste-pendente',situacao:'em_compra',criadoEm:'2026-03-03T12:00:00Z',
  os:{numero:'Pendente'},itens:[{id:'linha',qtd:2,unid:'un',descricao:'Material de teste'}]};
const ordemPendente = {id:'ordem-pendente',codigo:'OC exemplo',situacao:'confirmada',scIds:[pendente.id],
  itens:[{id:'linha',origemScId:pendente.id,origemScItemId:'linha',qtd:2,unid:'un',descricao:'Material de teste'}],recebimentos:[]};
w.S.reg.sc.push(pendente);w.S.reg.oc.push(ordemPendente);w.render();
row('Pendente').querySelector('.acomp-editar-status').click();
assert.deepEqual([...dialog().querySelectorAll('option')].map(o=>o.value),
  ['','ORÇANDO','COMPRADO','PARCIALMENTE RECEBIDO','RECEBIDO','CANCELADO']);
selecionar(dialog().querySelector('select'),'RECEBIDO');
assert.equal(dialog().querySelector('[data-origens-status]').hidden,false);
const antesChamadas=chamadas.length;
clicarDialog('Salvar status');await esperar();
assert.match(dialog().querySelector('[role=alert]').textContent,/quantidade que chegou/);
assert.equal(chamadas.length,antesChamadas);
dialog().querySelector('[data-receber-ordem]').click();
assert.match(dialog().textContent,/Recebimento.*OC exemplo/);
assert.equal(dialog().querySelector('[data-rec]').value,'');
clicarDialog('Voltar');
w.S.reg.sc = w.S.reg.sc.filter(s=>s.id!==pendente.id);
w.S.reg.oc = w.S.reg.oc.filter(o=>o.id!==ordemPendente.id);
w.S.perfil='obra';w.render();
assert.equal($('.acomp-editar-status'),null);assert.equal($('#acomp-arquivar'),null);
$('[data-arquivo="arquivados"]').click();assert.equal($('.acomp-restaurar'),null);
console.log('Grade de acompanhamento: histórico literal, OC conciliada, status coloridos editáveis e reversíveis, permissões, fechamento em lotes, fuso e restauração.');
dom.window.close();
