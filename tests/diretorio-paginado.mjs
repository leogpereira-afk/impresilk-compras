import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';

const dom = new JSDOM('<body><header></header><main></main></body>',{runScripts:'outside-only',url:'https://ensaio.invalid/'});
const w = dom.window, host = w.document.querySelector('main');
const registro = {
  forn:Array.from({length:123}, (_,i)=>({id:'f'+i,nome:'Fornecedor '+(i+1)})),
  oferta:[{id:'o',materialId:'m',nomeFornecedor:'Tábua especial',codigo:'X177',fornecedorId:'f122'}],
  mat:[{id:'m',nome:'Painel verde'}],
  proj:[{id:'p',fornecedorId:'f122'}],
  oc:[
    {id:'a',fornecedorId:'f0',fornecedor:{nome:'Fornecedor 1'},situacao:'confirmada',totalLiquido:10},
    {id:'b',fornecedorId:'f9',fornecedor:{nome:' Fornecedór  1  '},situacao:'confirmada',totalLiquido:20},
    {id:'c',fornecedor:{nome:'Fornecedor 1'},situacao:'cancelada',totalLiquido:18},
    {id:'d',fornecedorId:'f0',situacao:'rascunho',totalLiquido:99},
  ],
  cot:[{id:'c1',fornecedores:[
    {fornecedorId:'f0',nome:'Fornecedor 1',respondidoEm:'2026-01-02',convidadoEm:'2026-01-01'},
    {fornecedorId:'f9',nome:'Fornecedor 1',escolhido:true},
    {nome:' Fornecedor 10'},
  ]}],
};
w.S={reg:registro,cfg:{},quem:'Teste'};
w.eval(['ui.js','qualificacao.js','acervo.js','compras.js','rede.js'].map(f=>readFileSync(f,'utf8')).join('\n')+'\nwindow.__telas=TELAS;');
w.lista=col=>registro[col]||[];
w.achar=(col,id)=>w.lista(col).find(x=>x.id===id);
w.ehDirecao=()=>true;
w.cabecalho=(_t,_s,acoes)=>{w.document.querySelector('header').innerHTML=acoes};
w.__telas.fornecedores(host,[]);
const $=q=>host.querySelector(q);
const nomes=()=>Array.from(host.querySelectorAll('.forn-linha h3'),x=>x.textContent);
assert.ok(nomes().length>0 && nomes().length<=50);
assert.equal($('.forn-desempenho tbody'),null);
assert.match($('#fornContagem').textContent,/123/);
let todos=nomes();
const proxima=$('.forn-paginacao [data-avancar]');
while(!proxima.disabled && todos.length<=123){proxima.click();todos.push(...nomes())}
assert.deepEqual(todos,registro.forn.map(f=>f.nome));
$('.forn-paginacao [data-voltar]').click();
assert.ok(!nomes().includes('Fornecedor 123'));
const busca=$('#buscaRede');
for(const termo of ['Fornecedor 123','tabua especial','Painel verde','X177']){
  busca.value=termo;
  busca.dispatchEvent(new w.Event('input'));
  assert.deepEqual(nomes(),['Fornecedor 123']);
  assert.match($('.forn-linha').textContent,/1 catálogo/);
  assert.equal($('.forn-linha').getAttribute('href'),'#/fornecedores/f122');
}
busca.value='Não existe';
busca.dispatchEvent(new w.Event('input'));
assert.equal($('#redeSemBusca').hidden,false);
$('#limparBuscaForn').click();
assert.equal(nomes()[0],'Fornecedor 1');
const painel=$('.forn-desempenho');
const leituras={oc:0,cot:0};
w.lista=col=>{if(col in leituras)leituras[col]++;return registro[col]||[];};
painel.open=true;
painel.dispatchEvent(new w.Event('toggle'));
assert.deepEqual(leituras,{oc:1,cot:1});
const resumo=w.notasDeFornecedores(registro.forn);
const individual=registro.forn.map(f=>({f,...w.notaFornecedor(f)}));
assert.equal(JSON.stringify(resumo),JSON.stringify(individual));
assert.equal(resumo[0].desempenho.totalComprado,30);
assert.equal(resumo[0].desempenho.convites,2);
assert.ok(painel.querySelectorAll('tr[data-ficha]').length>0 && painel.querySelectorAll('tr[data-ficha]').length<=50);
let id;
w.irPara=destino=>{id=destino};
painel.querySelector('[data-avancar]').click();
const linha=painel.querySelector('tr[data-ficha]');
linha.click();
assert.equal(id,'fornecedores/'+linha.dataset.ficha);
assert.notEqual(linha.dataset.ficha,'f0');
dom.window.close();
console.log('Diretório com 123 fornecedores, busca por nome, produto e código, limpeza, ordem e desempenho sob demanda aprovados.');
