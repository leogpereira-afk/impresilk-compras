import assert from 'node:assert/strict';
import { servidor } from './backend-auditoria.mjs';

const nucleo = 'supabase/functions/compras-nucleo/index.ts';
const item = { id: 'p1', unid: 'un', qtd: 10 };
const sc = { id: 's1', situacao: 'aprovada', itens: [item] };
const linha = { ...item, origemScId: sc.id, origemScItemId: item.id };
const cot = { id: 'q1', situacao: 'aberta', scIds: [sc.id], itens: [linha], fornecedores: [] };
const oc = { id: 'o1', situacao: 'confirmada', itens: [{ ...linha, preco: 10 }], recebimentos: [] };
const lixeira = (h, colecao, id) => h.call({ action: 'apagar', colecao, id });
for (const [tipo, doc] of [['oc', oc], ['cot', cot]]) {
  const h = servidor(nucleo, { 'sc/s1': sc, [tipo + '/' + doc.id]: doc });
  assert.equal((await lixeira(h, 'sc', sc.id)).status, 400);
  await assert.rejects(h.ctx.gravar('sc', { ...sc, situacao: 'recusada' }, 'Compras'), /em aberto/);
  assert.equal(h.records.get('sc/s1').apagadoEm, undefined);
}
const fechado = servidor(nucleo, { 'sc/s1': sc, 'cot/q1': { ...cot, situacao: 'cancelada' } });
assert.equal((await lixeira(fechado, 'sc', sc.id)).status, 200);
await assert.rejects(fechado.ctx.gravar('cot', { ...cot, id: 'q2' }, 'Compras'), /origem não está ativa/);
await assert.rejects(fechado.ctx.gravar('sc', sc, 'Compras'), /lixeira/);
const aprovado = { ...cot, situacao: 'aprovada', ocId: oc.id };
const h = servidor(nucleo, { 'sc/s1': sc, 'cot/q1': aprovado, 'oc/o1': { ...oc, cotacaoId: cot.id } });
assert.equal((await lixeira(h, 'oc', oc.id)).status, 400);
assert.equal((await lixeira(h, 'cot', cot.id)).status, 400);
await assert.rejects(h.ctx.gravar('cot', { ...cot, situacao: 'cancelada' }, 'Compras'), /ordem|aprovada|escolhida/i);
const restored = servidor(nucleo, { 'sc/s1': { ...sc, apagadoEm: '2025-01-01' }, 'oc/o1': oc });
const baixa = { id: oc.id, _operacao: 'recebimento', recebimentos: [{ id: 'r1', itens: [{ itemId: item.id, qtd: 4 }] }] };
await assert.rejects(restored.ctx.gravar('oc', baixa, 'Compras'), /origem/);
assert.equal((await restored.call({ action: 'restaurarItem', colecao: 'sc', id: sc.id })).status, 200);
assert.equal((await restored.ctx.gravar('oc', baixa, 'Compras')).situacao, 'parcial');
const semPar = servidor(nucleo, { 'sc/s1': sc, 'cot/q1': cot });
await assert.rejects(semPar.ctx.gravar('cot', { ...cot, itens: [...cot.itens, { ...linha, id: 'removido', origemScItemId: 'removido' }] }, 'Compras'), /origem/);
console.log('Origem restaurada permite a baixa e os vínculos em uso resistem a alterações de outros aparelhos.');
