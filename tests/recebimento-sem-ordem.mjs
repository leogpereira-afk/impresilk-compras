import assert from 'node:assert/strict';
import {servidor} from './backend-auditoria.mjs';

const nucleo='supabase/functions/compras-nucleo/index.ts';
const sc={id:'pedido',situacao:'aprovada',criadoEm:'2026-11-01T12:00:00Z',itens:[
  {id:'a',descricao:'Material A',materialId:'mat-a',unid:'un',qtd:2},
  {id:'b',descricao:'Material B',materialId:'mat-b',unid:'un',qtd:3}
]};
const base=i=>[i.id,i.qtd,i.unid,i.materialId,i.descricao];
function preparar(extra={},perfil='escritorio') {
  const h=servidor(nucleo,{'sc/pedido':sc,...extra},perfil);
  const atual=h.records.get('sc/pedido');
  atual.conferenciaAcompanhamento={status:'COMPRADO',base:h.ctx.baseConferenciaSC(atual,[],[])};
  return h;
}
const atual=h=>h.records.get('sc/pedido');
const marcar=(h,item,total,anterior,operacao)=>h.call({action:'registrarRecebimentoSemOrdem',id:'pedido',
  itemId:item.id,itemBase:base(item),recebidoTotal:total,recebidoAnterior:anterior,operacaoId:operacao});

{
  const h=preparar();
  const primeiro=await marcar(h,sc.itens[0],1,0,'evento-1');assert.equal(primeiro.status,200);
  assert.equal((await primeiro.json()).registro.recebimentosSemOrdem[0].qtd,1,'confirmação devolve o registro sincronizado');
  assert.equal(atual(h).recebimentosSemOrdem.length,1);
  assert.equal(atual(h).recebimentosSemOrdem[0].qtd,1);
  assert.equal(atual(h).situacao,'em_compra');
  assert.deepEqual(JSON.parse(JSON.stringify(h.ctx.saldoSolicitacao(atual(h),[]))).map(x=>x.recebido),[1,0]);
  assert.equal(h.ctx.podeArquivarSC(atual(h),[],[]),false);
  assert.equal((await marcar(h,sc.itens[0],1,0,'evento-1')).status,200,'reenvio idêntico é seguro');
  assert.equal(atual(h).recebimentosSemOrdem.length,1);
  assert.equal((await marcar(h,sc.itens[0],2,1,'evento-2')).status,200);
  assert.equal((await marcar(h,sc.itens[1],3,0,'evento-3')).status,200);
  assert.equal(atual(h).situacao,'atendida');
  assert.equal(h.ctx.podeArquivarSC(atual(h),[],[]),true);
  assert.equal((await marcar(h,sc.itens[0],0,2,'evento-4')).status,200,'é possível corrigir uma marcação');
  assert.equal(atual(h).situacao,'em_compra');
  assert.equal(h.ctx.podeArquivarSC(atual(h),[],[]),false);
  assert.equal(atual(h).recebimentosSemOrdem.length,4,'correção conserva o histórico');
}
{
  const h=preparar();
  const r=await Promise.all([marcar(h,sc.itens[0],1,0,'conflito-a'),marcar(h,sc.itens[0],2,0,'conflito-b')]);
  assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);
  assert.equal(atual(h).recebimentosSemOrdem.length,1,'alterações simultâneas não duplicam');
}
{
  const h=preparar();
  await marcar(h,sc.itens[0],2,0,'reenvio-a');await marcar(h,sc.itens[1],3,0,'reenvio-b');
  const arquivo=await (await h.call({action:'arquivarAcompanhamento',mes:'2026-11',ids:['pedido']})).json();
  assert.deepEqual(arquivo.arquivados,['pedido']);
  assert.equal((await marcar(h,sc.itens[1],3,0,'reenvio-b')).status,200,'reenvio já gravado é reconhecido mesmo após arquivar');
  assert.equal(atual(h).recebimentosSemOrdem.length,2);
}
{
  const h=preparar();
  for(const qtd of [-1,3,'1']) assert.equal((await marcar(h,sc.itens[0],qtd,0,'inv-'+qtd)).status,400);
  assert.equal((await marcar(h,{...sc.itens[0],qtd:99},1,0,'mudou')).status,409);
  assert.equal((await marcar(h,{...sc.itens[0],descricao:'Outro material'},1,0,'mudou-descricao')).status,409);
  assert.equal((await marcar(h,{...sc.itens[0],id:'desconhecido'},1,0,'desconhecido')).status,400);
  assert.equal(atual(h).recebimentosSemOrdem,undefined);
  const obra=preparar({},'obra');assert.equal((await marcar(obra,sc.itens[0],1,0,'obra')).status,403);
  h.ctx.identificarPorCracha=async()=>null;assert.equal((await marcar(h,sc.itens[0],1,0,'anonimo')).status,401);
}
{
  const h=preparar();assert.equal((await marcar(h,sc.itens[0],1,0,'origem')).status,200);
  const ordem={id:'o',situacao:'confirmada',scIds:['pedido'],itens:[
    {id:'oa',origemScId:'pedido',origemScItemId:'a',materialId:'mat-a',descricao:'Material A',unid:'un',qtd:2,preco:1}
  ],recebimentos:[]};
  await assert.rejects(()=>h.ctx.gravar('oc',ordem,'Compras'),/saldo|comprometido/i,'não duplicar quantidade já recebida');
  await h.ctx.gravar('oc',{...ordem,itens:[{...ordem.itens[0],qtd:1}]},'Compras');
  const salvo=h.records.get('oc/o');
  await h.ctx.gravar('oc',{...salvo,_operacao:'recebimento',recebimentos:[{id:'entrega',itens:[{itemId:'oa',qtd:1}]}]},'Compras');
  assert.equal(h.ctx.saldoSolicitacao(atual(h),[h.records.get('oc/o')])[0].recebido,2);
  assert.equal((await marcar(h,sc.itens[0],2,1,'excesso')).status,400,'marcação manual não ocupa o saldo da ordem');
  await assert.rejects(()=>h.ctx.gravar('sc',{...atual(h),itens:[{...sc.itens[0],qtd:0.5},sc.itens[1]]},'Compras'),/quantidade|recebid/i);
  const r=await h.call({action:'salvarLote',itens:[{colecao:'sc',registro:{id:'pedido',recebimentosSemOrdem:[]}}]});
  assert.equal((await r.json()).recusados.length,0);assert.equal(atual(h).recebimentosSemOrdem.length,1,'formulário antigo não apaga o histórico');
  const forjado=await h.call({action:'salvarLote',itens:[{colecao:'sc',registro:{id:'pedido',recebimentosSemOrdem:[{id:'fraude',itemId:'b',qtd:3}]}}]});
  assert.equal((await forjado.json()).recusados.length,0);assert.equal(atual(h).recebimentosSemOrdem.length,1,'formulário comum não inventa recebimento manual');
}
{
  const h=preparar();const ordem={id:'simultanea',situacao:'confirmada',scIds:['pedido'],itens:[
    {id:'linha',origemScId:'pedido',origemScItemId:'a',materialId:'mat-a',descricao:'Material A',unid:'un',qtd:2,preco:1}
  ],recebimentos:[]};
  const [manual,compra]=await Promise.allSettled([marcar(h,sc.itens[0],2,0,'simultanea-manual'),h.ctx.gravar('oc',ordem,'Compras')]);
  assert.equal(manual.status,'fulfilled');
  const venceuManual=manual.value.status===200, venceuCompra=compra.status==='fulfilled';
  assert.notEqual(venceuManual,venceuCompra,'recebimento e compra concorrentes não ocupam o mesmo saldo');
}
{
  const cot={id:'c',situacao:'aberta',scIds:['pedido'],itens:[]};const h=preparar({'cot/c':cot});
  assert.equal((await marcar(h,sc.itens[0],2,0,'cot-1')).status,200);
  assert.equal((await marcar(h,sc.itens[1],3,0,'cot-2')).status,200);
  assert.equal(h.ctx.podeArquivarSC(atual(h),[],[cot]),false,'cotação aberta não é arquivada silenciosamente');
}
console.log('Recebimento manual sem ordem: saldos, correção, permissões, conflitos, reenvio e proteção contra duplicidade verificados.');
