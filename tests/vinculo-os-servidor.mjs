import assert from 'node:assert/strict';
import { servidor } from './backend-auditoria.mjs';

const nucleo = 'supabase/functions/compras-nucleo/index.ts';
const item = { id:'item', qtd:3, unid:'un' };
const pedido = { id:'p', itens:[item], situacao:'aprovada', historico:[] };
const ordem = { id:'o', itens:[item], situacao:'confirmada', recebimentos:[], versao:1 };
const cotacao = { id:'c', itens:[item], situacao:'aberta' };
const linhaPCP = numero => ({ registro:{ numero, cliente:'Cliente de teste', servico:'Teste', itens:[{item:'Material de teste',qtde:2,preco:9}], total:18 }, atualizado_em:'2026-01-02T10:00:00Z' });

function preparar(registros, perfil='escritorio', consultar = numero => ({data:[linhaPCP(numero)]})) {
  const h = servidor(nucleo, registros, perfil);
  h.ctx.db.from = tabela => {
    assert.equal(tabela, 'pcp_registros');
    const filtros = {};
    return {
      select(colunas) { assert.equal(colunas, 'registro, atualizado_em'); return this; },
      eq(campo, valor) { filtros[campo] = valor; return this; },
      async limit(n) {
        assert.equal(n, 2);
        assert.equal(filtros.colecao, 'os');
        assert.equal(filtros.apagado, false);
        return consultar(filtros['registro->>numero']);
      }
    };
  };
  return h;
}
const vincular = (h, tipo, id, numero, numeroAnterior, extra={}) =>
  h.call({action:'vincularOSAcompanhamento', tipo, id, numero, numeroAnterior, ...extra});

// Mesmo número transcrito não equivale a ficha conferida. Arquivo e status são independentes.
{
  const historica = { ...pedido, origem:'planilha de compras', os:{numero:'700'}, osNumero:'700',
    planilhaCompras:{osTexto:'700',status:'RECEBIDO'}, situacao:'atendida', arquivadoAcompanhamento:{mes:'2026-01'},
    conferenciaAcompanhamento:{status:'RECEBIDO',base:'historica'} };
  const h = preparar({'sc/p':historica});
  assert.equal((await vincular(h,'sc','p','700','700',{os:{numero:'700',cliente:'Errado'}})).status,200);
  const salvo = h.records.get('sc/p');
  assert.equal(salvo.os.cliente,'Cliente de teste');
  assert.equal(salvo.os.total,undefined);
  assert.equal(salvo.os.itens[0].preco,undefined);
  assert.deepEqual(salvo.itens,historica.itens);
  for(const campo of ['planilhaCompras','arquivadoAcompanhamento','conferenciaAcompanhamento','situacao']) {
    assert.deepEqual(salvo[campo],historica[campo]);
  }
  assert.equal(salvo.vinculoOSAcompanhamento.numero,'700');
  assert.equal(salvo.historico[0].porId,'u1');
  const resposta = await vincular(h,'sc','p','701','700');
  assert.equal(resposta.status,200);
  assert.equal((await resposta.json()).os.numero,'701');
  assert.equal((await vincular(h,'sc','p','701','700')).status,200);
  assert.equal((await vincular(h,'sc','p','703','700')).status,409);
  assert.equal(h.records.get('sc/p').historico.length,2);
  assert.equal(h.records.get('sc/p').osNumero,'701');
  assert.equal(h.records.get('sc/p').planilhaCompras.osTexto,'700');
}

// Ação direta em cada origem apta e gravação antiga desacoplada da O.S.
for (const [tipo,registro] of [['sc',pedido],['oc',ordem],['cot',cotacao]]) {
  const chave = tipo+'/'+registro.id, h=preparar({[chave]:registro},'direcao');
  const resposta=await vincular(h,tipo,registro.id,'711',null);
  assert.equal(resposta.status,200);
  const {os,vinculoOSAcompanhamento} = await resposta.json();
  const evento = h.records.get(chave).historico[0];
  // Uma fotografia sem versão também não remove o vínculo nem reescreve a autoria.
  await h.ctx.gravar(tipo,{id:registro.id,os:null,historico:[{id:evento.id,o_que:'alterado'}]},'Teste');
  assert.deepEqual(h.records.get(chave).os,os);
  assert.deepEqual(h.records.get(chave).vinculoOSAcompanhamento,vinculoOSAcompanhamento);
  assert.deepEqual(h.records.get(chave).historico[0],evento);
  await assert.rejects(h.ctx.gravar(tipo,{id:registro.id,vinculoOSAcompanhamento,os:{numero:'712'}},'Teste'),/Vincular O.S./);
}

// SCs individuais prevalecem sobre o grupo. Nenhum cabeçalho ou outro pedido é reescrito.
{
  const sc2={...pedido,id:'p2'};
  const h=preparar({'sc/p':{...pedido,cotIds:['c','antiga']},'sc/p2':sc2,'cot/c':{...cotacao,ocId:'o'},
    'oc/o':ordem,'cot/d':{...cotacao,id:'d',cotacaoOrigemId:'c'},'oc/od':{...ordem,id:'od',cotacaoId:'d'},
    'oc/antiga':{...ordem,id:'antiga',cotacaoId:'antiga'},
    'oc/oi':{...ordem,id:'oi',itens:[{...item,origemScId:'p2'}]},'oc/om':{...ordem,id:'om',scIds:['p','p2']}});
  for(const [tipo,id] of [['cot','c'],['cot','d'],['oc','o'],['oc','od'],['oc','oi'],['oc','om'],['oc','antiga']]) {
    assert.equal((await vincular(h,tipo,id,'720',null)).status,409);
  }
  assert.equal((await vincular(h,'sc','p','720',null)).status,200);
  assert.deepEqual(h.records.get('sc/p2'),sc2);
  assert.deepEqual(h.records.get('oc/o'),ordem);
  assert.equal(h.records.get('cot/c').os,undefined);
}

// Uma baixa concorrente é preservada no retry que anexa a O.S.
{
  const h=preparar({'oc/o':ordem});
  const rpc=h.ctx.db.rpc, recebimentos=[{id:'baixa',itens:[{itemId:'item',qtd:1}]}];
  let disparou=false;
  h.ctx.db.rpc=async(nome,params)=>{
    if (!disparou && nome==='compras_gravar_contexto') {
      disparou=true;
      h.records.set('oc/o',{...ordem,situacao:'parcial',recebimentos,versao:2});
    }
    return rpc(nome,params);
  };
  assert.equal((await vincular(h,'oc','o','810',null)).status,200);
  const salvo=h.records.get('oc/o');
  assert.equal(salvo.situacao,'parcial');
  assert.deepEqual(salvo.recebimentos,recebimentos);
  assert.equal(salvo.versao,3);
}

// A confirmação em outro aparelho e a chegada de origem reversa vencem a tentativa desatualizada.
for(const modo of ['troca','origem']) {
  const h=preparar({'oc/o':ordem,'sc/p':pedido});
  const rpc=h.ctx.db.rpc;
  let disparou=false;
  h.ctx.db.rpc = async (nome,params) => {
    if (!disparou && nome==='compras_gravar_contexto') {
      disparou = true;
      if (modo==='troca') h.records.set('oc/o',{...ordem,os:{numero:'801'}});
      else h.records.set('sc/p',{...pedido,ocIds:['o']});
    }
    return rpc(nome,params);
  };
  assert.equal((await vincular(h,'oc','o','802',null)).status,409);
  assert.equal(disparou,true);
  assert.equal(h.records.get('oc/o').historico,undefined);
}

// Busca e vínculo falham de modo explícito diante de divergência da fonte.
for(const [resposta,esperado] of [[{data:[]},404],[{data:[linhaPCP('900'),linhaPCP('900')]},409],[{error:{message:'offline'}},503]]) {
  const h=preparar({'sc/p':pedido},'escritorio',()=>resposta);
  const busca = await h.call({action:'buscarOS',numero:'900'});
  assert.equal(busca.status,esperado===404?200:esperado);
  if(esperado===404) assert.equal((await busca.json()).os,null);
  assert.equal((await vincular(h,'sc','p','900',null)).status,esperado);
  assert.deepEqual(h.records.get('sc/p'),pedido);
}

{
  const h=preparar({'sc/p':pedido});
  assert.equal((await vincular(h,'sc','p','70/71',null)).status,400);
  assert.equal((await vincular(h,'sc','p','711',undefined)).status,400);
  assert.equal((await vincular(h,'sc','ausente','711',null)).status,404);
  h.ctx.identificarPorCracha=async(req,escrita)=>{assert.equal(escrita,true);return {perfil:'obra'};};
  assert.equal((await vincular(h,'sc','p','711',null)).status,403);
  h.ctx.identificarPorCracha=async()=>null;
  assert.equal((await vincular(h,'sc','p','711',null)).status,401);
  assert.deepEqual(h.records.get('sc/p'),pedido);
}
// Via do fornecedor após correção: mantém a emissão e expõe apenas a O.S.
// e o cliente da linha, sem dados do PCP ou de solicitações vizinhas.
{
  const oc = {...ordem, id:'oc-mista', situacao:'rascunho', total:3, os:{numero:'Emitida'},
    tokenPublico:'token-teste', itens:[{id:'linha',qtd:1,preco:3,unid:'un',origemScId:'p',origemScItemId:'item'}]};
  const h=preparar({'sc/p':{...pedido,os:{numero:'Primeira',cliente:'Histórico'}},'oc/oc-mista':oc});
  await h.ctx.gravar('oc',{...oc,situacao:'emitida',_versaoBase:1},'Compra');
  const emitida = h.records.get('oc/oc-mista');
  assert.equal(emitida.osItensNaEmissao[0].os.numero,'Primeira');
  await vincular(h,'sc','p','920','Primeira');
  assert.equal((await h.call({action:'verPublico',tipo:'oc',id:oc.id,t:'incorreto'})).status,403);
  const via=await (await h.call({action:'verPublico',tipo:'oc',id:oc.id,t:oc.tokenPublico})).json();
  assert.deepEqual(via.referenciasOS,{emitida:{numero:'Emitida',cliente:''},
    porItem:[{numero:'920',cliente:'Cliente de teste'}],historicoItens:[{os:{numero:'Primeira',cliente:'Histórico'}}]});
  assert.equal(via.registro.osItensNaEmissao,undefined);
  assert.equal(via.referenciasOS.porItem[0].itens,undefined);
  assert.deepEqual(h.records.get('oc/oc-mista'),emitida);
}
// Troca direta numa ordem antiga conserva o número anteriormente registrado.
{
  const h=preparar({'oc/o':{...ordem,os:{numero:'Antes',cliente:'Cliente anterior'}}});
  await vincular(h,'oc','o','920','Antes');
  await vincular(h,'oc','o','921','920');
  const o=h.records.get('oc/o');
  assert.equal(o.osNaEmissao.numero,'Antes');
  assert.equal(o.os.numero,'921');
}
console.log('Vínculo de O.S., base PCP, auditoria, arquivo, origens, permissões, idempotência e concorrência verificados.');
