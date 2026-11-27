import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {servidor} from './backend-auditoria.mjs';

const pg=new PGlite();
await pg.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create table compras_registros(colecao text not null,id text not null,registro jsonb not null,
atualizado_em timestamptz not null default now(),apagado boolean not null default false,primary key(colecao,id));`);
for(const nome of ['0002_dominio','0006_restaurar_backup'])await pg.exec(readFileSync('supabase/migrations/'+nome+'.sql','utf8'));
await pg.exec('grant select,insert,update,delete on all tables in schema public to service_role; set role service_role');
const h=servidor('supabase/functions/compras-nucleo/index.ts');
const valor=async(sql,args)=>(await pg.query(sql,args)).rows[0]?.v;
h.ctx.db.rpc=async(nome,p)=>{
  assert.equal(nome,'compras_restaurar_backup');
  try {return {data:await valor('select compras_restaurar_backup($1,$2,$3) as v',[JSON.stringify(p.p_registros),p.p_cfg,p.p_sequencias])};}
  catch(e){return {error:{message:e.message}};}
};
h.ctx.lerCfgBruta=async()=>await valor('select config as v from compras_cfg')||{};
h.ctx.lerNumeracao=async()=>Object.fromEntries((await pg.query('select colecao,n from compras_seq')).rows.map(r=>['ultimo_'+r.colecao,{n:Number(r.n)}]));
h.ctx.lerTudo=async()=>(await pg.query("select registro || jsonb_build_object('_col',colecao) as r from compras_registros")).rows.map(r=>r.r);
const r={id:'ordem-teste',numero:3,codigo:'OC-0003',anexos:[{id:'arquivo-ficticio'}],situacao:'entregue'};
await pg.query("insert into compras_registros(colecao,id,registro) values('oc',$1,$2)",[r.id,r]);
await pg.query("insert into compras_cfg(id,config) values(true,$1)",[{empresa:{nome:'Empresa fictícia do ensaio'},unidades:['chapa'],senhaHash:'valor-ficticio',usuarios:[{nome:'Teste',hash:'hash-ficticio'}]}]);
await pg.exec("insert into compras_seq values('oc',18)");
const backup=await(await h.call({action:'backup'})).json();
assert.equal(backup.ok,true);assert.equal(backup.seq.ultimo_oc.n,18);
assert.equal(backup.cfg.senhaHash,undefined);assert.equal(backup.cfg.usuarios[0].hash,undefined);assert.equal(backup.registros.length,1);
assert.deepEqual(backup.registros[0].anexos,[{id:'arquivo-ficticio'}]);
await pg.exec('delete from compras_cfg;delete from compras_seq;delete from compras_registros;');
const recuperar=async(b)=>{const res=await h.call({...b,action:'restaurar'});return {status:res.status,body:await res.json()};};
let res=await recuperar(backup);assert.equal(res.status,200);assert.equal(res.body.restaurados,1);
assert.equal((await h.ctx.lerCfgBruta()).empresa.nome,'Empresa fictícia do ensaio');assert.equal((await h.ctx.lerCfgBruta()).usuarios,undefined);
assert.equal(await valor("select reg_id as v from compras_seq_idx where colecao='oc' and numero=3"),r.id);
assert.equal(Number(await valor("select compras_proximo_numero('oc') as v")),19);
console.log('✓ Base vazia recuperou registro, configurações públicas, referência do anexo, sequência reservada e índice.');
await pg.query("update compras_registros set registro=registro || $1 where id=$2",[{observacao:'Trabalho posterior'},r.id]);
await pg.query("update compras_cfg set config=$1",[{empresa:{nome:'Valor posterior'},senhaHash:'outro-ficticio',usuarios:[{nome:'Equipe posterior',hash:'hash-posterior'}]}]);
res=await recuperar({...backup,cfg:{...backup.cfg,senhaHash:'substituicao',usuarios:[],chaveDeIntegracao:'substituicao'}});
assert.deepEqual(res.body,{ok:true,restaurados:0,preservados:1});
assert.equal(await valor("select registro->>'observacao' as v from compras_registros where id=$1",[r.id]),'Trabalho posterior');
const cfg=await h.ctx.lerCfgBruta();
assert.equal(cfg.empresa.nome,'Valor posterior');assert.equal(cfg.senhaHash,'outro-ficticio');assert.equal(cfg.usuarios[0].hash,'hash-posterior');
assert.equal(cfg.chaveDeIntegracao,undefined);assert.deepEqual(cfg.unidades,['chapa']);
assert.equal((await h.ctx.lerNumeracao()).ultimo_oc.n,19);
console.log('✓ Repetição preservou documento, configuração posterior, acessos, segredo e numeração mais alta.');
const duplicado={...backup,registros:[{_col:'sc',id:'solicitacao-transitoria'},{...backup.registros[0],id:'outro-teste'}]};
res=await recuperar(duplicado);assert(res.status>=400);
assert.equal(await valor("select count(*)::int as v from compras_registros where id='solicitacao-transitoria'"),0);
assert.equal(Number(await valor("select n as v from compras_seq where colecao='oc'")),19);
console.log('✓ Um código em conflito reverteu o lote inteiro.');
for(const papel of ['anon','authenticated'])assert.equal(await valor("select has_function_privilege($1,'compras_restaurar_backup(jsonb,jsonb,jsonb)','execute') as v",[papel]),false);
await pg.close();
console.log('Recuperação lógica verificada com dados fictícios em PostgreSQL efêmero.');
