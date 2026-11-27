import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

const dom = new JSDOM('<!doctype html><body><main></main></body>', {url:'https://compras.test/',runScripts:'outside-only'});
const {window} = dom;
const {document} = window;
const materialA = {id:'material-a',nome:'Material A',unidade:'un'};
const materialB = {id:'material-b',nome:'Material B',unidade:'m',especificacao:'Especificação B'};
const arquivo = {id:'antigo',nome:'Material antigo',unidade:'m',ativo:false};
const solicitante = {idPessoa:'000001',nome:'Pessoa de teste'};
let pessoaConfirmada = null, salvo = null, avisos = [];
let respostaOS = async () => ({ok:true,os:null});
Object.assign(window, {
  S:{cfg:{obras:[{id:'antigo',nome:'Destino antigo',ativa:false},{id:'atual',nome:'Destino atual'}],setores:['Setor de teste']}},
  lista:() => [materialA,materialB,arquivo],
  achar:(tipo,id) => [materialA,materialB,arquivo].find(m => m.id===id) || null,
  podeVer:() => false,
  campoSolicitanteRH:() => '<div>Consulta RH</div>',
  ligarSolicitanteRH:() => {},
  solicitanteRHSelecionado:() => pessoaConfirmada,
  salvar:(colecao,registro) => {assert.equal(colecao,'sc');salvo=registro;},
  historiar:() => [],
  render:() => {},
  api:(action,params) => {assert.equal(action,'buscarOS');return respostaOS(params);}
});
const sources = await Promise.all(['ui.js','rede.js','compras.js'].map(file => readFile(new URL('../'+file,import.meta.url),'utf8')));
window.eval(sources.join('\n'));
window.toast = msg => avisos.push(msg);
window.novaSolicitacaoInterna();
const form=document.querySelector('#fSC');
assert.equal(form.querySelector('[data-campo=obraId]').value,'atual');
assert.equal(form.querySelector('[data-campo=obraId] option[value=antigo]'),null);
const salvar=()=>[...form.closest('.modal').querySelectorAll('button')].find(b=>b.textContent==='Criar solicitação').click();
const itens=()=>[...form.querySelectorAll('#itensSC [data-item]')];
const set=(el,val,event='input')=>{el.value=val;el.dispatchEvent(new window.Event(event,{bubbles:true}));};
const qtd=(row,val)=>set(row.querySelector('[data-i=qtd]'),val);
const escolher=(row,id)=>set(row.querySelector('select'),id,'change');
const mais=()=>form.querySelector('#maisItemSC').click();
const esperar=()=>new Promise(resolve=>setTimeout(resolve,0));
assert.equal(itens().length,1);
assert.equal(itens()[0].querySelector('option[value=antigo]'),null);
assert.equal(itens()[0].querySelector('[data-i=descricao]'),null);
assert.equal(itens()[0].querySelector('[data-i=unid]').readOnly,true);
salvar();assert.equal(salvo,null);assert.match(avisos.at(-1),/RH/);
pessoaConfirmada=solicitante;
escolher(itens()[0],'material-a');qtd(itens()[0],'1');
mais();salvar();assert.equal(salvo,null);assert.match(avisos.at(-1),/item 2/);
escolher(itens()[1],'material-b');qtd(itens()[1],'1,2,3');salvar();assert.equal(salvo,null);assert.match(avisos.at(-1),/quantidade/);
qtd(itens()[1],'1,25');
mais();itens()[2].querySelector('[data-tirar]').click();assert.equal(itens().length,2);
const osCampo=form.querySelector('[data-campo=osNumero]');
set(osCampo,'1');salvar();assert.equal(salvo,null);assert.match(avisos.at(-1),/Buscar O.S./);
let soltar;respostaOS=()=>new Promise(resolve=>{soltar=resolve;});
form.querySelector('#scBuscarOS').click();set(osCampo,'2');soltar({ok:true,os:{numero:'1',cliente:'Origem antiga'}});await esperar();
assert.equal(form.querySelector('#scOsInfo').textContent,'');
salvar();assert.equal(salvo,null);
respostaOS=async()=>({ok:true,os:{numero:'2',cliente:'Cliente fictício',itens:[{descricao:'Produto na O.S.',qtde:3}]}});
form.querySelector('#scBuscarOS').click();await esperar();form.querySelector('#scUsarItens').click();
assert.equal(itens().length,3);assert.equal(itens()[2].querySelector('select').value,'');assert.equal(itens()[2].querySelector('[data-i=qtd]').value,'3');
salvar();assert.equal(salvo,null);escolher(itens()[2],'material-a');
materialA.ativo=false;salvar();assert.equal(salvo,null);materialA.ativo=true;
salvar();assert.equal(salvo.solicitante.idPessoa,'000001');assert.equal(salvo.os.numero,'2');
assert.deepEqual(Array.from(salvo.itens,i=>[i.materialId,i.unid,i.qtd]),[['material-a','un',1],['material-b','m',1.25],['material-a','un',3]]);
assert.equal(new Set(salvo.itens.map(i=>i.id)).size,3);assert.equal(salvo.itens[1].descricao,'Material B — Especificação B');assert.equal(document.querySelector('#fSC'),null);
assert.equal(salvo.versaoSolicitacao,2);
const gravado=salvo;
materialA.ativo=false;
document.querySelector('main').innerHTML='<section id="itensSC"></section>';
window.editarItensSC(gravado);
const edit=document.querySelector('#linhasSC');
assert.equal(edit.querySelector('select').value,materialA.id);
qtd(edit.querySelector('[data-item]'),'4');
document.querySelector('#scMaisItem').click();
document.querySelector('#scSalvarItens').click();
assert.equal(salvo,gravado);
const ultima=edit.querySelector('[data-item]:last-child');
escolher(ultima,materialB.id);qtd(ultima,'2');
document.querySelector('#scSalvarItens').click();
assert.equal(salvo.itens.length,4);
assert.equal(salvo.itens[0].id,gravado.itens[0].id);
assert.equal(salvo.itens[0].qtd,4);
assert.equal(salvo.itens[0].materialId,materialA.id);
assert.equal(salvo.itens[3].materialId,materialB.id);
console.log('Nova solicitação: identidade RH, O.S. conferida sem resposta obsoleta, seleção por ID do produto, unidade, quantidades, inclusão e remoção verificadas.');
dom.window.close();
