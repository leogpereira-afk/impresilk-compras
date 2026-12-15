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
