import { ErroRede } from "./rede.ts";
const exigir = (ok: unknown, mensagem: string) => { if (!ok) throw new ErroRede(mensagem); };
const numero = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const qtd = (v: unknown) => numero(v) && (v as number) > 0 && (v as number) <= 1e9;
const naoNegativo = (v: unknown) => numero(v) && (v as number) >= 0 && (v as number) <= 1e12;

// Valida antes de persistir: HTML pode ser contornado, e a fila offline pode
// trazer pacotes incompletos. O registro já contém os campos anteriores.
export function validarDocumento(col: string, novo: any, antigo: any) {
  if (!["sc", "cot", "oc"].includes(col)) return;
  exigir(Array.isArray(novo.itens) && novo.itens.length > 0 && novo.itens.length <= 500, "Inclua de 1 a 500 itens no documento.");
  const ids = new Set<string>();
  for (const i of novo.itens) {
    exigir(i && typeof i.id === "string" && i.id && !ids.has(i.id), "Cada item precisa ter uma identificação única.");
    ids.add(i.id);
    exigir(qtd(i.qtd), "Informe uma quantidade positiva e válida para cada item.");
    if (i.preco != null) exigir(naoNegativo(i.preco), "Preço unitário inválido: use um valor igual ou maior que zero.");
  }
  if (col === "cot") for (const f of (novo.fornecedores || [])) {
    if (f.frete != null) exigir(naoNegativo(f.frete), "Frete da proposta inválido.");
    for (const p of Object.values(f.precos || {})) exigir(naoNegativo(p), "Preço da proposta inválido.");
  }
  if (col === "sc" && antigo) for (const anterior of (antigo.itens || [])) {
    const recebido = totalRecebidoSemOrdem(antigo, anterior.id);
    if (!(recebido > 0)) continue;
    const atual = novo.itens.find((i: any) => i.id === anterior.id);
    exigir(atual, "Não remova um item com recebimento manual registrado.");
    for (const campo of ["unid", "materialId", "descricao"]) {
      exigir(String(atual[campo] || "").trim().toLowerCase() === String(anterior[campo] || "").trim().toLowerCase(),
        "Não altere a identidade de um item com recebimento manual registrado.");
    }
    exigir(atual.qtd + 0.001 >= recebido, "A quantidade não pode ficar abaixo do recebido sem ordem.");
  }
  if (col !== "oc") return;
  for (const k of ["frete", "seguro", "desconto", "difalValor", "ipiPerc", "icmsPerc"]) {
    if (novo[k] != null) exigir(naoNegativo(novo[k]), "Valor inválido em " + k + ".");
  }
  if (antigo && (antigo.recebimentos || []).length) {
    exigir(!(novo.situacao === "cancelada" && antigo.situacao !== "cancelada") && !(novo.apagadoEm && !antigo.apagadoEm), "Esta ordem já recebeu materiais. Use Encerrar com falta para cancelar apenas o saldo restante.");
    for (const anterior of (antigo.itens || [])) {
      if (totalRecebido(antigo, anterior.id) <= 0) continue;
      const atual = novo.itens.find((i: any) => i.id === anterior.id);
      exigir(atual, "Não remova um item que já teve recebimento.");
      for (const campo of ["unid", "materialId", "origemScId", "origemScItemId", "codigoFornecedor"]) {
        const normalizar = (v: any) => campo === "unid" ? String(v || "").trim().toLowerCase() : String(v || "");
        exigir(normalizar(atual[campo]) === normalizar(anterior[campo]), "A unidade e a identidade de um item recebido não podem ser alteradas. Crie outro item para a nova compra.");
      }
      exigir(atual.qtd >= Math.min(anterior.qtd, totalRecebido(antigo, anterior.id)), "A quantidade do pedido não pode ficar abaixo do que já foi recebido.");
    }
  }
  const recebimentos = new Set<string>();
  const anteriores = new Map((antigo?.recebimentos || []).map((r: any) => [r.id, r] as const));
  const acumulado = new Map<string, number>(novo.itens.map((i: any) => [i.id, totalRecebido(antigo || {}, i.id)] as const));
  for (const r of (novo.recebimentos || [])) {
    exigir(r && typeof r.id === "string" && r.id && !recebimentos.has(r.id), "Recebimento sem identificação ou duplicado.");
    recebimentos.add(r.id);
    exigir(Array.isArray(r.itens) && r.itens.length, "Informe o que chegou no recebimento.");
    const anterior: any = anteriores.get(r.id);
    const recebidos = new Set<string>();
    for (const i of r.itens) {
      exigir(ids.has(i.itemId) && !recebidos.has(i.itemId), "O recebimento contém item desconhecido ou repetido.");
      recebidos.add(i.itemId);
      exigir(qtd(i.qtd), "Quantidade recebida inválida: use um número positivo.");
      const itemPedido = novo.itens.find((x: any) => x.id === i.itemId);
      if (!anterior) {
        if (i.unid && itemPedido?.unid) exigir(unidade(i.unid) === unidade(itemPedido.unid), "A unidade do material mudou desde a abertura do recebimento. Atualize a ordem antes de registrar.");
        const antes = Number(acumulado.get(i.itemId)) || 0;
        if (antes + i.qtd > itemPedido.qtd + 0.001) {
          const aceite = i.excedenteConfirmado;
          exigir(aceite?.pedido === itemPedido.qtd && typeof aceite?.recebidoAntes === "number" &&
            Math.abs(aceite.recebidoAntes - antes) < 0.000001,
            "O recebimento excede o saldo atual. Confira a ordem atualizada e confirme a quantidade excedente antes de registrar.");
        }
        acumulado.set(i.itemId, antes + i.qtd);
      }
    }
    if (anterior) exigir(JSON.stringify(anterior.itens) === JSON.stringify(r.itens), "As quantidades de um recebimento já registrado não podem ser substituídas. Registre uma ocorrência para revisão.");
  }
  if (novo.encerradaComFalta) exigir(typeof novo.encerradaComFalta === "string" && novo.encerradaComFalta.trim().length >= 3, "Descreva o motivo para encerrar com falta.");
  const total = novo.itens.reduce((s: number, i: any) => s + i.qtd * (i.preco || 0), 0);
  const liquido = total + total * ((novo.ipiPerc || 0) + (novo.icmsPerc || 0)) / 100 +
    (novo.temDifal ? (novo.difalValor || 0) : 0) + (novo.frete || 0) + (novo.seguro || 0) - (novo.desconto || 0);
  exigir(naoNegativo(total) && naoNegativo(liquido), "O desconto não pode superar o valor da compra.");
  novo.total = total;
  novo.totalLiquido = liquido;
}

export function totalRecebido(oc: any, itemId: string): number {
  return (oc.recebimentos || []).reduce((s: number, r: any) => s + (r.itens || [])
    .filter((i: any) => i.itemId === itemId).reduce((t: number, i: any) => t + (Number(i.qtd) || 0), 0), 0);
}

// Cada evento guarda o total conferido até então; o último substitui o anterior,
// preservando correções na trilha de auditoria sem somá-las duas vezes.
export function totalRecebidoSemOrdem(sc: any, itemId: string): number {
  const eventos = Array.isArray(sc?.recebimentosSemOrdem) ? sc.recebimentosSemOrdem : [];
  for (let i = eventos.length - 1; i >= 0; i--) if (eventos[i]?.itemId === itemId) {
    const valor = Number(eventos[i].qtd);
    return Number.isFinite(valor) && valor > 0 ? valor : 0;
  }
  return 0;
}

function vinculaItemOC(sc: any, item: any, oc: any, linha: any) {
  if (sc.id == null || item.id == null) return false;
  if (linha.origemScId || linha.origemScItemId) return linha.origemScId === sc.id && linha.origemScItemId === item.id;
  if (linha.id !== item.id) return false;
  return oc.scIds?.length ? oc.scIds.includes(sc.id) : (sc.ocIds || []).includes(oc.id);
}
export function ordemDaSolicitacao(sc: any, oc: any): boolean {
  const linhas = oc.itens || [];
  if (linhas.some((i: any) => i.origemScId === sc.id)) return true;
  if (linhas.length && linhas.every((i: any) => i.origemScId || i.origemScItemId)) return false;
  if (oc.scIds?.length) return oc.scIds.includes(sc.id);
  return (sc.ocIds || []).includes(oc.id) && linhas.some((linha: any) => (sc.itens || []).some((item: any) => vinculaItemOC(sc,item,oc,linha)));
}

// Só conta vínculos explícitos; nomes iguais nunca bastam para baixar saldo.
// IDs preservados no fluxo antigo continuam compatíveis.
export function saldoSolicitacao(sc: any, ordens: any[]) {
  const ativas = ordens.filter(o => o && !o.apagadoEm && o.situacao !== "cancelada" && ordemDaSolicitacao(sc,o));
  return (sc.itens || []).map((i: any) => {
    let recebido = totalRecebidoSemOrdem(sc, i.id);
    for (const o of ativas) for (const item of (o.itens || [])) {
      if (!vinculaItemOC(sc, i, o, item)) continue;
      const unidadePedido = String(i.unid || "").trim().toLowerCase();
      const unidadeCompra = String(item.unid || "").trim().toLowerCase();
      if (unidadePedido && unidadeCompra && unidadePedido !== unidadeCompra) continue;
      // Um recebimento excedente de uma OC não quita outra compra/item.
      recebido += Math.min(Number(item.qtd) || 0, totalRecebido(o, item.id));
    }
    return { itemId: i.id, pedido: Number(i.qtd) || 0, recebido, saldo: Math.max(0, (Number(i.qtd) || 0) - recebido) };
  });
}

const situacoesPlanilha = new Map([
  ["", "nova"], ["ORÇANDO", "em_cotacao"], ["COMPRADO", "em_compra"],
  ["PARCIALMENTE RECEBIDO", "em_compra"], ["RECEBIDO", "atendida"], ["CANCELADO", "cancelada"]
]);

export function situacaoDoStatusPlanilha(status: unknown): string | undefined {
  return typeof status === "string" ? situacoesPlanilha.get(status) : undefined;
}

function statusImportado(sc: any): string | undefined {
  return sc.planilhaCompras?.status;
}

function cotacaoAbertaDaSC(sc: any, cotacoes: any[]): boolean {
  return cotacoes.some(c => c && !c.apagadoEm && !["cancelada", "recusada", "aprovada"].includes(c.situacao) &&
    ((sc.cotIds || []).includes(c.id) || (c.scIds || []).includes(sc.id) ||
      (c.itens || []).some((i: any) => i.origemScId === sc.id)));
}

export function movimentoDaSC(sc: any, ordens: any[], cotacoes: any[]): boolean {
  return ordens.some(o => o && !o.apagadoEm && o.situacao !== "cancelada" && ordemDaSolicitacao(sc,o))
    || cotacaoAbertaDaSC(sc, cotacoes);
}

// O escritório pode conferir a coluna do acompanhamento. A base registra só
// fases e quantidades; valores de fornecedor nunca fazem parte da conferência.
export function baseConferenciaSC(sc: any, ordens: any[], cotacoes: any[]): string {
  const ativas = ordens.filter(o => !o.apagadoEm && o.situacao !== "cancelada" && ordemDaSolicitacao(sc, o));
  const itens = (sc.itens || []).map((item: any) => {
    const movimentos: string[] = [];
    for (const o of ativas) for (const i of o.itens || []) {
      if (vinculaItemOC(sc, item, o, i)) {
        movimentos.push(JSON.stringify([o.situacao, i.unid, i.qtd, totalRecebido(o, i.id)]));
      }
    }
    return JSON.stringify([item.id, item.unid, item.qtd, movimentos.sort()]);
  }).sort();
  const bloqueio = sc.origem !== "planilha de compras" && ["recusada", "cancelada"].includes(sc.situacao) ? sc.situacao : "";
  return JSON.stringify([bloqueio, cotacaoAbertaDaSC(sc, cotacoes), itens]);
}

export function impedimentoStatusSC(sc: any, status: string, ordens: any[], cotacoes: any[]): string {
  if (sc.origem !== "planilha de compras") {
    if (sc.situacao === "recusada") return "Esta solicitação foi recusada.";
    if (sc.situacao === "cancelada") return status === "CANCELADO" ? "" : "Esta solicitação foi cancelada no sistema.";
  }
  const ordensAtivas = ordens.filter(o => !o.apagadoEm && o.situacao !== "cancelada" && ordemDaSolicitacao(sc, o));
  const terminal = status === "RECEBIDO" || status === "CANCELADO";
  if ((sc.itens || []).some((i: any) => totalRecebidoSemOrdem(sc,i.id) > 0)) {
    const saldos = saldoSolicitacao(sc,ordensAtivas);
    const completo = saldos.length > 0 && saldos.every((i: any) => i.pedido > 0 && i.recebido > 0 && i.saldo <= 0.001);
    if (status !== (completo ? "RECEBIDO" : "PARCIALMENTE RECEBIDO")) return "O status deve refletir os materiais já recebidos sem ordem.";
    if (completo && cotacaoAbertaDaSC(sc,cotacoes)) return "Há uma cotação aberta para este pedido.";
  }
  if (ordensAtivas.length) {
    const saldos = saldoSolicitacao(sc, ordensAtivas);
    if (saldos.length && saldos.every((i: any) => i.pedido > 0 && i.recebido > 0 && i.saldo <= 0.001)) {
      return status === "RECEBIDO" ? "" : "O sistema já registrou o recebimento integral deste pedido.";
    }
    if (terminal) return "Há uma ordem de compra com saldo pendente. Confira os recebimentos.";
  }
  if (terminal && cotacaoAbertaDaSC(sc, cotacoes)) return "Há uma cotação aberta para este pedido.";
  return "";
}

export function podeArquivarSC(sc: any, ordens: any[], cotacoes: any[]): boolean {
  if (sc.apagadoEm || sc.situacao === "recusada") return false;
  if ((sc.itens || []).some((i: any) => totalRecebidoSemOrdem(sc,i.id) > 0)) {
    const saldos = saldoSolicitacao(sc,ordens);
    return !cotacaoAbertaDaSC(sc,cotacoes) && saldos.length > 0 && saldos.every((s: any) => s.pedido > 0 && s.recebido > 0 && s.saldo <= 0.001);
  }
  const manual = sc.conferenciaAcompanhamento;
  if (manual && manual.base === baseConferenciaSC(sc, ordens, cotacoes)) {
    return ["RECEBIDO", "CANCELADO"].includes(manual.status) && !impedimentoStatusSC(sc,manual.status,ordens,cotacoes);
  }
  if (sc.origem !== "planilha de compras" && sc.situacao === "cancelada") return true;
  if (movimentoDaSC(sc, ordens, cotacoes)) {
    const saldos = saldoSolicitacao(sc, ordens);
    return saldos.length > 0 && saldos.every((s: any) => s.pedido > 0 && s.recebido > 0 && s.saldo <= 0.001);
  }
  return ["RECEBIDO", "CANCELADO"].includes(statusImportado(sc) ?? "");
}

export function situacaoSolicitacao(sc: any, ordens: any[], cotacoes: any[]): string {
  if (sc.apagadoEm || ["recusada", "cancelada"].includes(sc.situacao)) return sc.situacao;
  const ocs = ordens.filter(o => o && !o.apagadoEm && o.situacao !== "cancelada" && ordemDaSolicitacao(sc,o));
  if ((sc.itens || []).some((i: any) => totalRecebidoSemOrdem(sc,i.id) > 0)) {
    const saldos = saldoSolicitacao(sc,ocs);
    return saldos.length && saldos.every((s: any) => s.pedido > 0 && s.recebido > 0 && s.saldo <= 0.001) ? "atendida" : "em_compra";
  }
  if (ocs.length) {
    const saldos = saldoSolicitacao(sc, ocs);
    return saldos.length && saldos.every((s: any) => s.pedido > 0 && s.recebido > 0 && s.saldo <= 0.001) ? "atendida" : "em_compra";
  }
  if (cotacaoAbertaDaSC(sc, cotacoes)) return "em_cotacao";
  if (sc.origem === "planilha de compras") return situacaoDoStatusPlanilha(statusImportado(sc)) ?? sc.situacao;
  return sc.aprovadaEm || ["aprovada", "em_cotacao", "em_compra", "atendida"].includes(sc.situacao) ? "aprovada" : "nova";
}

const unidade = (v: any) => String(v || '').trim().toLowerCase();
const unidadeCompativel = (a: any, b: any) => !unidade(a) || !unidade(b) || unidade(a) === unidade(b);
export function comprometidoItem(o: any, i: any): number {
  if (o.apagadoEm || o.situacao === 'cancelada') return 0;
  return o.encerradaComFalta || o.situacao === 'entregue' ? Math.min(i.qtd, totalRecebido(o, i.id)) : i.qtd;
}

export function comprometidoEmOrdens(sc: any, item: any, ordens: any[]): number {
  return ordens.reduce((s, o) => s + (o.itens || []).reduce((n: number, i: any) =>
    n + (vinculaItemOC(sc,item,o,i) && unidadeCompativel(i.unid,item.unid) ? comprometidoItem(o,i) : 0), 0), 0);
}

// A retirada disputa o mesmo snapshot usado por quem abre a cotação ou a ordem.
export function validarRetiradaOrigem(col: string, atual: any, contexto: any[], apagar: boolean) {
  if (!atual) return;
  const existentes = contexto.filter(r => !r.apagadoEm);
  const ordens = existentes.filter(r => r._col === 'oc');
  const cotacoes = existentes.filter(r => r._col === 'cot');
  if (col === 'sc') {
    exigir(!(atual.itens || []).some((i: any) => totalRecebidoSemOrdem(atual,i.id) > 0),
      'Há recebimento sem ordem registrado. Corrija a conferência antes de retirar a solicitação.');
    const aberta = ordens.find(o => !['entregue', 'cancelada'].includes(o.situacao) &&
      (ordemDaSolicitacao(atual, o) || o.scIds?.includes(atual.id) || atual.ocIds?.includes(o.id)));
    exigir(!aberta && !cotacaoAbertaDaSC(atual, cotacoes),
      'Há uma ordem de compra ou cotação em aberto para esta solicitação. Confira os documentos vinculados antes de retirá-la.');
  }
  if (col === 'cot') {
    exigir(atual.situacao !== 'aprovada' && !ordens.some(o => o.cotacaoId === atual.id || o.id === atual.ocId),
      'Esta cotação já gerou uma ordem de compra. Abra a ordem vinculada para conferir.');
    exigir(!cotacoes.some(c => c.cotacaoOrigemId === atual.id && c.situacao === 'aberta'),
      'Há uma cotação de saldo aberta a partir desta cotação.');
  }
  if (apagar && col === 'oc') {
    exigir(!cotacoes.some(c => c.situacao === 'aprovada' && (c.ocId === atual.id || atual.cotacaoId === c.id)),
      'Esta ordem registra uma proposta aprovada e deve permanecer no histórico. Use a opção de cancelar a ordem, quando cabível.');
  }
}

// Conferência no snapshot usado pela RPC contextual: compras de documentos
// diferentes disputam o mesmo saldo, e não apenas a mesma linha do banco.
export function validarCompromissos(col: string, novo: any, antigo: any, contexto: any[]) {
  if (!['sc', 'oc', 'cot'].includes(col)) return;
  const retirando = antigo && novo.situacao !== antigo.situacao && ['cancelada', 'recusada'].includes(novo.situacao);
  if (retirando && (col === 'sc' || col === 'cot')) validarRetiradaOrigem(col, antigo, contexto, false);
  if (col === 'cot' && !novo.apagadoEm && novo.situacao === 'aberta') {
    for (const sid of novo.scIds || []) {
      const sc = contexto.find(r => r._col === 'sc' && r.id === sid);
      exigir(sc && !sc.apagadoEm && !['cancelada', 'recusada'].includes(sc.situacao),
        'A solicitação de origem não está ativa. Confira o vínculo antes de cotar.');
    }
    for (const i of novo.itens || []) {
      if (!i.origemScId) continue;
      const sc = contexto.find(r => r._col === 'sc' && r.id === i.origemScId);
      const item = sc?.itens?.find((x: any) => x.id === i.origemScItemId);
      exigir(sc && !sc.apagadoEm && !['cancelada', 'recusada'].includes(sc.situacao) && item && unidadeCompativel(item.unid, i.unid),
        'O item da cotação mudou na solicitação de origem. Atualize antes de continuar.');
    }
  }
  if ((col === 'oc' || col === 'cot') && !novo.apagadoEm && novo.situacao !== 'cancelada') {
    const origens = (r: any) => new Set([...(r?.scIds || []), ...(r?.itens || []).map((i: any) => i.origemScId)].filter(Boolean));
    const anteriores = origens(antigo);
    const historicas = new Set(contexto.filter(r => r._col === 'sc' && r.origem === 'planilha de compras').map(r => r.id));
    for (const id of origens(novo)) {
      exigir(!historicas.has(id) || anteriores.has(id), 'A solicitação importada é histórica. Confira o status em Acompanhamento.');
    }
    for (const linha of novo.itens || []) {
      if (!historicas.has(linha.origemScId)) continue;
      const anterior = antigo?.itens?.find((i: any) => i.id === linha.id && i.origemScId === linha.origemScId && i.origemScItemId === linha.origemScItemId);
      exigir(anterior && linha.qtd <= anterior.qtd, 'Uma nova compra precisa de uma solicitação operacional.');
    }
  }
  const antes = contexto;
  const depois = contexto.filter(r => !(r._col === col && r.id === novo.id)).concat([{ ...novo, _col: col }]);
  const ordens = (lista: any[]) => lista.filter(r => r._col === 'oc');
  const somaSC = (sc: any, item: any, lista: any[]) =>
    totalRecebidoSemOrdem(sc,item.id) + comprometidoEmOrdens(sc,item,ordens(lista));
  if (col === 'sc' && antigo) for (const item of antigo.itens || []) {
    if (somaSC(antigo, item, antes) <= 0.001) continue;
    const atual = novo.itens.find((i: any) => i.id === item.id);
    exigir(atual && unidade(atual.unid) === unidade(item.unid) && String(atual.materialId || '') === String(item.materialId || ''), 'Não remova nem troque a identidade de material já comprometido em uma compra.');
  }
  for (const sc of depois.filter(r => r._col === 'sc' && !r.apagadoEm)) for (const item of (sc.itens || [])) {
    const atual = somaSC(sc, item, depois), anterior = somaSC(sc, item, antes);
    if (col === 'oc' && ['recusada','cancelada'].includes(sc.situacao)) {
      exigir(atual <= anterior + 0.001, 'A solicitação foi recusada ou cancelada. Atualize antes de comprar.');
    }
    if (col === 'oc' && item.materialId && !novo.apagadoEm && novo.situacao !== 'cancelada') {
      for (const linha of novo.itens) {
        if (!vinculaItemOC(sc, item, novo, linha) || linha.materialId === item.materialId) continue;
        // OC de antes do vínculo obrigatório: permite receber e concluir o que
        // já existia, sem criar nem ampliar uma compra com o produto incorreto.
        const anteriorLinha = antigo?.itens?.find((i: any) => i.id === linha.id);
        const preservada = anteriorLinha && vinculaItemOC(sc, item, antigo, anteriorLinha)
          && String(anteriorLinha.materialId || '') === String(linha.materialId || '')
          && comprometidoItem(novo,linha) <= comprometidoItem(antigo,anteriorLinha) + 0.001;
        exigir(preservada, 'O produto da compra deve ser o mesmo cadastrado no item da solicitação.');
      }
    }
    const itemAntigo = antes.find(r => r._col === 'sc' && r.id === sc.id)?.itens?.find((i: any) => i.id === item.id);
    const reduziu = col === 'sc' && sc.id === novo.id && itemAntigo && item.qtd < itemAntigo.qtd;
    exigir(!(atual > item.qtd + 0.001 && (atual > anterior + 0.001 || reduziu)), 'O saldo já foi comprometido por compra ou recebido sem ordem. Atualize e compre somente o saldo disponível.');
  }
  if (col === 'oc' && !novo.apagadoEm && novo.situacao !== 'cancelada') for (const i of novo.itens || []) {
    if (!i.origemScId) continue;
    const sc = depois.find(r => r._col === 'sc' && r.id === i.origemScId && !r.apagadoEm);
    const item = sc?.itens?.find((x: any) => x.id === i.origemScItemId);
    exigir(sc && item && unidadeCompativel(item.unid, i.unid), 'A origem ou unidade deste item mudou na solicitação. Atualize antes de comprar.');
  }
  const cots = depois.filter(r => r._col === 'cot');
  const raiz = (id: string): string => {
    const vistos = new Set<string>(); let atual = id;
    while (atual) {
      exigir(!vistos.has(atual), 'A origem das cotações contém um ciclo.'); vistos.add(atual);
      const pai = cots.find(c => c.id === atual)?.cotacaoOrigemId;
      if (!pai) return atual;
      exigir(cots.some(c => c.id === pai && !c.apagadoEm), 'Cotação de origem não encontrada.'); atual = pai;
    }
    return id;
  };
  if (col === 'cot') {
    exigir(!antigo || (antigo.cotacaoOrigemId || '') === (novo.cotacaoOrigemId || ''), 'A origem de uma cotação existente não pode ser trocada.');
    if (novo.cotacaoOrigemId) {
      const idRaiz = raiz(novo.id), principal = cots.find(c => c.id === idRaiz);
      for (const i of novo.itens || []) {
        const base = principal?.itens?.find((x: any) => x.id === i.id);
        exigir(base && unidadeCompativel(base.unid, i.unid), 'O item ou unidade não pertence à cotação original.');
      }
    }
  }
  if (col === 'cot' && novo.cotacaoOrigemId && !novo.apagadoEm && novo.situacao === 'aberta' && (!antigo || antigo.situacao !== 'aberta')) {
    const idRaiz = raiz(novo.id);
    exigir(!cots.some(c => c.id !== novo.id && c.cotacaoOrigemId && !c.apagadoEm && c.situacao === 'aberta' && raiz(c.id) === idRaiz), 'Já existe uma cotação de saldo aberta nesta família. Abra a cotação existente.');
  }
  const pertence = (id: string, ancestral: string) => {
    const vistos = new Set<string>(); let atual = id;
    while (atual && !vistos.has(atual)) {
      if (atual === ancestral) return true;
      vistos.add(atual); atual = cots.find(c => c.id === atual)?.cotacaoOrigemId;
    }
    return false;
  };
  for (const cot of cots.filter(c => !c.apagadoEm)) for (const item of cot.itens || []) {
    const contar = (lista: any[]) => ordens(lista).filter(o => o.cotacaoId && pertence(o.cotacaoId, cot.id)).reduce((s, o) => s + (o.itens || []).filter((i: any) => i.id === item.id && unidadeCompativel(i.unid, item.unid)).reduce((n: number, i: any) => n + comprometidoItem(o, i), 0), 0);
    const atual = contar(depois), anterior = contar(antes);
    const anteriorItem = antes.find(r => r._col === 'cot' && r.id === cot.id)?.itens?.find((i: any) => i.id === item.id);
    const reduziu = col === 'cot' && novo.id === cot.id && anteriorItem && item.qtd < anteriorItem.qtd;
    exigir(!(atual > item.qtd + 0.001 && (atual > anterior + 0.001 || reduziu)), 'O saldo da família desta cotação já foi comprado. Atualize antes de escolher a proposta.');
  }
}
