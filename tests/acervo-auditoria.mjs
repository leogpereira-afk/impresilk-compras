import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { JSDOM } = createRequire(import.meta.url)('jsdom');
const dom = new JSDOM('<body><main></main></body>', { runScripts:'outside-only',url:'https://test.invalid/' });
const w = dom.window;
w.eval(readFileSync('ui.js','utf8')+'\n'+readFileSync('acervo.js','utf8'));
let modal, uploads, salvos, falhar;
w.abrirModal = opts => { const fundo=w.document.createElement('div'); fundo.innerHTML=opts.corpo+'<footer><button>Salvar</button></footer>';w.document.body.appendChild(fundo);modal={opts,fundo};return fundo; };
w.toast=()=>{};w.render=()=>{};w.fecharEste=f=>f.remove();
w.subirArquivos=async ([file]) => { uploads.push(file.name);return [{id:'arquivo-'+file.name}]; };
w.salvar=(_c,r)=>{if(falhar){falhar=false;throw new Error('sem espaço');}salvos.push(r);return r;};
function iniciar(){uploads=[];salvos=[];falhar=true;w.formularioTreinamento();modal.fundo.querySelector('[data-campo=nome]').value='Instalação';}
function arquivo(nome){Object.defineProperty(modal.fundo.querySelector('#treinArq'),'files',{configurable:true,value:nome?[new w.File(['conteúdo '+nome],nome,{type:'application/pdf'})]:[]});}
async function salvar(){await modal.opts.acoes.find(a=>a.texto==='Salvar').aoClicar(modal.fundo);}
let checks=0;
for(const [nome,teste] of [
 ['Retentativa do mesmo arquivo não reenvia upload concluído',async()=>{iniciar();arquivo('A.pdf');await salvar();await salvar();assert.deepEqual(uploads,['A.pdf']);assert.equal(salvos[0].arquivoId,'arquivo-A.pdf');}],
 ['Trocar arquivo após falha grava o conteúdo e o nome novos',async()=>{iniciar();arquivo('A.pdf');await salvar();arquivo('B.pdf');await salvar();assert.deepEqual(uploads,['A.pdf','B.pdf']);assert.equal(salvos[0].arquivoId,'arquivo-B.pdf');assert.equal(salvos[0].arquivoNome,'B.pdf');}],
 ['Remover arquivo e usar link não mantém anexo anterior',async()=>{iniciar();arquivo('A.pdf');await salvar();arquivo(null);modal.fundo.querySelector('[data-campo=link]').value='https://example.test/video';await salvar();assert.equal(salvos[0].arquivoId,'');assert.equal(salvos[0].arquivoNome,'');}]
]){await teste();checks++;console.log('✓ '+nome);}
console.log(`${checks} verificações de identidade de anexos passaram`);

w.obras=()=>[{id:'oficina',nome:'Oficina'}];w.cfgLista=()=>['Geral'];w.opcoesRede=()=>[];w.nomeObra=()=> 'Oficina';
const arquivoTeste=nome=>new w.File(['conteúdo '+nome],nome,{type:'application/pdf'});
const avisos=[];w.toast=(msg,tipo)=>avisos.push({msg,tipo});
const envioCatalogo=()=>modal.opts.acoes.find(a=>a.texto==='Enviar').aoClicar(modal.fundo);
const fichas=[];let falhaNoSegundo=true, falhaEmArquivo=true;uploads=[];
w.subirArquivos=async(files,feito)=>{
  const metas=[];
  for(const file of files){
    uploads.push(file.name);
    if(file.name==='C.pdf' && falhaEmArquivo){falhaEmArquivo=false;continue;}
    const meta={id:'anexo-'+file.name};
    if(feito)await feito(meta,file);
    metas.push(meta);
  }
  return metas;
};
w.salvar=(c,r)=>{
  if(r.arquivoNome==='B.pdf' && falhaNoSegundo){falhaNoSegundo=false;throw new Error('sem espaço');}
  fichas.push({c,r});return {...r,_pendente:true};
};
w.formularioCatalogo(['A.pdf','B.pdf','C.pdf'].map(arquivoTeste));
const descricao=modal.fundo.querySelector('[data-campo=descricao]');descricao.value='Linha de teste';
await envioCatalogo();
assert.equal(modal.fundo.isConnected,true);
assert.equal(descricao.value,'Linha de teste');
assert.match(modal.fundo.querySelector('[role=alert]').textContent,/1 de 3.*sem espaço/);
assert.equal(avisos.filter(a=>a.tipo==='bom').length,0);
assert.deepEqual(fichas.map(x=>x.r.arquivoNome),['A.pdf']);
await Promise.all([envioCatalogo(),envioCatalogo()]);
assert.equal(modal.fundo.isConnected,false);
assert.deepEqual(uploads,['A.pdf','B.pdf','C.pdf','C.pdf']);
assert.deepEqual(fichas.map(x=>x.r.arquivoNome),['A.pdf','B.pdf','C.pdf']);
assert.equal(avisos.filter(a=>a.tipo==='bom').length,1);

for (const troca of [false,true]) {
  w.editarDocumento(null);
  const campo=modal.fundo.querySelector('[data-campo=nome]');campo.value='Manual de teste';
  const input=modal.fundo.querySelector('#docArq');
  const selecionar=nome=>Object.defineProperty(input,'files',{configurable:true,value:[arquivoTeste(nome)]});
  selecionar('Manual.pdf');let primeira=true;uploads=[];
  const gravacoes=[];
  w.salvar=(_c,r)=>{if(primeira){primeira=false;throw new Error('fila indisponível');}gravacoes.push(r);return r;};
  await salvar();
  assert.equal(modal.fundo.isConnected,true);assert.equal(campo.value,'Manual de teste');
  assert.match(modal.fundo.querySelector('[role=alert]').textContent,/fila indisponível/);
  if(troca)selecionar('Novo.pdf');
  await salvar();
  assert.deepEqual(uploads,troca?['Manual.pdf','Novo.pdf']:['Manual.pdf']);
  assert.equal(gravacoes.length,1);assert.equal(gravacoes[0].arquivoNome,troca?'Novo.pdf':'Manual.pdf');
  assert.equal(modal.fundo.isConnected,false);
}
dom.window.close();
console.log('Falha de upload, retentativa em lote, duplo clique e preservação do manual testados.');
