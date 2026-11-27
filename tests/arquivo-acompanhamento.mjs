import assert from 'node:assert/strict';
import {servidor} from './backend-auditoria.mjs';

const nucleo = 'supabase/functions/compras-nucleo/index.ts';
const sc = {id:'p',situacao:'aprovada',criadoEm:'2026-06-01T01:00:00Z',itens:[{id:'i',qtd:10,unid:'un'}]};
const historica = status => ({...sc,origem:'planilha de compras',planilhaCompras:{status},situacao:status==='CANCELADO'?'cancelada':'em_compra'});
const oc = {id:'o',situacao:'entregue',itens:[{id:'i',qtd:10,unid:'un',preco:0}],recebimentos:[{id:'r',itens:[{itemId:'i',qtd:10}]}]};
const fechar = (h,ids=['p'],mes='2026-05')=>h.call({action:'arquivarAcompanhamento',ids,mes}).then(r=>r.json());
const abrir = h=>h.call({action:'restaurarAcompanhamento',id:'p'});
const conferir = (h,status,statusAnterior)=>h.call({action:'alterarStatusAcompanhamento',id:'p',status,statusAnterior});
const ler = h=>h.records.get('sc/p');
{
  const h = servidor(nucleo,{'sc/p':historica('CANCELADO')},'escritorio');
  assert.equal((await fechar(h,['p'],'2026-06')).recusados.length,1,'No fuso local era maio');
  const r=await fechar(h,['p','p','ausente']);
  assert.deepEqual(r.arquivados,['p']);assert.equal(r.recusados.length,1);
  assert.equal(ler(h).arquivadoAcompanhamento.mes,'2026-05');
  assert.equal(ler(h).historico.length,1);const carimbo=ler(h).arquivadoAcompanhamento.em;
  assert.deepEqual((await fechar(h)).arquivados,['p']);assert.equal(ler(h).arquivadoAcompanhamento.em,carimbo);
  assert.equal(ler(h).historico.length,1);
  assert.equal((await conferir(h,'COMPRADO',null)).status,400);
  assert.equal((await abrir(h)).status,200);assert.equal(ler(h).arquivadoAcompanhamento,undefined);
  assert.equal((await abrir(h)).status,200);assert.equal(ler(h).historico.length,2);
  assert.equal((await conferir(h,'ORÇANDO',null)).status,200);
  assert.equal(ler(h).situacao,'cancelada');assert.equal(ler(h).planilhaCompras.status,'CANCELADO');
  assert.equal(ler(h).conferenciaAcompanhamento.status,'ORÇANDO');
  assert.equal((await fechar(h)).arquivados.length,0);
  assert.equal((await conferir(h,'COMPRADO',null)).status,400);
  assert.equal((await conferir(h,'RECEBIDO','ORÇANDO')).status,200);
  assert.equal((await conferir(h,'RECEBIDO','ORÇANDO')).status,200);assert.equal(ler(h).historico.length,4);
  assert.deepEqual((await fechar(h)).arquivados,['p']);
  const rev=await h.call({action:'snapshot'});const snap=JSON.stringify(await rev.json());
  assert.match(snap,/arquivadoAcompanhamento/);assert.match(snap,/conferenciaAcompanhamento/);
}
{
  const h = servidor(nucleo,{'sc/p':{...historica('COMPRADO'),ocIds:['o'],planilhaCompras:{status:'COMPRADO',ordemExistenteId:'o'}},'oc/o':oc},'direcao');
  assert.equal((await conferir(h,'CANCELADO',null)).status,400);
  assert.deepEqual((await fechar(h)).arquivados,['p'],'OC antiga, ligada na SC, já foi recebida');
  assert(!h.records.get('oc/o').scIds);
  await h.ctx.gravar('oc',{...oc,_versaoBase:0,situacao:'entregue'},'Teste');
  assert.equal(ler(h).situacao,'atendida');
  assert.equal(ler(h).planilhaCompras.status,'COMPRADO');
  const retorno=await h.call({action:'salvarLote',itens:[{colecao:'sc',registro:{id:'p',setor:'mudança'}}]});
  assert.equal((await retorno.json()).recusados.length,1);
  assert.equal((await h.call({action:'apagar',colecao:'sc',id:'p'})).status,400);
  await assert.rejects(h.ctx.gravar('oc',{...oc,id:'outra',scIds:['p'],situacao:'rascunho',recebimentos:[]},'Teste'),/histórica/);
}
{
  const h = servidor(nucleo,{'sc/p':{...sc,ocIds:['o'],planilhaCompras:{status:'RECEBIDO'}},'oc/o':{...oc,recebimentos:[],situacao:'confirmada'}});
  assert.equal((await fechar(h)).arquivados.length,0,'Histórico conciliado não sobrepõe ordem pendente');
  assert.equal((await conferir(h,'CANCELADO',null)).status,400);
  await h.ctx.gravar('sc',{...sc,arquivadoAcompanhamento:{mes:'antigo'},planilhaCompras:{status:'CANCELADO'},conferenciaAcompanhamento:{status:'RECEBIDO'}},'Teste');
  assert.equal(ler(h).arquivadoAcompanhamento,undefined);assert.equal(ler(h).conferenciaAcompanhamento,undefined);
  assert.equal(ler(h).planilhaCompras.status,'RECEBIDO');
}
{
  const h=servidor(nucleo,{'sc/p':{...sc,ocIds:['o'],arquivadoAcompanhamento:{mes:'2026-05'}},'oc/o':oc});
  const pn={...sc,itens:[{...sc.itens[0],qtd:12}]};
  await h.ctx.gravar('sc',pn,'Teste');
  assert.equal(ler(h).arquivadoAcompanhamento,undefined,'Novo saldo deve voltar aos ativos');
  assert.equal((await fechar(h)).arquivados.length,0);
}
{
  const h=servidor(nucleo,{'sc/p':sc,'oc/o':{...oc,scIds:['p']}});
  const rpc=h.ctx.db.rpc;let houveDisputa=false;
  h.ctx.db.rpc=async (name,params)=>{
    if(!houveDisputa&&name==='compras_gravar_contexto'){
      houveDisputa=true;
      const atual=h.records.get('oc/o');h.records.set('oc/o',{...atual,situacao:'parcial',recebimentos:[{id:'r',itens:[{itemId:'i',qtd:2}]}]});
    }
    return rpc(name,params);
  };
  assert.equal((await fechar(h)).recusados.length,1);assert.equal(houveDisputa,true);
  assert.equal(ler(h).arquivadoAcompanhamento,undefined);
}
{
  const h=servidor(nucleo,{'sc/p':historica('RECEBIDO')},'obra');
  for(const action of ['restaurarAcompanhamento','arquivarAcompanhamento','alterarStatusAcompanhamento']){
    assert.equal((await h.call({action})).status,403);
  }
  h.ctx.identificarPorCracha=async()=>null;
  assert.equal((await h.call({action:'arquivarAcompanhamento',ids:['p'],mes:'2026-05'})).status,401);
}
{
  const h=servidor(nucleo,{'sc/p':sc});
  for(const status of ['', 'ORÇANDO','COMPRADO','PARCIALMENTE RECEBIDO','RECEBIDO','CANCELADO']) {
    const anterior=ler(h).conferenciaAcompanhamento?.status ?? null;
    assert.equal((await conferir(h,status,anterior)).status,200);
    assert.equal(ler(h).conferenciaAcompanhamento.status,status);
    assert.equal(ler(h).situacao,'aprovada','O ajuste de apresentação preserva o estado operacional');
  }
  assert.deepEqual((await fechar(h)).arquivados,['p']);
  assert.equal((await abrir(h)).status,200);
  assert.equal((await conferir(h,null,'CANCELADO')).status,200);
  assert.equal(ler(h).conferenciaAcompanhamento,undefined);
  assert.equal((await fechar(h)).arquivados.length,0);
  assert.equal((await conferir(h,'RECEBIDO',null)).status,200);
  assert.deepEqual((await fechar(h)).arquivados,['p']);
  await h.ctx.gravar('oc',{...oc,scIds:['p'],situacao:'rascunho',recebimentos:[]},'Compras');
  assert.equal(ler(h).conferenciaAcompanhamento,undefined,'Movimento posterior invalida a marca antiga');
  assert.equal(ler(h).arquivadoAcompanhamento,undefined,'Solicitação voltou à lista ativa');
}
{
  const pending={...oc,scIds:['p'],situacao:'parcial',recebimentos:[{id:'r1',itens:[{itemId:'i',qtd:2}]}]};
  const h=servidor(nucleo,{'sc/p':sc,'oc/o':pending});
  assert.equal((await conferir(h,'RECEBIDO',null)).status,400);
  assert.equal((await conferir(h,'COMPRADO',null)).status,200);
  const rec={id:'r2',itens:[{itemId:'i',qtd:2}]};
  await h.ctx.gravar('oc',{...pending,_operacao:'recebimento',recebimentos:[...pending.recebimentos,rec]},'Equipe');
  assert.equal(ler(h).conferenciaAcompanhamento,undefined,'Uma segunda entrega parcial também invalida a marca antiga');
}
console.log('Arquivo mensal, fuso, restauração, conferência histórica, vínculo reverso, saldos, permissões, conflitos e reenvio verificados.');
