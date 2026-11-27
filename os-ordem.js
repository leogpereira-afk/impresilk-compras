// A referência vigente é calculada por material. O retrato da OC acompanha a
// segunda via como histórico. Nenhuma descrição livre identifica uma O.S.
export function referenciaCurta(os) {
  const numero = String(os?.numero ?? '').trim();
  return numero ? { numero, cliente: String(os.cliente || '').trim() } : null;
}

export function origensDocumento(tipo, doc, cotacoes, solicitacoes) {
  const scIds = new Set();
  const incluir = d => {
    for (const id of [...(d.scIds || []), ...(d.itens || []).map(i => i.origemScId)]) if (id) scIds.add(id);
  };
  incluir(doc);
  const cotIds = new Set(), familia = [];
  const fila = tipo === 'cot' ? [doc.id] : [doc.cotacaoId, ...cotacoes.filter(c => !c.apagadoEm && c.ocId === doc.id && doc.id).map(c => c.id)];
  while (fila.length) {
    const id = fila.pop();
    if (!id || cotIds.has(id)) continue;
    cotIds.add(id);
    const c = tipo === 'cot' && doc.id === id ? doc : cotacoes.find(c => c.id === id);
    if (c && !c.apagadoEm) {
      familia.push(c);
      incluir(c);
      fila.push(c.cotacaoOrigemId);
    }
  }
  for (const s of solicitacoes) {
    if ((tipo === 'oc' && doc.id && s.ocIds?.includes(doc.id)) || s.cotIds?.some(id => cotIds.has(id))) scIds.add(s.id);
  }
  return { scIds, familia };
}

export function referenciasOrdem(oc, cotacoes, solicitacoes) {
  const { scIds, familia } = origensDocumento('oc', oc, cotacoes, solicitacoes);
  const origem = new Map(solicitacoes.filter(s => !s.apagadoEm && scIds.has(s.id)).map(s => [s.id, s]));
  const direta = referenciaCurta(oc.os);
  const daOrigem = id => {
    const sc = origem.get(id);
    return sc ? referenciaCurta(sc.os) : null;
  };
  const itensOrdem = oc.itens || [];
  const idsLegados = new Set([...origem.values()].flatMap(sc => (sc.itens || []).map(i => i.id).filter(Boolean)));
  const temOrigemPorItem = itensOrdem.some(i => i.origemScId || i.origemScItemId || (i.id && idsLegados.has(i.id)));
  const porItem = itensOrdem.map(i => {
    if (i.origemScId) return daOrigem(i.origemScId);
    const daCotacao = new Set();
    if (i.id) for (const c of familia) {
      for (const linha of c.itens || []) if (linha.id === i.id && linha.origemScId) daCotacao.add(linha.origemScId);
    }
    if (daCotacao.size) return daCotacao.size === 1 ? daOrigem([...daCotacao][0]) : null;
    const itemId = i.origemScItemId || i.id;
    const candidatas = itemId ? [...origem.values()].filter(s => s.itens?.some(item => item.id === itemId)) : [];
    if (candidatas.length === 1) return referenciaCurta(candidatas[0].os);
    if (candidatas.length > 1 || i.origemScItemId) return null;
    if (!scIds.size) return direta;
    // Documentos inteiramente antigos podem ter só uma ligação de cabeçalho.
    // Numa ordem mista, uma linha avulsa não herda a SC do material vizinho.
    return !temOrigemPorItem && scIds.size === 1 ? daOrigem([...scIds][0]) : null;
  });
  const emitida = referenciaCurta(Object.hasOwn(oc, 'osNaEmissao') ? oc.osNaEmissao : oc.os);
  const naEmissao = new Map((oc.osItensNaEmissao || []).map(l => [l.itemId, referenciaCurta(l.os)]));
  const historicoItens = itensOrdem.map(i => naEmissao.has(i.id) ? {os:naEmissao.get(i.id)} : null);
  return { porItem, emitida, historicoItens };
}
