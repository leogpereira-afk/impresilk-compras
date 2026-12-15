import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const eventos={},nomes=new Set(['brief-shell-v64','dre-shell-v152','compras-shell-v34','compras-shell-v35','do-usuario']);
const origem='https://teste.local/impresilk-compras/';
const contexto={URL,self:{location:new URL(origem+'sw.js'),addEventListener:(n,f)=>eventos[n]=f,clients:{claim(){}}},
 caches:{keys:async()=>[...nomes],delete:async n=>nomes.delete(n),
 open:async n=>({match:async r=>n==='compras-shell-v35'&&r.url===origem+'app.js'?'próprio':null})}};
vm.runInNewContext(readFileSync('sw.js','utf8'),vm.createContext(contexto));
let fim;
eventos.activate({waitUntil:p=>fim=p});await fim;
assert.deepEqual([...nomes],['brief-shell-v64','dre-shell-v152','compras-shell-v35','do-usuario']);
const obter=async(url,method='GET')=>{
 let resposta;
 eventos.fetch({request:{url,method},respondWith:r=>resposta=r});return resposta;
};
assert.equal(await obter(origem+'app.js'),'próprio');
for(const url of ['https://outro.local/app.js',origem+'arquivo-privado',origem+'app.js?controle=1',origem+'../impresilk-dre/app.js']){
 assert.equal(await obter(url),undefined);
}
assert.equal(await obter(origem+'app.js','POST'),undefined);
console.log('✓ O cache é exclusivo de Compras e atende apenas os arquivos públicos do pacote');

// Teste o instalador real com CacheStorage e rede simulados. O navegador
// implementa a atomicidade de addAll; não aceitar escritas avulsas.
async function instalar(cenario) {
 const sw=readFileSync('sw.js','utf8');
 const arquivos=Array.from(sw.match(/const ARQUIVOS = \[([\s\S]+?)\];/)[1].matchAll(/'([^']+)'/g),m=>m[1]);
 const hash='sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
 const integridade=Object.fromEntries(arquivos.map(f=>[f,hash]));
 const assinado=cenario!=='desenvolvimento';
 const verificar=assinado&&cenario!=='sem-sri';
 const fonte=assinado?sw.replace('const INTEGRIDADE = {};','const INTEGRIDADE = '+JSON.stringify(integridade)+';'):sw;
 const lotes=[],sondas=[];
 let instalarEvento,ativou=false,gravou=false;
 class Pedido extends Request {
  constructor(req,op){super(typeof req==='string'?new URL(req,origem):req,op);}
 }
 function PedidoSemSri(req,op){return new Pedido(req,op);}
 const cache={
  async addAll(pedidos){
   lotes.push(pedidos);
   assert.equal(pedidos.length,arquivos.length);
   assert.ok(pedidos.every(p=>p.integrity===(verificar?hash:'')));
   if(cenario==='quota')throw new DOMException('Esgotado','QuotaExceededError');
   if(cenario==='corrompido'||(cenario==='divergente'&&lotes.length===1))throw new TypeError('integridade');
   gravou=true;
  },
  put(){assert.fail('não pode gravar parte do pacote');}
 };
 vm.runInNewContext(fonte,{URL,Request:cenario==='sem-sri'?PedidoSemSri:Pedido,caches:{open:async()=>cache},
  self:{location:new URL(origem+'sw.js'),addEventListener(n,f){if(n==='install')instalarEvento=f;},skipWaiting(){ativou=true;}},
  async fetch(pedido){
   sondas.push(pedido);
   if((cenario==='divergente'||cenario==='corrompido')&&pedido.url.endsWith('/app.js'))throw new TypeError('arquivo antigo');
   return {ok:true,status:200,redirected:false};
  }
 });
 let tarefa;instalarEvento({waitUntil:p=>tarefa=p});
 if(cenario==='quota'||cenario==='corrompido'){
  await assert.rejects(tarefa,cenario==='quota'?/Esgotado/:/integridade/);
  assert.ok(!ativou&&!gravou);
 } else {
  await tarefa;
  assert.ok(ativou&&gravou);
 }
 const repetir=cenario==='corrompido'||cenario==='divergente';
 assert.equal(lotes.length,repetir?2:1);
 assert.ok(lotes[0].every(p=>p.cache===(verificar?'force-cache':'reload')));
 assert.equal(sondas.length,repetir?arquivos.length:0);
 if(repetir){
  assert.ok(sondas.every(p=>p.mode==='same-origin'&&p.cache==='only-if-cached'&&p.integrity===hash));
  assert.ok(lotes[1].every(p=>p.cache===(p.url.endsWith('/app.js')?'reload':'force-cache')));
 }
}
for(const caso of ['integro','desenvolvimento','sem-sri','quota','divergente','corrompido'])await instalar(caso);
console.log('✓ Lote único, falta de espaço, integridade e recuperação seletiva');
