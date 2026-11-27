import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {servidor} from './backend-auditoria.mjs';
import {conectarCadastros,fichaTeste,produtoTeste} from './solicitante-rh-fixture.mjs';

const fonte = 'supabase/functions/compras-nucleo/index.ts';
const pedido = {id:'sc-nova',versaoSolicitacao:2,situacao:'nova',itens:[{id:'i1',materialId:'mat-a',descricao:'desatualizado',unid:'un',qtd:2}],solicitante:{idPessoa:'000001',nome:'nome digitado',contato:'ramal interno'}};
function ambiente(pessoas,materiais,registros) {
  const h = servidor(fonte,registros,'obra');
  Object.assign(h,conectarCadastros(h,pessoas,materiais));
  h.salvar = (sc=pedido) => h.call({action:'salvarLote',itens:[{colecao:'sc',registro:sc}]}).then(r=>r.json());
  h.consultar = (filtro={}) => h.call({action:'buscarSolicitanteRH',...filtro}).then(r=>r.json());
  return h;
}
const pessoaEsperada = {idPessoa:fichaTeste.idPessoa,nome:fichaTeste.nome};
{
  const h = ambiente([{...fichaTeste,bloqueio:false}]);
  assert.deepEqual((await h.consultar()).pessoa,pessoaEsperada);
  assert.deepEqual((await h.consultar({idPessoa:'000001'})).pessoa,pessoaEsperada);
  assert.match((await h.consultar({idPessoa:'1'})).error,/seis dígitos/);
  assert.equal((await h.consultar({idPessoa:'000002'})).pessoa,null);
  const ok = await h.salvar();
  assert.equal(ok.recusados.length,0);
  const sc = h.records.get('sc/sc-nova');
  assert.deepEqual(sc.solicitante,{...pessoaEsperada,contato:'ramal interno'});
  assert.equal(sc.itens[0].descricao,'Material A — Linha A · Linha B');
  assert.equal(sc.criadoPor,'Obra');
  h.ctx.identificarPorCracha=async()=>null;
  assert.equal((await h.call({action:'buscarSolicitanteRH',idPessoa:'000001'})).status,401);
}
for (const pessoas of [[], [{...fichaTeste,apagado:true}], [{...fichaTeste,desligamento:'2020-01-02'}], [{...fichaTeste,bloqueio:'id-de-outra-pessoa'}], [{...fichaTeste,bloqueio:true}], [{...fichaTeste,status:'inativo'}], [{...fichaTeste,desligamento:'2999-01-01'}], [fichaTeste,{...fichaTeste,apelido:'outro'}]]) {
  const h = ambiente(pessoas);
  assert.equal((await h.consultar()).pessoa,null);
  assert.equal((await h.consultar({idPessoa:'000001'})).pessoa,null);
  const r=await h.salvar();
  assert.match(r.recusados[0].motivo,/ID do solicitante/);
  assert.equal(h.records.size,0);
}
{
  const h=ambiente();
  assert.match((await h.salvar({...pedido,solicitante:{nome:'Outro autor'}})).recusados[0].motivo,/ID de seis dígitos/);
  assert.equal((await h.salvar()).salvos.length,1);
  h.erros.add('registros'); h.erros.add('compras_registros');
  // Reenvio, mudança de quantidade e produto arquivado preservam descrição e ID.
  const salvo=h.records.get('sc/sc-nova');
  const r=await h.salvar({...salvo,itens:[{...salvo.itens[0],descricao:'editada',qtd:5}],solicitante:{nome:'Outro nome'}});
  assert.equal(r.salvos.length,1);
  const atualizado=h.records.get('sc/sc-nova');
  assert.equal(atualizado.itens[0].descricao,salvo.itens[0].descricao);
  assert.equal(atualizado.itens[0].qtd,5);
  assert.deepEqual(atualizado.solicitante,{...pessoaEsperada,contato:'ramal interno'});
  h.erros.clear();
  const novoItem={...salvo.itens[0],id:'i2',materialId:'inventado'};
  assert.match((await h.salvar({...atualizado,itens:[...atualizado.itens,novoItem]})).recusados[0].motivo,/produto do item 2/);
  assert.match((await h.salvar({...atualizado,itens:[{...atualizado.itens[0],unid:'kg'}]})).recusados[0].motivo,/unidade/);
}
for(const materiais of [[],[{...produtoTeste,ativo:false}],[{...produtoTeste,apagado:true}],[{...produtoTeste,unidade:'kg'}]]){
  const h=ambiente(undefined,materiais);
  assert.equal((await h.salvar()).salvos.length,0);
  assert.equal(h.records.size,0);
}
{
  const h=ambiente();
  for(const itens of [[],[{id:'i1',descricao:produtoTeste.nome,qtd:1,unid:'un'}],[{...pedido.itens[0],qtd:0}]]){
    assert.equal((await h.salvar({...pedido,itens})).salvos.length,0);
  }
  h.erros.add('registros');
  const indisponivel=await h.call({action:'salvarLote',itens:[{colecao:'sc',registro:pedido}]});
  assert.equal(indisponivel.status,500);
  assert.equal(h.records.size,0);
}
{
  const h=ambiente();
  const {versaoSolicitacao,...base}=pedido;
  const legado={...base,id:'antiga',solicitante:{nome:'Outro autor'},itens:[{id:'i1',descricao:'Texto livre',qtd:1,unid:'un'}]};
  assert.equal((await h.salvar(legado)).salvos.length,1);
  assert.deepEqual(h.records.get('sc/antiga').solicitante,legado.solicitante);
  assert.equal(h.records.get('sc/antiga').itens[0].materialId,undefined);
  assert.equal(h.consultas.length,0);
  h.ctx.identificarPorCracha=async()=>null;
  const r=await h.call({action:'novaSolicitacao',registro:pedido});
  assert.equal(r.status,200);
  const sc=[...h.records.values()].find(s=>s.origem === 'link público');
  assert.equal(sc.solicitante.idPessoa,undefined);
  assert.equal(sc.itens[0].materialId,undefined);
}
{
  const dom=new JSDOM('<body><form></form></body>',{runScripts:'outside-only',url:'https://compras.test/'});
  const w=dom.window, form=w.document.querySelector('form');
  const pendencias = [];
  w.api=(action,param)=>new Promise(resolve => pendencias.push({action,param,resolve}));
  w.lista=()=>[{solicitante:pessoaEsperada}];
  w.eval(await readFile(new URL('../rh-solicitante.js',import.meta.url),'utf8'));
  form.innerHTML=w.campoSolicitanteRH();
  w.ligarSolicitanteRH(form);
  const input=form.querySelector('input');
  function escrever(id) {input.value=id; input.dispatchEvent(new w.Event('input'));}
  const esperar = () => new Promise(resolve=>setImmediate(resolve));
  escrever('000002');
  pendencias[1].resolve({pessoa:{idPessoa:'000002',nome:'Colega'}});
  await esperar(); pendencias[0].resolve({pessoa:pessoaEsperada}); await esperar();
  assert.equal(w.solicitanteRHSelecionado(form).nome,'Colega');
  escrever('0000'); assert.equal(w.solicitanteRHSelecionado(form),null);
  Object.defineProperty(w.navigator,'onLine',{value:false});
  escrever('000001'); assert.equal(w.solicitanteRHSelecionado(form).nome,fichaTeste.nome);
  escrever('000002'); assert.equal(w.solicitanteRHSelecionado(form),null);
  dom.window.close();
}
// A lista de solicitações e os demais aparelhos leem a situação persistida
// no snapshot. Uma OC legada pode estar ligada apenas por sc.ocIds.
{
  const sc = {id:'sc',situacao:'em_compra',ocIds:['ordem'],itens:[{id:'item',qtd:2,unid:'un'}]};
  const oc = {id:'ordem',situacao:'confirmada',itens:[{id:'item',qtd:2,unid:'un',preco:1}]};
  const dados={'sc/sc':sc,'oc/ordem':oc};
  const h=servidor(fonte,dados);
  const rec=await h.call({action:'salvarLote',itens:[{colecao:'oc',registro:{id:'ordem',_operacao:'recebimento',
    recebimentos:[{id:'receb',itens:[{itemId:'item',qtd:2}]}]}}]});
  assert.equal((await rec.json()).salvos.length,1);
  assert.equal(h.records.get('sc/sc').situacao,'atendida');
  const snap=await (await h.call({action:'snapshot'})).json();
  assert.equal(snap.registros.find(r=>r._col==='sc' && r.id==='sc').situacao,'atendida');
  const lixeira=servidor(fonte,dados);
  assert.equal((await lixeira.call({action:'apagar',colecao:'oc',id:'ordem'})).status,200);
  assert.equal(lixeira.records.get('sc/sc').situacao,'aprovada');
  assert.equal((await lixeira.call({action:'restaurarItem',colecao:'oc',id:'ordem'})).status,200);
  assert.equal(lixeira.records.get('sc/sc').situacao,'em_compra');
  const outra=servidor(fonte,{...dados,'sc/sc':{...sc,situacao:'aprovada'},'sc/dona':{...sc,id:'dona',ocIds:[]},
    'oc/ordem':{...oc,scIds:['dona']}});
  await outra.ctx.gravar('oc',{...oc,_operacao:'recebimento',recebimentos:[{id:'r',itens:[{itemId:'item',qtd:2}]}]},'Equipe');
  assert.equal(outra.records.get('sc/sc').situacao,'aprovada');
  assert.equal(outra.records.get('sc/dona').situacao,'atendida');
}
console.log('Solicitante RH e catálogo conferidos no servidor e no formulário.');
