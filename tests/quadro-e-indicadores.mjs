import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import * as osOrdem from '../os-ordem.js';

const dom=new JSDOM('<header></header><main></main>',{runScripts:'outside-only',url:'https://compras.test/'});
const w=dom.window, main=w.document.querySelector('main'), fonte=f=>readFileSync(f,'utf8');
Object.assign(w,osOrdem,{structuredClone});
const app=fonte('app.js');
const painel=app.slice(app.indexOf('TELAS.painel ='),app.indexOf('function mostrarLinkObra()'));
const cartao=app.slice(app.indexOf('function cartaoPedido(p)'),app.indexOf('// #/ver/oc/'));
w.eval(['ui.js','qualificacao.js','compras.js','cotacao.js','vinculo-os.js','rede.js','produtos.js','transporte.js',
  'detalhes-acompanhamento.js','acompanhamento.js','acervo.js','inteligencia.js'].map(fonte).join('\n')+
  '\n'+painel+'\n'+cartao+'\nwindow.telas=TELAS;window.fmt=fmt;');
const ordem={id:'uma',codigo:'OC de teste',dataEmissao:'2026-11-30',situacao:'parcial',
  fornecedor:{nome:'Exemplo'},itens:[{id:'i',qtd:10,preco:10,unid:'un'}],frete:20,desconto:5,totalLiquido:115,
  recebimentos:[{id:'r',itens:[{itemId:'i',qtd:4}]}]};
const outros=['rascunho','cancelada','emitida'].map((situacao,n)=>({...ordem,id:'extra'+n,situacao,
  dataEmissao:n===2?'2026-10-31':'2026-11-04'}));
w.S={perfil:'escritorio',periodo:{ano:2026,mes:11},cfg:{},reg:{oc:[ordem,...outros]}};
w.lista=c=>w.S.reg[c]||[];w.achar=(c,id)=>w.lista(c).find(v=>v.id===id);
w.ehDirecao=()=>false;w.podeVer=()=>true;w.obras=()=>[];w.cfgLista=()=>[];w.nomeObra=()=>'';
w.cabecalho=(_t,_s,acoes)=>{w.document.querySelector('header').innerHTML=acoes||'';};
w.mostrarLinkObra=()=>{};w.irPara=rota=>{w.destino=rota;};w.render=()=>{};
const mostrar=()=>{w.telas.painel(main);return main.querySelector('.indicador')};
const texto=()=>mostrar().textContent.replaceAll('\u00a0',' ');
assert.match(texto(),/R\$ 40,00 em materiais já entregues/);
ordem.situacao='entregue';ordem.encerradaComFalta='Restante em falta';
assert.match(texto(),/R\$ 40,00 em materiais já entregues/);
ordem.recebimentos[0].itens[0].qtd=12;
assert.match(texto(),/R\$ 120,00 em materiais já entregues/);
delete ordem.itens[0].preco;
assert.match(texto(),/Preço incompleto nos materiais entregues/);
ordem.itens[0].preco=10;
mostrar().click();
assert.equal(w.destino,'compras');
w.telas.compras(main,[]);
assert.equal(main.querySelectorAll('tbody tr[data-id]').length,1);
assert.equal(main.querySelector('tbody tr[data-id]').dataset.id,'uma');
assert(w.noPeriodo({criadoEm:'2026-12-01T01:05:00Z'},w.S.periodo));
assert(w.noPeriodo({dataEmissao:'2026-11-01',criadoEm:'2026-12-01T20:00:00Z'},w.S.periodo));
assert(!w.noPeriodo({dataEmissao:'2026-12-01'},w.S.periodo));
const escapa=w.cartaoPedido({situacao:'em_compra',statusAcompanhamento:'PARCIALMENTE RECEBIDO',materialTexto:'<b>Chapa</b>'});
assert(escapa.includes('&lt;b&gt;Chapa&lt;/b&gt;') && escapa.includes('PARCIALMENTE RECEBIDO'));
const entregue={codigo:'A',situacao:'entregue',entregaPrevista:'2025-03-11',recebidoEm:'2025-03-12T01:15:00Z'};
const final=w.cartaoPedido({situacao:'atendida',compras:[entregue]});
assert.match(final,/recebido em 11\/03\/2025/);assert.doesNotMatch(final,/dia\(s\) de atraso/);
const amanha='2099-05-12';
assert.match(w.cartaoPedido({situacao:'em_compra',compras:[entregue,{situacao:'enviada',entregaPrevista:amanha}]}),/chega em \d+ dia/);
const revisao = app.slice(app.indexOf('async function conferirExcedentesPendentes'), app.indexOf('// Sincronizar na mão'));
w.eval(revisao);
const pendente={colecao:'oc',erro:'O recebimento excede o saldo atual.',registro:{id:'uma',recebimentos:[{id:'local',itens:[{itemId:'i',qtd:6}]}]}};
w.S.fila=[pendente];
w.api=async()=>({registros:[{...ordem,_col:'oc',recebimentos:[{id:'outro',itens:[{itemId:'i',qtd:6}]}]}]});
w.capturarSessaoDados=()=>({});w.sessaoDadosAtual=()=>true;w.abaPodeEscrever=()=>true;w.gravarFila=()=>true;
w.confirmar=async texto=>{assert.match(texto,/6 já lançado.*total 12 de 10/);return false;};
assert.equal(await w.conferirExcedentesPendentes(),false);
assert.equal(w.S.fila[0],pendente);
w.confirmar=async()=>true;
assert.equal(await w.conferirExcedentesPendentes(),true);
assert.equal(w.S.fila[0].erro,undefined);
assert.equal(w.S.fila[0].registro.recebimentos[0].itens[0].excedenteConfirmado.recebidoAntes,6);
assert.equal(pendente.registro.recebimentos[0].itens[0].excedenteConfirmado,undefined);
dom.window.close();
console.log('Painel e quadro: valor físico parcial, encerrado e excedente, preço ausente, mês civil, clique e cartão público conferidos.');
