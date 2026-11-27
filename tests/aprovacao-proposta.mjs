import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {servidor} from './backend-auditoria.mjs';

const pg = new PGlite();
await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
  create table public.compras_registros(colecao text not null,id text not null,registro jsonb not null,
    atualizado_em timestamptz not null default now(),apagado boolean not null default false,primary key(colecao,id));`);
for (const f of ['0002_dominio','0003_gravacao_concorrente','0004_contexto_compras','0005_aprovar_proposta']) {
  await pg.exec(readFileSync('supabase/migrations/'+f+'.sql','utf8'));
}
await pg.exec('grant select,insert,update,delete on all tables in schema public to service_role; set role service_role;');
const projeto='supabase/functions/compras-nucleo/index.ts';
const sc={id:'s',situacao:'aprovada',itens:[{id:'i',qtd:2,unid:'un'},{id:'j',qtd:1,unid:'m'}]};
const cot={id:'c',situacao:'aberta',scIds:['s'],itens:sc.itens.map(i=>({...i,origemScId:'s',origemScItemId:i.id})),fornecedores:[
  {id:'a',nome:'Fornecedor A',token:'a-token',precos:{i:10},frete:0,respondidoEm:'2026-01-01T00:00:00Z'},
  {id:'b',nome:'Fornecedor B',token:'b-token',precos:{i:30,j:5},frete:1,respondidoEm:'2026-01-01T00:00:00Z'}
]};
const ler=async(col,id)=>(await pg.query('select registro from public.compras_registros where colecao=$1 and id=$2',[col,id])).rows[0]?.registro ?? null;
const consulta=async(sql,args)=>(await pg.query(sql,args)).rows[0].data;
const rpc=async(nome,p)=>{
  if(nome==='compras_ler_contexto') return {data:await consulta('select public.compras_ler_contexto() as data')};
  if(nome==='compras_aprovar_proposta') return {data:await consulta('select public.compras_aprovar_proposta($1,$2,$3,$4) as data',[p.p_contexto_hash,p.p_cot,p.p_oc,JSON.stringify(p.p_scs)])};
  if(nome==='compras_gravar_se_atual') return {data:await consulta('select public.compras_gravar_se_atual($1,$2,$3,$4) as data',[p.p_colecao,p.p_id,p.p_esperado,p.p_novo])};
  throw Error('RPC não esperada '+nome);
};
const body=(c,f='a')=>({action:'aprovarProposta',id:c.id,fornecedorId:f,motivo:'Entrega compatível',revisao:{
  itens:c.itens,fornecedores:c.fornecedores.map(({token,...proposta})=>proposta)
}});
const responder={action:'responderCotacao',id:'c',t:'a-token',precos:{i:20},frete:5};
async function preparar(perfil='escritorio'){
  await pg.exec('delete from public.compras_registros; delete from public.compras_seq; delete from public.compras_seq_idx;');
  for (const [col,r] of [['sc',sc],['cot',cot]]) await pg.query('insert into public.compras_registros(colecao,id,registro) values($1,$2,$3)',[col,r.id,r]);
  const h=servidor(projeto,{},perfil);h.ctx.lerUm=ler;h.ctx.db.rpc=rpc;return h;
}
let n=0;
async function teste(nome,fn){await fn();console.log('✓ '+nome);n++;}
await teste('Fornecedor muda o preço após a leitura e antes da transação: nenhum documento parcial',async()=>{
  const h=await preparar();let primeira=true;
  h.ctx.db.rpc=async(nome,p)=>{
    if(nome==='compras_aprovar_proposta' && primeira){primeira=false;assert.equal((await h.call(responder)).status,200);}
    return rpc(nome,p);
  };
  let r=await h.call(body(cot));
  assert.equal(r.status,409);assert.match((await r.json()).error,/mudou/);
  assert.equal(await ler('oc','cot-c'),null);assert.equal((await ler('cot','c')).situacao,'aberta');
  assert.deepEqual(await ler('sc','s'),sc);assert.equal(await consulta('select count(*)::int as data from compras_seq_idx'),0);
  const atual=await ler('cot','c');r=await h.call(body(atual));assert.equal(r.status,200);
  const oc=await ler('oc','cot-c'),fim=await ler('cot','c'),pedido=await ler('sc','s');
  assert.equal(oc.totalLiquido,45);assert.equal(oc.total,40);assert.equal(oc.frete,5);assert.equal(oc.itens[0].preco,20);
  assert.equal(oc.itens[0].qtd,2);assert.equal(oc.itens[0].origemScId,'s');assert.equal(oc.itens[0].unid,'un');
  assert.equal(fim.situacao,'aprovada');assert.deepEqual(fim.itensPendentes,['j']);assert.equal(fim.ocId,oc.id);
  assert.deepEqual(pedido.ocIds,[oc.id]);assert.equal(pedido.situacao,'em_compra');
  const retry=await h.call(body(atual));assert.equal((await retry.json()).jaAprovada,true);
  assert.deepEqual(await ler('cot','c'),fim);assert.deepEqual(await ler('sc','s'),pedido);
  assert.equal(await consulta('select n::int as data from compras_seq where colecao=\'oc\''),1);
  assert.equal((await h.call(responder)).status,400);
});
await teste('Aprovações simultâneas de fornecedores diferentes têm exatamente um vencedor',async()=>{
  const h=await preparar();const rr=await Promise.all(['a','b'].map(f=>h.call(body(cot,f))));
  assert.deepEqual(rr.map(r=>r.status).sort(),[200,409]);const c=await ler('cot','c'),oc=await ler('oc','cot-c');
  const f=c.fornecedores.find(f=>f.escolhido);assert.equal(oc.fornecedor.nome,f.nome);
  assert.equal(oc.totalLiquido,oc.itens.reduce((s,i)=>s+i.qtd*f.precos[i.id],f.frete));
});
await teste('Comprador com fila antiga não cria uma ordem ou aprova isoladamente; solicitante não aprova',async()=>{
  const h=await preparar();
  const antigo=await (await h.call({action:'salvarLote',itens:[{colecao:'oc',registro:{id:'cot-c',cotacaoId:'c',itens:cot.itens}},
    {colecao:'cot',registro:{...cot,situacao:'aprovada',ocId:'cot-c'}},
    {colecao:'sc',registro:{...sc,situacao:'em_compra',ocIds:['cot-c'],historico:[{id:'h',o_que:'Compra confirmada'}]}}]})).json();
  assert.equal(antigo.recusados.length,3);assert.equal(await ler('oc','cot-c'),null);assert.deepEqual(await ler('sc','s'),sc);
  const obra=await preparar('obra');assert.equal((await obra.call(body(cot))).status,403);
  assert.equal((await ler('cot','c')).situacao,'aberta');
});
await teste('Falha após numerar e inserir a OC desfaz cotação, numeração e vínculos no PostgreSQL',async()=>{
  await preparar();const h=await rpc('compras_ler_contexto');
  await assert.rejects(()=>rpc('compras_aprovar_proposta',{p_contexto_hash:h.data.hash,
    p_cot:{...cot,situacao:'aprovada',ocId:'cot-c'},p_oc:{id:'cot-c',cotacaoId:'c',situacao:'rascunho'},p_scs:[{id:'inexistente'}]}),/Solicitação indisponível/);
  assert.deepEqual(await ler('cot','c'),cot);assert.equal(await ler('oc','cot-c'),null);
  assert.equal(await consulta('select count(*)::int as data from compras_seq'),0);
  assert.equal(await consulta('select count(*)::int as data from compras_seq_idx'),0);
});
await teste('RPC privada sem permissão para usuários comuns',async()=>{
  await pg.exec('reset role');
  for(const papel of ['anon','authenticated']){
    assert.equal(await consulta("select has_function_privilege($1,'public.compras_aprovar_proposta(text,jsonb,jsonb,jsonb)','execute') as data",[papel]),false);
  }
});
await pg.close();
console.log(n+' verificações de aprovação transacional passaram.');
