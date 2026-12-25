import { validarDocumento, totalRecebido, totalRecebidoSemOrdem, comprometidoEmOrdens, situacaoSolicitacao, ordemDaSolicitacao, validarRetiradaOrigem, validarCompromissos, podeArquivarSC, baseConferenciaSC, impedimentoStatusSC, situacaoDoStatusPlanilha } from "../_shared/integridade.ts";
import { referenciasOrdem, referenciaCurta } from "../_shared/os-ordem.js";
import { consultarVendedoresPublicos } from "../_shared/vendedores.ts";
import { validarRede, ErroRede } from "../_shared/rede.ts";
// ============================================================================
// compras-nucleo — backend do COMPRAS da Impresilk.
//
// Porte do nucleo da Domo Construtora (o fluxo solicitação → cotação → OC →
// WhatsApp → recebimento foi lapidado lá em produção; portar, não reescrever).
// O que mudou em relação à Domo:
//   - tabelas com prefixo compras_ (projeto Supabase COMPARTILHADO com RH/
//     Brief/PCP/DRE/Painel — objeto sem prefixo sobrescreve o RH em produção);
//   - identidade pelo CRACHÁ da Central de Acessos (equipe-auth, sistema
//     "compras"), não mais senha própria — gestão de contas mora na Central;
//   - ação nova buscarOS: lê a O.S. importada do Mubisys pelo PCP (mesmo
//     banco, tabela pcp_registros) e devolve cliente/contato/itens para o
//     pedido nascer preenchido.
//
// Duas camadas de autenticação:
//   1. TOKEN (header x-token) — barra robô/curioso. Viaja no navegador, é leve.
//   2. CRACHÁ (Authorization: Bearer) — validado aqui, assinado pela equipe-auth.
// Ações públicas (só o TOKEN) são as telas que o FORNECEDOR abre por link:
// responder cotação e ver a ordem de compra. Nelas nunca sai preço de
// concorrente nem telefone de terceiro.
//
// verify_jwt = false no config.toml: o preflight CORS chega sem token e o
// gateway barraria antes de o código rodar. A autorização é AQUI DENTRO.
// ============================================================================
import { comCors } from "../_shared/cors.ts";
import { COLECOES } from "../_shared/colecoes.ts";
import {
  cfgSemSegredo, podeFazer, motivoRecusa, reporEscondidos,
  filtrarLeitura, identificarPorCracha, perfilDe, type Quem,
} from "../_shared/acesso.ts";
import {
  db, agora, idNovo, tokenCurto, lerUm, lerTudo, apagarDeVez,
  lerCfgBruta, gravarCfg, proximoNumero, guardarIndiceNumero, lerNumeracao,
  definirNumeracao, registrarLog, lerLog, gravarBackup, apagarArquivo,
  marcarMudanca, atualizarRegistro, atualizarNegocio,
} from "../_shared/dados.ts";

import { consultarMubi, parametrosConferencia, normalizarConferencia } from "../_shared/mubisys.ts";

const NOMES_COLECOES = Object.keys(COLECOES);

// ── Configuração padrão ─────────────────────────────────────────────────────
const CFG_PADRAO = {
  empresa: {
    nome: "IMPRESILK COMUNICACAO VISUAL LTDA",
    nomeCurto: "Impresilk",
    cnpj: "", ie: "", endereco: "", telefone: "", email: "",
  },
  // "obras" virou o DESTINO da compra (a chave do dado ficou obraId de propósito:
  // renomear identificador que já roda em produção é como nascem bugs de porte).
  obras: [
    { id: "producao", nome: "Produção (fábrica)", endereco: "", ativa: true },
    { id: "estoque", nome: "Estoque", endereco: "", ativa: true },
    { id: "instalacao", nome: "Instalação em cliente", endereco: "", ativa: true },
    { id: "escritorio", nome: "Escritório", endereco: "", ativa: true },
  ],
  setores: ["Impressão digital", "Recorte / plotter", "Marcenaria e ACM", "Serralheria",
    "Letra caixa", "Elétrica e LED", "Acabamento", "Instalação", "Escritório",
    "Ferramentas/EPI", "Manutenção", "Outros"],
  unidades: ["un", "pç", "m", "m²", "kg", "L", "cx", "rolo", "bobina", "chapa", "barra", "cj", "vb"],
  // Linha de produto — organiza catálogos, manuais e treinamentos.
  disciplinas: ["Impressão digital", "Vinil e recorte", "ACM e chapas", "Letra caixa",
    "LED e elétrica", "Perfis e estruturas", "Lona e tecido", "Adesivo e laminação",
    "Máquinas e manutenção", "Instalação", "EPI e segurança", "Outros"],
  tiposDoc: ["CNPJ", "Contrato Social", "Alvará", "CND Federal", "CND Estadual", "CND Municipal",
    "CND FGTS", "CND Trabalhista", "Licença Ambiental", "Seguro", "Certificado Digital",
    "Ficha técnica", "Certificado de garantia", "Outros"],
  assinaturas: {
    diretor: { nome: "", cargo: "Direção", crea: "" },
    engenheiro: { nome: "", cargo: "Responsável de compras", crea: "" },
  },
  clausulasOC: [
    "Esta Ordem de Compra tem força de contrato de aquisição, sendo regida pela legislação civil e comercial vigente.",
    "O fornecedor deverá emitir Nota Fiscal correspondente ao valor integral desta OC, com os dados fiscais do contratante.",
    "A entrega fora do prazo estabelecido sujeitará o fornecedor a multa de 0,5% ao dia sobre o valor dos materiais não entregues.",
    "Materiais entregues em desacordo com as especificações — cor, gramatura, medida, lote ou acabamento — serão rejeitados e devolvidos às custas do fornecedor.",
    "O pagamento será liberado após recebimento, conferência e aceite formal dos materiais pelo responsável de compras.",
    "A presente OC somente produz efeitos após assinatura de ambas as partes e é válida pelo prazo indicado no campo Validade da Proposta.",
  ],
  senhaHash: null,
  usuarios: [] as any[],
  atualizadoEm: null,
};

async function lerCfg(): Promise<any> {
  const salvo = await lerCfgBruta();
  return { ...CFG_PADRAO, ...(salvo || {}) };
}

/* ── União de listas de dois donos ─────────────────────────────────────────── */
// Listas em que os dois lados TÊM RAZÃO ao mesmo tempo: em vez de o último a
// gravar apagar o do outro, o servidor junta item a item pelo id.
// 'fornecedores' é a lista de convidados da cotação: dois compradores mexendo na
// mesma cotação em celulares diferentes não podem apagar a resposta um do outro.
const CAMPOS_UNIAO = ["historico", "recebimentos", "cotacoes", "anexos", "versoes",
  "documentos", "avaliacoes", "fornecedores", "referenciasErp"];

// Listas de TEXTO (ids soltos), que o unirPorId não sabe juntar: ele casa por
// `it.id`, e string não tem id — todas cairiam na mesma chave e virariam uma.
// Sem união aqui, dois compradores gerando ordens da MESMA solicitação em
// celulares diferentes perdiam um dos vínculos: a solicitação fechava como
// "atendida" com material ainda por chegar.
const CAMPOS_UNIAO_TEXTO = ["ocIds", "cotIds", "scIds"];

// Dentro de cada item unido, estas listas também se juntam em vez de se
// sobrepor (os preços moram DENTRO do fornecedor convidado).
const SUBLISTAS_UNIAO = ["itens_recebidos"];
const SUBOBJETOS_UNIAO = ["precos"];

// O que o FORNECEDOR escreve ao responder a cotação pelo link.
const CAMPOS_DA_RESPOSTA = ["precos", "respondidoEm", "contato", "total", "obs",
  "prazoEntrega", "condicaoPagamento", "validade", "frete"];

function unirPorId(antigo: any, novo: any): any[] {
  const a = Array.isArray(antigo) ? antigo : [];
  const b = Array.isArray(novo) ? novo : [];
  const vistos = new Map<string, any>();
  for (const it of a.concat(b)) {
    if (!it) continue;
    const k = it.id || (it.em || "") + "|" + (it.o_que || it.texto || "");
    const anterior = vistos.get(k) || {};
    const unido: any = { ...anterior, ...it };
    for (const sub of SUBLISTAS_UNIAO) {
      if (Array.isArray(anterior[sub]) || Array.isArray(it[sub])) unido[sub] = unirPorId(anterior[sub], it[sub]);
    }
    for (const sub of SUBOBJETOS_UNIAO) {
      if (anterior[sub] || it[sub]) unido[sub] = { ...(anterior[sub] || {}), ...(it[sub] || {}) };
    }
    // O convite de cotação tem UM dono para a resposta: o fornecedor, que
    // digita pelo link público. Se o comprador salva a cotação com uma cópia
    // velha na mão, o espalhamento acima jogava os preços velhos por cima da
    // correção que o fornecedor tinha acabado de mandar. Vence quem respondeu
    // por último — e, se só um lado respondeu, vence esse lado.
    const respA = anterior.respondidoEm, respB = it.respondidoEm;
    if (respA && respB && String(respA) > String(respB)) {
      for (const campo of CAMPOS_DA_RESPOSTA) if (campo in anterior) unido[campo] = anterior[campo];
    } else if (respA && !respB) {
      for (const campo of CAMPOS_DA_RESPOSTA) if (campo in anterior) unido[campo] = anterior[campo];
    }
    vistos.set(k, unido);
  }
  return Array.from(vistos.values());
}

// Todos os arquivos que pertencem a este registro: projeto/documento (com as
// revisões antigas) e as fotos de recebimento e do diário.
function arquivosDoRegistro(o: any): string[] {
  const ids: string[] = [];
  if (o.arquivoId) ids.push(o.arquivoId);
  for (const v of (o.versoes || [])) if (v && v.arquivoId) ids.push(v.arquivoId);
  for (const r of (o.recebimentos || [])) for (const f of (r.fotos || [])) if (f) ids.push(f);
  for (const d of (o.diario || [])) for (const f of (d.fotos || [])) if (f) ids.push(f);
  for (const d of (o.documentos || [])) if (d && d.arquivoId) ids.push(d.arquivoId);
  return Array.from(new Set(ids));
}

function solicitacoesVinculadas(col: string, registro: any, contexto: any[], anterior?: any): string[] {
  if (!registro) return [];
  if (col === "oc") {
    // No fluxo antigo, a referência podia existir só na SC. Captura o contexto
    // da tentativa CAS vencedora e também solta a SC se a origem for corrigida.
    return contexto.filter(sc => sc._col === "sc" && !sc.apagadoEm &&
      (ordemDaSolicitacao(sc, registro) || (anterior && ordemDaSolicitacao(sc, anterior)))).map(sc => sc.id);
  }
  if (col !== "cot") return [];
  const ids = new Set<string>();
  for (const cot of [registro, anterior].filter(Boolean)) {
    for (const sid of [...(cot.scIds || []), ...(cot.itens || []).map((i: any) => i.origemScId)]) {
      if (typeof sid === "string" && sid) ids.add(sid);
    }
    for (const sc of contexto) if (sc._col === "sc" && !sc.apagadoEm && sc.cotIds?.includes(cot.id)) ids.add(sc.id);
  }
  return [...ids];
}

// Para identificar o dono da O.S., basta um vínculo de documento. Ele pode
// ter sido gravado em um só sentido e sobreviver até num pedido sem itens.
function temSolicitacaoOrigemOS(tipo: string, registro: any, contexto: any[]): boolean {
  if (tipo === "sc") return false;
  const solicitacoes = contexto.filter(r => r._col === "sc" && !r.apagadoEm);
  const apontaSC = (documento: any) => documento.scIds?.some(Boolean) || documento.itens?.some((i: any) => i?.origemScId);
  if (apontaSC(registro) || (tipo === "oc" && solicitacoes.some(s => s.ocIds?.includes(registro.id)))) return true;
  const cotacoes = contexto.filter(r => r._col === "cot" && !r.apagadoEm);
  const fila = tipo === "cot" ? [registro.id] : [registro.cotacaoId, ...cotacoes.filter(c => c.ocId === registro.id).map(c => c.id)];
  const vistas = new Set<string>();
  while (fila.length) {
    const id = fila.pop();
    if (!id || vistas.has(id)) continue;
    vistas.add(id);
    if (solicitacoes.some(sc => sc.cotIds?.includes(id))) return true;
    const cot = cotacoes.find(c => c.id === id);
    if (cot) {
      if (apontaSC(cot)) return true;
      fila.push(cot.cotacaoOrigemId);
    }
  }
  return false;
}

class ErroConferencia extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

async function consultarOSPCP(numero: string) {
  const { data, error } = await db.from("pcp_registros").select("registro, atualizado_em")
    .eq("colecao", "os").eq("apagado", false).eq("registro->>numero", numero).limit(2);
  if (error || !Array.isArray(data)) throw new ErroConferencia("Não foi possível consultar a base do PCP.", 503);
  if (!data.length) return null;
  if (data.length !== 1) throw new ErroConferencia("Há mais de uma O.S. ativa com esse número no PCP. Confira o cadastro.", 409);
  const r = data[0].registro;
  if (String(r?.numero ?? "") !== numero) throw new ErroConferencia("O PCP não confirmou o número da O.S.", 503);
  return {
    numero, origemConsulta: "PCP · referência do Mubisys", atualizadoPCPEm: data[0].atualizado_em || null,
    cliente: String(r.cliente ?? ""), contato: String(r.contato ?? ""), whatsapp: String(r.whatsapp ?? ""),
    endereco: String(r.endereco ?? ""), servico: String(r.servico ?? ""), vendedor: String(r.vendedor ?? ""),
    previsaoEntrega: String(r.previsaoEntrega ?? ""),
    itens: Array.isArray(r.itens) ? r.itens.map((i: any) => ({
      descricao: String(i?.descricao ?? i?.item ?? ""), qtde: Number(i?.qtde ?? 0) || 0, medidas: String(i?.medidas ?? ""),
    })) : [],
  };
}

// O RH guarda o ID atual em registros/colaboradores. O apelido é o login
// único da ficha. O campo livre de nome do pedido nunca identifica uma pessoa.
async function pessoaRH(consulta: { idPessoa: string } | { login: string }): Promise<{ idPessoa: string; nome: string } | null> {
  const porId = "idPessoa" in consulta;
  const valor = porId ? consulta.idPessoa : consulta.login;
  if (!valor || (porId && !/^\d{6}$/.test(valor))) throw new ErroRede("Informe o ID de seis dígitos do RH.");
  const { data, error } = await db.from("registros")
    .select("nome:registro->>nome,idPessoa:registro->>idPessoa,bloqueio:registro->idPessoaBloqueado,desligamento:registro->>dataDesligamento,status:registro->>statusId")
    .eq("colecao", "colaboradores").eq("apagado", false)
    .eq(porId ? "registro->>idPessoa" : "registro->>apelido", valor)
    .limit(2);
  // Indisponibilidade precisa continuar temporária na fila do aparelho.
  if (error) throw new Error("O RH está indisponível. Tente de novo em instantes.");
  if (!Array.isArray(data) || data.length !== 1) return null;
  const ficha = data[0];
  const nome = String(ficha.nome ?? "").trim();
  if (!nome || !/^\d{6}$/.test(ficha.idPessoa ?? "") || ficha.bloqueio || ficha.desligamento || ficha.status === "inativo") return null;
  if (!porId) return pessoaRH({ idPessoa: String(ficha.idPessoa) });
  return { idPessoa: String(ficha.idPessoa), nome };
}

// Itens que já existiam mantêm a descrição e a unidade daquele pedido.
// Só consulta o catálogo para itens novos ou com o vínculo alterado.
async function itensDoCadastro(itens: any, anteriores: any[] = []) {
  if (!Array.isArray(itens) || !itens.length) throw new ErroRede("Adicione pelo menos um produto do cadastro.");
  const anterioresPorId = new Map(anteriores.map(item => [item.id, item]));
  const consultar = new Set<string>();
  const repetidos = new Set<string>();
  for (const item of itens) {
    if (!item?.id || repetidos.has(item.id)) throw new ErroRede("Cada linha da solicitação precisa de um identificador único.");
    repetidos.add(item.id);
    if (!(typeof item.qtd === "number" && Number.isFinite(item.qtd) && item.qtd > 0)) {
      throw new ErroRede("Informe uma quantidade maior que zero para cada produto.");
    }
    const anterior = anterioresPorId.get(item.id);
    if (anterior && anterior.materialId === item.materialId && anterior.unid === item.unid) continue;
    if (typeof item.materialId !== "string" || !item.materialId) throw new ErroRede("Selecione um produto do cadastro em cada item da solicitação.");
    consultar.add(item.materialId);
  }
  const ids = [...consultar];
  const materiais = new Map<string, {unidade: string; descricao: string}>();
  for (let i = 0; i < ids.length; i += 40) {
    const { data, error } = await db.from("compras_registros")
      .select("id,nome:registro->>nome,unidade:registro->>unidade,especificacao:registro->>especificacao,ativo:registro->ativo")
      .eq("colecao", "mat").eq("apagado", false).in("id", ids.slice(i, i + 40));
    if (error) throw new Error("O cadastro de produtos está indisponível. Tente de novo em instantes.");
    for (const m of data || []) {
      if (!m.nome || !m.unidade || m.ativo === false) continue;
      const descricao = m.nome + (m.especificacao ? " — " + m.especificacao.replace(/\n/g, " · ") : "");
      materiais.set(m.id, {unidade: m.unidade, descricao});
    }
  }
  return itens.map((item, indice) => {
    const anterior = anterioresPorId.get(item.id);
    if (anterior && anterior.materialId === item.materialId && anterior.unid === item.unid) return { ...item, descricao: anterior.descricao };
    const material = materiais.get(item.materialId);
    if (!material) throw new ErroRede("Confira o produto do item " + (indice + 1) + " no cadastro de materiais ativos.");
    if (item.unid !== material.unidade) throw new ErroRede("A unidade do item " + (indice + 1) + " mudou. Confira a quantidade antes de salvar.");
    return { ...item, descricao: material.descricao, unid: material.unidade };
  });
}

function revalidarAcompanhamento(sc: any, ordens: any[], cotacoes: any[], por: string): boolean {
  const expirou = sc.conferenciaAcompanhamento && sc.conferenciaAcompanhamento.base !== baseConferenciaSC(sc, ordens, cotacoes);
  if (expirou) delete sc.conferenciaAcompanhamento;
  const voltou = sc.arquivadoAcompanhamento && !podeArquivarSC(sc, ordens, cotacoes);
  if (voltou) delete sc.arquivadoAcompanhamento;
  if (!expirou && !voltou) return false;
  const movimento = voltou ? "Pedido retornou aos ativos após mudança no saldo." : "Status automático retomado após mudança nos movimentos do pedido.";
  sc.historico = unirPorId(sc.historico, [{id:idNovo(), em:agora(), por, o_que:movimento}]);
  return true;
}

function idValidoAcompanhamento(id: unknown): id is string {
  return typeof id === "string" && id.trim().length > 0 && id.length <= 200;
}

const mesLocal = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" });
function mesDaSolicitacao(sc: any): string {
  if (!sc.criadoEm) return "";
  const data = new Date(sc.criadoEm);
  if (!Number.isFinite(data.getTime())) return "";
  const partes = mesLocal.formatToParts(data);
  return partes.find(p => p.type === "year")?.value + "-" + partes.find(p => p.type === "month")?.value;
}

// Somente os campos vistos durante a decisão chegam do cliente. Os registros
// gravados são reconstruídos com os dados do servidor, inclusive após disputa.
function mesmoJson(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const chaves = Object.keys(a);
  return chaves.length === Object.keys(b).length && chaves.every(k => Object.hasOwn(b,k) && mesmoJson(a[k],b[k]));
}

async function aprovarProposta(body: any, por: string) {
  const { id, fornecedorId, revisao } = body;
  const motivo = txt(body.motivo, 1000);
  if (!idValidoAcompanhamento(id) || !idValidoAcompanhamento(fornecedorId) || !revisao) throw new ErroRede("Confira a cotação e a proposta antes de aprovar.");
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    const { data, error } = await db.rpc("compras_ler_contexto");
    if (error || !data?.hash || !Array.isArray(data.registros)) throw new Error("Não foi possível conferir a cotação e seu saldo.");
    const contexto = data.registros;
    const cot = contexto.find((r: any) => r._col === "cot" && r.id === id);
    if (!cot || cot.apagadoEm) throw new ErroRede("Cotação indisponível.");
    const alvo = "cot-" + id;
    const existente = contexto.find((r: any) => r._col === "oc" && (r.cotacaoId === id || r.id === alvo));
    const f = (cot.fornecedores || []).find((r: any) => r.id === fornecedorId);
    if (cot.situacao === "aprovada" && f?.escolhido && existente && existente.id === cot.ocId && !existente.apagadoEm) {
      return { ok:true, ocId:existente.id, jaAprovada:true };
    }
    if (cot.situacao !== "aberta" || cot.ocId || existente) throw new ErroConferencia("A cotação já foi decidida ou tem uma ordem vinculada. Atualize para conferir.",409);
    const propostas = (cot.fornecedores || []).map(({token: _token, ...restante}: any) => restante);
    if (!mesmoJson(cot.itens,revisao.itens) || !mesmoJson(propostas,revisao.fornecedores)) {
      throw new ErroConferencia("A proposta mudou. Confira novamente os preços, o frete e as condições antes de aprovar.",409);
    }
    if (!f?.respondidoEm) throw new ErroRede("O fornecedor ainda não respondeu.");
    const cotados = cot.itens.filter((i: any) => Number(f.precos?.[i.id]) > 0);
    if (!cotados.length) throw new ErroRede("A proposta não tem itens com preço.");
    const pendentes = cot.itens.filter((i: any) => !(Number(f.precos?.[i.id]) > 0)).map((i:any) => i.id);
    const total = (forn: any) => cot.itens.reduce((s:number,i:any) => s + i.qtd * (forn.precos?.[i.id] || 0), Number(forn.frete) || 0);
    const menor = propostas.some((p: any) => p.respondidoEm && cot.itens.every((i:any) => p.precos?.[i.id] > 0) && total(p) < total(f) - 0.005);
    if (!motivo && (pendentes.length || menor)) throw new ErroRede("Informe o motivo da escolha desta proposta.");
    const cadastro = (f.fornecedorId && await lerUm("forn",f.fornecedorId)) || {};
    const em = agora();
    const evento = (o_que: string) => ({id:idNovo(), em, por, o_que});
    const origens = new Set<string>();
    const anteriores = new Set<string>();
    let origem = cot;
    while (origem && !anteriores.has(origem.id)) {
      anteriores.add(origem.id);
      for (const sid of solicitacoesVinculadas("cot",origem,contexto)) origens.add(sid);
      origem = contexto.find((r:any) => r._col === "cot" && !r.apagadoEm && r.id === origem.cotacaoOrigemId);
    }
    const scs = [...origens].map(sid => contexto.find((r:any) => r._col === "sc" && r.id === sid));
    if (scs.some(sc => !sc || sc.apagadoEm)) throw new ErroRede("Confira a solicitação de origem na lixeira antes de aprovar a compra.");
    const primeira = scs[0]?.os;
    const os = scs.some(sc => sc.vinculoOSAcompanhamento)
      ? (primeira?.numero && scs.every(sc => String(sc.os?.numero) === String(primeira.numero)) ? primeira : null) : cot.os || null;
    const oc: any = {
      id:alvo, cotacaoId:id, scIds:cot.scIds || [], situacao:"rascunho", obraId:cot.obraId, obra:cot.obra, os,
      fornecedorId:f.fornecedorId || "", fornecedor:{nome:cadastro.nome || f.nome, telefone:f.telefone || cadastro.telefone || "",
        contato:f.contato || cadastro.contato || "", email:f.email || cadastro.email || "", cnpj:cadastro.cnpj || f.cnpj || "",
        ie:cadastro.ie || "", endereco:cadastro.endereco || "", origemMubi:cadastro.origemMubi || ""}, dadosBancarios:cadastro.banco || "",
      itens:cotados.map((i:any) => ({id:i.id, origemScId:i.origemScId || (cot.scIds?.length === 1 ? cot.scIds[0] : ""),
        origemScItemId:i.origemScItemId || i.id, materialId:i.materialId, descricao:i.descricao, unid:i.unid, qtd:i.qtd,
        nomeFornecedor:f.itensFornecedor?.[i.id]?.nome || "", codigoFornecedor:f.itensFornecedor?.[i.id]?.codigo || "", preco:f.precos[i.id]})),
      frete:Number(f.frete) || 0, prazoEntrega:f.prazoEntrega || "", condicaoPagamento:f.condicaoPagamento || "", validadeProposta:f.validade || "",
      dataEmissao:new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo"}).format(new Date(em)),
      ipiPerc:0, icmsPerc:0, seguro:0, desconto:0, versao:1, tokenPublico:tokenCurto(), criadoEm:em, criadoPor:por, atualizadoEm:em, atualizadoPor:por,
      historico:[evento("Gerada da cotação " + (cot.codigo || "") + " — " + f.nome + (motivo ? " (" + motivo + ")" : ""))],
    };
    const aprovada = {...cot, situacao:"aprovada", ocId:alvo, itensPendentes:pendentes, atualizadoEm:em, atualizadoPor:por,
      fornecedores:cot.fornecedores.map((p:any) => ({...p, escolhido:p.id === fornecedorId, ...(p.id === fornecedorId ? {motivo} : {})})),
      historico:[...(cot.historico || []), evento("Escolhido " + f.nome + " por " + total(f).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}) + (motivo ? " · " + motivo : ""))]};
    delete aprovada._col;
    validarDocumento("oc",oc,null);
    validarDocumento("cot",aprovada,cot);
    validarCompromissos("oc",oc,null,contexto);
    const ordens = [...contexto.filter((r:any) => r._col === "oc"),oc];
    const cotacoes = [...contexto.filter((r:any) => r._col === "cot" && r.id !== id),aprovada];
    const vinculadas = scs.filter(sc => ordemDaSolicitacao(sc,oc) || (cot.scIds || []).includes(sc.id)).map(sc => {
      const nova = {...sc, ocIds:[...new Set([...(sc.ocIds || []),alvo])], atualizadoEm:em, atualizadoPor:por,
        historico:[...(sc.historico || []),evento("Cotação fechada com " + f.nome + " — virou ordem de compra")]};
      delete nova._col;
      nova.situacao = situacaoSolicitacao(nova,ordens,cotacoes);
      revalidarAcompanhamento(nova,ordens,cotacoes,por);
      return nova;
    });
    const resposta = await db.rpc("compras_aprovar_proposta",{p_contexto_hash:data.hash, p_cot:aprovada, p_oc:oc, p_scs:vinculadas});
    if (resposta.error) throw new Error("Falha ao confirmar a aprovação: " + resposta.error.message);
    if (resposta.data === null) continue;
    if (resposta.data?.id !== alvo) throw new Error("O servidor não confirmou a ordem da cotação.");
    await marcarMudanca(["cot","oc","sc"]);
    return {ok:true, ocId:alvo};
  }
  throw new ErroConferencia("O saldo ou a proposta mudou durante a aprovação. Atualize e confira antes de continuar.",409);
}

/* ── Gravação: onde mora a inteligência do sistema ─────────────────────────── */
async function gravar(col: string, registro: any, por: string, quem?: Quem | null, assinaturaEnvio?: string): Promise<any> {
  if (!Object.hasOwn(COLECOES, col)) throw new ErroRede("Coleção desconhecida: " + col);
  const id = registro.id || idNovo();
  const original = { ...registro };
  delete original._col;
  delete original._pendente;
  const operacao = original._operacao;
  const versaoBase = original._versaoBase;
  delete original._operacao;
  delete original._versaoBase;
  if (col === "oc") { delete original.versao; delete original.osNaEmissao; delete original.osItensNaEmissao; }
  let numeroReservado: number | undefined;
  let solicitacoesAfetadas: string[] = [];
  const atualizar = ["sc", "oc", "cot"].includes(col) ? atualizarNegocio : atualizarRegistro;
  const salvo = await atualizar(col, id, async (antigo, contexto: any[] = []) => {
    const lerRelacionado = async (c: string, chave: string) => contexto.find(r => r._col === c && r.id === chave) || null;
    if (assinaturaEnvio && antigo) {
      if (antigo.assinaturaEnvio !== assinaturaEnvio) throw new ErroConferencia("Este envio já foi registrado com outros dados. Confira o pedido anterior antes de iniciar outro.", 409);
      return null;
    }
    let entrada = { ...original };
    delete entrada.assinaturaEnvio;
    if (assinaturaEnvio) entrada.assinaturaEnvio = assinaturaEnvio;
    if (["sc", "cot", "oc"].includes(col)) {
      if (antigo?.apagadoEm) throw new ErroRede("Este documento está na lixeira. Restaure-o antes de editar.");
      if (entrada.apagadoEm) throw new ErroRede("Use a ação de lixeira para retirar um documento.");
      delete entrada.apagadoEm;
      delete entrada.apagadoPor;
    }
    if (col === "oc" && operacao === "recebimento") {
      if (!antigo || ["rascunho", "cancelada"].includes(antigo.situacao)) throw new ErroRede("A ordem precisa estar emitida para registrar recebimentos.");
      entrada = { id };
      // O recebimento não edita referências do ERP. O gate compara esse campo
      // protegido com o registro atual; ausência no patch não significa remoção.
      // Sempre parte do snapshot do servidor, inclusive após uma disputa CAS.
      if ("referenciasErp" in antigo) entrada.referenciasErp = antigo.referenciasErp;
      for (const k of ["recebimentos", "historico", "nf", "recebidoEm"]) if (k in original) entrada[k] = original[k];
    }
    if (!antigo || col === "sc" || col === "oc") { delete entrada.criadoEm; delete entrada.criadoPor; }
    if (["sc", "oc", "cot"].includes(col)) {
      const vinculo = antigo?.vinculoOSAcompanhamento;
      if (vinculo) {
        if (entrada.vinculoOSAcompanhamento?.em === vinculo.em && Object.hasOwn(entrada, "os") &&
            String(entrada.os?.numero ?? "") !== String(antigo.os?.numero ?? "")) {
          throw new ErroRede("Use Vincular O.S. para trocar a ordem de serviço já conferida.");
        }
        delete entrada.os;
        delete entrada.osNumero;
      }
      delete entrada.vinculoOSAcompanhamento;
      if (Array.isArray(entrada.historico)) {
        const eventosProtegidos = ["vinculoOSAcompanhamento", "recebimentoSemOrdem"];
        const protegidos = new Set((antigo?.historico || []).filter((e: any) => eventosProtegidos.includes(e.evento)).map((e: any) => e.id));
        entrada.historico = entrada.historico.filter((e: any) => e && !eventosProtegidos.includes(e.evento) && !protegidos.has(e.id));
      }
    }
    if (col === "sc") {
      if (antigo?.origem === "planilha de compras" || entrada.origem === "planilha de compras") {
        throw new ErroRede("Use o Acompanhamento para conferir um pedido histórico da planilha.");
      }
      // Estes campos só podem nascer na importação ou nas ações de conferência.
      // Assim, salvar um formulário antigo também preserva seu arquivamento atual.
      delete entrada.planilhaCompras;
      delete entrada.arquivadoAcompanhamento;
      delete entrada.conferenciaAcompanhamento;
      delete entrada.recebimentosSemOrdem;
    }
    registro = quem ? reporEscondidos(quem, col, entrada, antigo) : entrada;
    if (quem) {
      const motivo = motivoRecusa(quem, col, registro, antigo);
      if (motivo) throw new ErroRede(motivo);
    }
    if (col === "oc" && antigo && operacao !== "recebimento") {
      const livres = ["id", "_col", "_pendente", "situacao", "recebimentos", "historico", "nf", "recebidoEm", "encerradaComFalta", "atualizadoEm", "atualizadoPor", "total", "totalLiquido", "codigo", "numero", "tokenPublico"];
      const alterou = Object.keys(registro).some(k => !livres.includes(k) && JSON.stringify(registro[k] ?? null) !== JSON.stringify(antigo[k] ?? null));
      if (alterou && (typeof versaoBase !== "number" || versaoBase !== (antigo.versao || 0))) throw new ErroRede("Esta ordem mudou desde a edição. Atualize e revise os itens antes de salvar; seus recebimentos podem ser reenviados separadamente.");
    }
    const novo: any = { ...(antigo || {}), ...registro, id };
    // Um aparelho pode enviar o vínculo da OC depois da recusa da solicitação.
    if (col === "sc" && antigo && ["recusada", "cancelada"].includes(antigo.situacao) && novo.situacao !== antigo.situacao) {
      throw new ErroRede("Esta solicitação foi encerrada enquanto o pedido estava aberto. Atualize o acompanhamento.");
    }
    if (col === "sc" && quem) {
      // A fila antiga manda a SC mesmo quando a ordem e a aprovação já foram
      // recusadas. Recusar o patch inteiro também evita um histórico de compra falsa.
      const anteriores = new Set(antigo?.ocIds || []);
      for (const oid of (registro.ocIds || [])) {
        if (typeof oid !== "string" || !oid.startsWith("cot-") || anteriores.has(oid)) continue;
        const ordem = await lerRelacionado("oc",oid);
        if (!ordem || ordem.apagadoEm || "cot-" + ordem.cotacaoId !== oid || !ordemDaSolicitacao(novo,ordem)) {
          throw new ErroRede("A ordem da cotação ainda não foi confirmada para esta solicitação. Atualize e confira o vínculo.");
        }
      }
    }
    if (col === "sc" && quem && (antigo?.solicitante?.idPessoa || novo.solicitante?.idPessoa ||
        antigo?.versaoSolicitacao === 2 || novo.versaoSolicitacao === 2)) {
      // Compras em aparelhos antigos sem ID e sem versão continuam no formato
      // original. A pessoa que fez login nem sempre é quem solicitou o material.
      novo.versaoSolicitacao = 2;
      if (!antigo || Object.hasOwn(entrada, "itens")) novo.itens = await itensDoCadastro(novo.itens, antigo?.itens);
      const pessoaOriginal = antigo?.solicitante;
      if (pessoaOriginal?.idPessoa) {
        novo.solicitante = { ...pessoaOriginal, ...novo.solicitante, idPessoa: pessoaOriginal.idPessoa, nome: pessoaOriginal.nome };
      } else {
        const pessoa = await pessoaRH({ idPessoa: String(novo.solicitante?.idPessoa ?? "") });
        if (!pessoa) throw new ErroRede("Confira o ID do solicitante no RH antes de enviar a solicitação.");
        novo.solicitante = { ...novo.solicitante, ...pessoa };
      }
    }
    delete novo._col;
    delete novo._pendente;
    if (col === "oc" && antigo) for (const k of ["criadoEm", "criadoPor", "codigo", "numero", "tokenPublico"]) if (k in antigo) novo[k] = antigo[k];

    for (const campo of CAMPOS_UNIAO) {
      if (antigo && (antigo[campo] || registro[campo])) novo[campo] = unirPorId(antigo[campo], registro[campo]);
    }
    for (const campo of CAMPOS_UNIAO_TEXTO) {
      if (antigo && (antigo[campo] || registro[campo])) {
        novo[campo] = [...new Set([...(antigo[campo] || []), ...(registro[campo] || [])])]
          .filter((x: unknown) => typeof x === "string" && x);
      }
    }

    // Requisições autenticadas vindas da fila de uma versão anterior podem ainda
    // tentar gravar a ordem e a proposta separadamente.
    if (quem && ((col === "oc" && novo.cotacaoId && !antigo) ||
        (col === "cot" && antigo?.situacao !== "aprovada" && novo.situacao === "aprovada"))) {
      throw new ErroRede("Atualize o aplicativo e confirme a proposta em Cotações para gerar a ordem.");
    }
    if (col === "cot" && antigo?.situacao === "aprovada" &&
        (novo.situacao !== "aprovada" || !mesmoJson(novo.itens,antigo.itens) || !mesmoJson(novo.fornecedores,antigo.fornecedores))) {
      throw new ErroRede("A proposta já foi aprovada. Sua composição e a escolha estão encerradas.");
    }
    if (col === "oc" && antigo?.cotacaoId && antigo.cotacaoId !== novo.cotacaoId) throw new ErroRede("A cotação de origem de uma ordem existente não pode ser trocada.");
    if (col === "oc" && novo.cotacaoId) {
      const cotacao = await lerRelacionado("cot", novo.cotacaoId);
      if (!cotacao || cotacao.apagadoEm || cotacao.situacao === "cancelada") throw new ErroRede("A cotação de origem não está disponível.");
      for (const i of novo.itens || []) {
        const originalCot = (cotacao.itens || []).find((x: any) => x.id === i.id);
        if (!originalCot || (i.unid && originalCot.unid && String(i.unid).trim().toLowerCase() !== String(originalCot.unid).trim().toLowerCase())) throw new ErroRede("O item ou unidade não corresponde à cotação de origem. Atualize antes de comprar.");
      }
      if (!antigo) {
        if (id !== "cot-" + novo.cotacaoId) throw new ErroRede("Atualize o aplicativo antes de gerar a ordem desta cotação.");
        const ordens = contexto.filter(r => r._col === "oc");
        if (cotacao.situacao !== "aberta" || (cotacao.ocId && cotacao.ocId !== id) ||
            ordens.some(o => o.cotacaoId === novo.cotacaoId && o.id !== id)) throw new ErroRede("Esta cotação já gerou uma ordem. Abra a ordem existente.");
      } else {
        const identidade = (o: any) => o.fornecedorId || o.fornecedor?.cnpj || o.fornecedor?.nome || "";
        if (antigo.cotacaoId !== novo.cotacaoId || identidade(antigo) !== identidade(novo)) throw new ErroRede("Esta cotação já gerou uma ordem para outro fornecedor. Revise a escolha existente antes de criar outra compra.");
      }
    }
    if (col === "cot" && novo.situacao === "aprovada") {
      const escolhido = (novo.fornecedores || []).filter((f: any) => f.escolhido);
      const ordem = novo.ocId ? await lerRelacionado("oc", novo.ocId) : null;
      if (escolhido.length !== 1 || !ordem || ordem.cotacaoId !== id) throw new ErroRede("Confirme a ordem de compra e uma única proposta escolhida antes de concluir a cotação.");
      const f = escolhido[0];
      if ((f.fornecedorId || f.cnpj || f.nome || "") !== (ordem.fornecedorId || ordem.fornecedor?.cnpj || ordem.fornecedor?.nome || "")) throw new ErroRede("Outro fornecedor já foi escolhido nesta compra. Atualize a cotação para conferir.");
      if (antigo?.situacao === "aprovada" && (antigo.ocId !== novo.ocId ||
          (antigo.fornecedores || []).find((f: any) => f.escolhido)?.id !== f.id)) throw new ErroRede("A proposta vencedora já foi confirmada. Revise a compra existente.");
    }
    if (col === "oc" && novo.situacao !== "rascunho" && !Object.hasOwn(novo,"osNaEmissao")) {
      // A via já emitida conserva o cabeçalho que existia antes de uma edição.
      novo.osNaEmissao = referenciaCurta(antigo && antigo.situacao !== "rascunho" ? antigo.os : novo.os);
      if ((!antigo || antigo.situacao === "rascunho") && novo.situacao !== "cancelada") {
        const refs = referenciasOrdem(novo, contexto.filter(r => r._col === "cot"), contexto.filter(r => r._col === "sc"));
        novo.osItensNaEmissao = (novo.itens || []).map((i: any, n: number) => ({itemId:i.id, os:refs.porItem[n]}));
      }
    }
    validarDocumento(col, novo, antigo);
    await validarRede(col, novo, antigo, lerUm);

    // A situação de uma ordem de compra é DECIDIDA AQUI, depois de juntar os
    // recebimentos dos dois aparelhos. Cada celular só enxerga os recebimentos
    // que ele mesmo conhece: se o estoque registra 40 e o comprador 80 de um
    // pedido de 120, nenhum dos dois via "entregue" — a conta é do servidor.
    //
    // A situação que MANDA é a guardada, não a que veio do navegador: um modal de
    // recebimento aberto há dez minutos trazia o retrato velho e ressuscitava uma
    // compra que o escritório tinha acabado de cancelar.
    const situacaoValida = antigo?.situacao || novo.situacao;
    if (col === "oc") {
      if (antigo?.situacao === "cancelada") novo.situacao = "cancelada";
      if (novo.situacao !== "cancelada" && !["cancelada", "rascunho"].includes(situacaoValida)) {
        const completo = novo.itens.length > 0 && novo.itens.every((i: any) => totalRecebido(novo, i.id) + 0.001 >= i.qtd);
        // Encerrar com falta tem motivo explícito e exige permissão do comprador.
        // Um status enviado pelo aparelho, sozinho, não declara entrega completa.
        if (completo || novo.encerradaComFalta) {
          novo.situacao = "entregue";
          novo.recebidoEm ||= agora();
        } else if (novo.recebimentos?.length) novo.situacao = "parcial";
        else if (novo.situacao === "entregue" && antigo?.situacao !== "entregue") throw new ErroRede("Registre as quantidades recebidas antes de concluir a entrega.");
      }
    }
    if (col === "sc") {
      const ordens = contexto.filter(r => r._col === "oc"), cotacoes = contexto.filter(r => r._col === "cot");
      novo.situacao = situacaoSolicitacao(novo, ordens, cotacoes);
      revalidarAcompanhamento(novo, ordens, cotacoes, por);
    }

    validarCompromissos(col, novo, antigo, contexto);
    if (col === "oc") novo.versao = (antigo?.versao || 0) + 1;

    if (!antigo || !novo.criadoEm) { novo.criadoEm = agora(); novo.criadoPor = por || registro.criadoPor || "—"; }
    novo.atualizadoEm = agora();
    novo.atualizadoPor = por || novo.atualizadoPor || "—";

    const pre = COLECOES[col].pre;
    if (pre && !novo.numero) {
      numeroReservado ??= await proximoNumero(col);
      novo.numero = numeroReservado;
      novo.codigo = pre + "-" + String(novo.numero).padStart(4, "0");

    }
    if (pre && !novo.codigo && novo.numero) novo.codigo = pre + "-" + String(novo.numero).padStart(4, "0");
    if (col === "oc" && !novo.tokenPublico) novo.tokenPublico = tokenCurto();

    // Cada fornecedor convidado ganha um endereço próprio para responder — é o
    // link que vai no WhatsApp. Um token por convite: um fornecedor nunca vê a
    // resposta do outro.
    if (col === "cot") {
      novo.fornecedores = (novo.fornecedores || []).map((f: any) =>
        f && !f.token ? { ...f, token: tokenCurto() } : f);
    }

    solicitacoesAfetadas = solicitacoesVinculadas(col, novo, contexto, antigo);
    return novo;
  });
  if (numeroReservado !== undefined && salvo.numero === numeroReservado) {
    try { await guardarIndiceNumero(col, numeroReservado, id); } catch { /* índice é atalho */ }
  }
  await marcarMudanca(col);
  await atualizarSolicitacoes(solicitacoesAfetadas, por);
  return { ...salvo, _col: col };
}

async function atualizarSolicitacoes(ids: string[], por: string) {
  for (const id of new Set(ids)) {
    await atualizarNegocio("sc", id, async (atual, contexto) => {
      if (!atual || atual.apagadoEm) return null;
      const ordens = contexto.filter(r => r._col === "oc"), cotacoes = contexto.filter(r => r._col === "cot");
      const situacao = situacaoSolicitacao(atual, ordens, cotacoes);
      const novo = { ...atual, situacao };
      const mudou = revalidarAcompanhamento(novo, ordens, cotacoes, por);
      if (!mudou && situacao === atual.situacao) return null;
      novo.atualizadoEm = agora(); novo.atualizadoPor = por;
      if (situacao !== atual.situacao) novo.historico = unirPorId(novo.historico, [
        { id: idNovo(), em: novo.atualizadoEm, por, o_que: "Saldo dos materiais conferido: " + situacao }
      ]);
      return novo;
    });
    await marcarMudanca("sc");
  }
}

/* ── Limpeza do que vem de fora (solicitação pública) ──────────────────────── */
const txt = (v: unknown, max?: number) => String(v == null ? "" : v).slice(0, max || 200).trim();
const num = (v: unknown) => { const n = parseFloat(String(v).replace(",", ".")); return isFinite(n) ? n : 0; };

function limparSolicitacao(r: any) {
  if (Array.isArray(r.itens) && r.itens.length > 40) throw new ErroRede("Inclua até 40 materiais por solicitação.");
  const itens = (Array.isArray(r.itens) ? r.itens : []).map((it: any, i: number) => ({
    id: it.id || idNovo(), n: i + 1,
    descricao: txt(it.descricao, 300),
    unid: txt(it.unid, 10),
    qtd: num(it.qtd),
    obs: txt(it.obs, 200),
  })).filter((it: any) => it.descricao);
  return {
    obraId: txt(r.obraId, 40) || "producao",
    obra: txt(r.obra, 120),
    solicitante: {
      nome: txt(r.solicitante && r.solicitante.nome, 80),
      telefone: txt(r.solicitante && r.solicitante.telefone, 30),
      funcao: txt(r.solicitante && r.solicitante.funcao, 60),
      vendedorMubiId: txt(r.solicitante && r.solicitante.vendedorMubiId, 80),
    },
    setor: txt(r.setor, 60),
    urgencia: ["normal", "urgente", "critica"].includes(r.urgencia) ? r.urgencia : "normal",
    necessidadeEm: txt(r.necessidadeEm, 10),
    justificativa: txt(r.justificativa, 800),
    itens,
    situacao: "nova",
    origem: "link público",
  };
}

/* ══════════════════════════════════════════════════════════════════════════ */
Deno.serve(async (req) => {
  const { json, preflight } = comCors(req);
  const pre = preflight();
  if (pre) return pre;
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "JSON inválido" }, 400); }

  const h = Object.fromEntries(req.headers);
  const token = h["x-token"] || body.token;
  const TOKEN = Deno.env.get("COMPRAS_TOKEN");
  // Segundo token, SÓ do servidor: o COMPRAS_TOKEN viaja no config.js de um
  // repo PÚBLICO — quem lê o GitHub tem ele. Enquanto 'list' e 'getCfg'
  // aceitavam só esse token, qualquer pessoa baixava o banco inteiro (todo
  // fornecedor, todo preço, todo telefone) sem login nenhum. Este aqui nunca
  // sai de secret para secret: quem o usa é o backup do Hub, servidor a
  // servidor. Sem ele configurado, ninguém entra por essa porta.
  const TOKEN_BACKUP = Deno.env.get("COMPRAS_BACKUP_TOKEN");
  const ehBackup = !!TOKEN_BACKUP && token === TOKEN_BACKUP;
  if (!ehBackup && (!TOKEN || token !== TOKEN)) return json({ error: "Não autorizado" }, 401);

  const { action } = body;
  const cfg = await lerCfg();

  // Identidade: o crachá da Central de Acessos no header Authorization.
  const ESCRITAS = ["aprovarProposta", "arquivarAcompanhamento", "restaurarAcompanhamento", "alterarStatusAcompanhamento", "registrarRecebimentoSemOrdem", "vincularOSAcompanhamento", "salvarLote", "apagar", "esvaziarLixeira", "reiniciarNumeracao", "restaurarItem", "salvarCfg", "restaurar"];
  const quem: Quem | null = await identificarPorCracha(req, ESCRITAS.includes(action));
  const autenticado = !!quem;
  // Nome que vai para o histórico: se o acesso é próprio, o nome do cadastro
  // manda — assim ninguém assina no lugar de outro trocando o campo do login.
  const por = (quem && quem.proprio && quem.nome) ||
    txt(h["x-quem"] ? decodeURIComponent(h["x-quem"]) : (body.por || ""), 60) || "—";

  // "list"/"getCfg" entram aqui porque quem chama é o BACKUP DO HUB (painel-
  // backup), servidor-a-servidor com o x-token deste sistema — não há pessoa
  // logada, logo não há crachá. O x-token é o gate: é secret do Supabase, não
  // viaja para navegador nenhum além do próprio app.
  const PUBLICAS = ["ping", "cfgPublico", "vendedoresPublicos", "novaSolicitacao", "andamento", "verPublico",
    "verCotacao", "responderCotacao"];
  // O backup do Hub não tem pessoa logada (é servidor a servidor), então estas
  // duas passam sem crachá — mas SÓ com o token de backup, nunca com o público.
  // 'list' devolve o banco CRU, sem a máscara de leitura — então nem todo mundo
  // logado pode chamá-lo: um solicitante levaria por essa porta todos os preços
  // que a tela dele esconde. Fica com o backup e com a direção.
  const DO_BACKUP = ["list", "getCfg", "diagMubi", "fornecedoresMubi"];
  if (DO_BACKUP.includes(action)) {
    // getCfg: qualquer um logado. 'list' devolve o banco cru e 'diagMubi' fala
    // com o ERP — essas duas ficam com a direção (ou com o token de servidor).
    const podeVerTudo = action === "getCfg" ? autenticado : perfilDe(quem) === "direcao";
    if (!ehBackup && !podeVerTudo) return json({ error: "Não autorizado" }, 401);
  } else if (!PUBLICAS.includes(action) && !autenticado) {
    return json({ error: "Entre de novo: sessão inválida ou vencida.", semSenha: true }, 401);
  }
  if (!PUBLICAS.includes(action) && !DO_BACKUP.includes(action) && !podeFazer(quem, action)) {
    await registrarLog({ acao: "bloqueado: " + action, por, perfil: quem!.perfil });
    return json({ error: "Seu acesso não permite isso. Fale com a direção.", semPermissao: true }, 403);
  }

  try {
    switch (action) {

      // Não devolve se a senha bate: isso virava um oráculo para testar senha
      // em massa sem deixar rastro. Quem quer conferir a senha usa 'entrar'.
      case "ping":
        return json({ ok: true, runtime: "supabase" });

      case "vendedoresPublicos": {
        try{return json({ok:true,...await consultarVendedoresPublicos(),origem:"Mubisys"});}
        catch(e){return json({ok:false,error:(e as Error).message},502);}
      }

      case "conferenciaMubi": {
        // Confirma o papel explicitamente, inclusive para credenciais de backup.
        if (!quem || perfilDe(quem) !== "direcao") return json({ error: "Conferência financeira disponível apenas para a direção." }, 403);
        const revogacao = await db.rpc("acesso_revogado", { p_sistema: "compras", p_sub: quem.id, p_papel: "admin" });
        if (revogacao.error) return json({ error: "Não foi possível confirmar o acesso financeiro. Tente novamente." }, 503);
        if (revogacao.data !== false) return json({ error: "Acesso financeiro indisponível para esta sessão." }, 403);
        try {
          const { recurso, params } = parametrosConferencia(body);
          const r = await consultarMubi(recurso, params);
          return json({ ok: true, ...r, dados: r.dados.map((x: any) => normalizarConferencia(x, body.tipo)), origem: "Mubisys", tipo: body.tipo, inicio: body.inicio, fim: body.fim });
        } catch (e) { return json({ error: (e as Error).message }, 502); }
      }

      /* ── Fornecedores do Mubisys ────────────────────────────────────────────
         Sonda quais endereços da API existem. O kit de conexão só documenta
         ordem-servico e contas-pagar; em vez de chutar o caminho e receber 404
         em silêncio, o servidor pergunta e RELATA — depois a importação é
         escrita em cima do que respondeu de verdade.
         Só a direção chama isto (é diagnóstico, e o ERP é lento). */
      case "diagMubi": {
        const BASE = Deno.env.get("MUBI_BASE_URL") ?? "https://api.mubisys.com/api";
        const KEY = Deno.env.get("MUBI_PUBLIC_KEY") ?? "";
        const TK = Deno.env.get("MUBI_TOKEN") ?? "";
        if (!KEY || !TK) return json({ ok: false, error: "Credenciais do Mubisys não configuradas neste projeto." }, 503);

        const caminhos: string[] = Array.isArray(body.caminhos) && body.caminhos.length
          ? body.caminhos.slice(0, 8).map(String)
          : ["fornecedor", "fornecedores", "pessoa", "pessoas", "cliente", "clientes"];

        const saida: any[] = [];
        for (const c of caminhos) {
          const url = `${BASE}/${KEY}/${c}`;
          try {
            const r = await fetch(url, { headers: { Accept: "application/json", "Access-Token": TK } });
            const txt = await r.text();
            let amostra: any = null;
            try {
              const j = JSON.parse(txt);
              const arr = Array.isArray(j) ? j : (j.data ?? j.items ?? null);
              amostra = Array.isArray(arr)
                ? { quantos: arr.length, campos: arr[0] ? Object.keys(arr[0]).slice(0, 30) : [],
                    envelope: Array.isArray(j) ? null : Object.keys(j).slice(0, 12),
                    paginacao: Array.isArray(j) ? null : j.pagination,
                    primeiro: body.inteiro ? arr[0] : undefined }
                : { chaves: Object.keys(j).slice(0, 20) };
            } catch { amostra = { texto: txt.slice(0, 160) }; }
            saida.push({ caminho: c, status: r.status, amostra });
          } catch (e) {
            saida.push({ caminho: c, erro: String((e as Error).message).slice(0, 120) });
          }
        }
        return json({ ok: true, base: BASE, resultados: saida });
      }

      /* ── Trazer os fornecedores do Mubisys ──────────────────────────────────
         O ERP tem 1299 entidades cadastradas em /fornecedor, 500 por página.
         Uma página POR CHAMADA, de propósito: o Mubisys leva 25-40s por
         requisição e a função tem tempo limitado — varrer tudo aqui dentro
         morreria no meio e perderia até o que já tinha vindo. O app pede
         página a página, mostra o progresso e pode parar.

         Aqui só LÊ e devolve; quem grava é o comprador, escolhendo na tela.
         Importar 1299 cadastros de uma vez encheria a agenda de quem nunca
         vendeu nada para a Impresilk. */
      case "fornecedoresMubi": {
        const BASE = Deno.env.get("MUBI_BASE_URL") ?? "https://api.mubisys.com/api";
        const KEY = Deno.env.get("MUBI_PUBLIC_KEY") ?? "";
        const TK = Deno.env.get("MUBI_TOKEN") ?? "";
        if (!KEY || !TK) return json({ ok: false, error: "Credenciais do Mubisys não configuradas neste projeto." }, 503);

        const pagina = Math.max(1, Number(body.pagina ?? 1) || 1);
        const caminho = body.caminho === "cliente" ? "cliente" : "fornecedor";
        const consulta = await consultarMubi(caminho, { page: String(pagina), per_page: "500" });
        const lista = consulta.dados;
        const pag = { current_page: consulta.pagina, last_page: consulta.paginas, total: consulta.total };
        const soDig = (v: unknown) => String(v ?? "").replace(/\D/g, "");
        // O ERP guarda telefone como +5538988152550; o app trabalha com o
        // número nacional, e é assim que o WhatsApp é montado no resto do sistema.
        const telBR = (v: unknown) => {
          const d = soDig(v);
          if (d.length > 11 && d.slice(0, 2) === "55") {
            const sem = d.slice(2);
            if (sem.length === 10 || sem.length === 11) return sem;
          }
          return d;
        };
        const primeiro = (arr: any, quando: (x: any) => boolean) => {
          const l = Array.isArray(arr) ? arr : [];
          return l.find(quando) ?? l[0] ?? null;
        };

        const fornecedores = lista.map((f: any) => {
          // Prefere o contato/endereço marcado como financeiro: é quem manda
          // nota e cobrança, e é o dado que o comprador precisa ter à mão.
          const ct = primeiro(f.contatos, (c: any) => String(c?.contato_financeiro) === "Sim");
          const en = primeiro(f.enderecos, (e: any) => String(e?.endereco_financeiro) === "Sim");
          const endereco = en
            ? [en.logradouro, en.numero, en.bairro].filter(Boolean).join(", ") +
              (en.cidade ? " — " + en.cidade + (en.estado ? "/" + en.estado : "") : "")
            : "";
          return {
            idMubi: String(f.id ?? ""),
            nome: String(f.razao_social || f.nome_fantasia || "").trim(),
            fantasia: String(f.nome_fantasia ?? "").trim(),
            cnpj: soDig(f.cnpj_cpf),
            ie: String(f.inscricao_estadual ?? "").trim(),
            im: String(f.inscricao_municipal ?? "").trim(),
            contato: String((ct && ct.nome_contato) || "").trim(),
            telefone: telBR((ct && ct.celular) || f.telefone_pri || f.telefone_sec),
            email: String((ct && ct.email) || f.email || "").trim(),
            endereco,
            cep: String((en && en.cep) || "").trim(),
            categorias: String(f.atividade ?? "").trim(),
            classificacao: String(f.classificacao ?? "").trim(),
            ativoNoErp: String(f.status ?? "") === "Ativo",
          };
        }).filter((f: any) => f.nome);

        return json({
          ok: true,
          pagina: Number(pag.current_page ?? pagina),
          paginas: pag.last_page,
          total: Number(pag.total ?? fornecedores.length),
          temMais: consulta.temMais,
          fornecedores,
        });
      }

      // ── Catálogo de produtos do Mubisys ────────────────────────────────────
      // Quem pede material digitava a descrição do zero, e a mesma chapa
      // aparecia como "ACM 3mm", "acm 3 mm branco" e "Chapa ACM". Depois nada
      // casa: nem o histórico de quem já vendeu aquilo, nem a comparação de
      // preço entre cotações.
      //
      // O ERP já tem o catálogo (mesmo recurso que o Painel usa para as
      // categorias de produto). Aqui ele vira uma lista enxuta que o app guarda
      // e usa para completar a digitação -- sugestão, nunca amarra: material
      // que não está no catálogo continua sendo digitado à mão.
      case "produtosMubi": {
        const BASE = Deno.env.get("MUBI_BASE_URL") ?? "https://api.mubisys.com/api";
        const KEY = Deno.env.get("MUBI_PUBLIC_KEY") ?? "";
        const TK = Deno.env.get("MUBI_TOKEN") ?? "";
        if (!KEY || !TK) return json({ ok: false, error: "Credenciais do Mubisys não configuradas neste projeto." }, 503);

        const pagina = Math.max(1, Number(body.pagina ?? 1) || 1);
        const consulta = await consultarMubi(body.catalogo === "materias" ? "materia-prima" : "produto", { page: String(pagina), per_page: "500" });
        const lista = consulta.dados;
        const pag = { current_page: consulta.pagina, last_page: consulta.paginas, total: consulta.total };
        const produtos = lista.map((p: any) => ({
          idMubi: String(p.id ?? ""),
          nome: String(p.nome ?? p.descricao ?? "").trim(),
          tipo: body.catalogo === "materias" ? "materia-prima" : "produto",
          codigo: String(p.codigo ?? p.referencia ?? "").trim(),
          categoria: String(p.categoria ?? "").trim(),
          unidade: String(p.unidade ?? p.unidade_medida ?? "").trim(),
          // SEM preço de propósito. O catálogo serve para padronizar o NOME do
          // material na hora de pedir -- e `podeFazer` libera ação desconhecida
          // por padrão, então esta resposta chega também ao perfil "obra", de
          // quem esta casa esconde valor (ver semValores/CAMPOS_VALOR). Além
          // disso o que o ERP guarda é preço de VENDA: num pedido de compra ele
          // não é referência, é ruído.
        })).filter((p: any) => p.nome);

        return json({
          ok: true,
          pagina: Number(pag.current_page ?? pagina),
          paginas: pag.last_page,
          total: Number(pag.total ?? produtos.length),
          temMais: consulta.temMais,
          produtos,
        });
      }

      case "buscarSolicitanteRH": {
        if (!quem) return json({ error: "Entre no Compras para consultar o RH." }, 401);
        const pessoa = body.idPessoa === undefined
          ? await pessoaRH({ login: quem.id })
          : await pessoaRH({ idPessoa: String(body.idPessoa) });
        return json({ ok: true, pessoa });
      }

      case "arquivarAcompanhamento": {
        const mes = body.mes;
        if (typeof mes !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) throw new ErroRede("Escolha o mês dos pedidos.");
        if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 25 || !body.ids.every(idValidoAcompanhamento)) {
          throw new ErroRede("Selecione de 1 a 25 solicitações por lote.");
        }
        const arquivados: string[] = [], recusados: {id: string; motivo: string}[] = [];
        try {
          for (const id of new Set<string>(body.ids)) {
            try {
              await atualizarNegocio("sc", id, (sc, contexto) => {
                if (!sc || sc.apagadoEm) throw new ErroRede("Solicitação indisponível.");
                if (mesDaSolicitacao(sc) !== mes) throw new ErroRede("O pedido não pertence ao mês selecionado.");
                if (sc.arquivadoAcompanhamento) return null;
                if (!podeArquivarSC(sc, contexto.filter(r => r._col === "oc"), contexto.filter(r => r._col === "cot"))) {
                  throw new ErroRede("O pedido ainda não foi recebido integralmente nem cancelado.");
                }
                const em = agora();
                return { ...sc, arquivadoAcompanhamento: { mes, em, por }, atualizadoEm: em, atualizadoPor: por,
                  historico: unirPorId(sc.historico, [{ id: idNovo(), em, por, o_que: "Arquivado no fechamento de " + mes }]) };
              });
              arquivados.push(id);
            } catch (e) {
              if (!(e instanceof ErroRede)) throw e;
              recusados.push({ id, motivo: e.message });
            }
          }
        } finally {
          if (arquivados.length) await marcarMudanca("sc");
        }
        return json({ ok: true, arquivados, recusados });
      }
      case "restaurarAcompanhamento": {
        if (!idValidoAcompanhamento(body.id)) throw new ErroRede("Informe a solicitação.");
        await atualizarNegocio("sc", body.id, sc => {
          if (!sc || sc.apagadoEm) throw new ErroRede("Solicitação indisponível.");
          if (!sc.arquivadoAcompanhamento) return null;
          const em = agora();
          const novo = { ...sc, atualizadoEm: em, atualizadoPor: por,
            historico: unirPorId(sc.historico, [{ id: idNovo(), em, por, o_que: "Retornou dos arquivados para o acompanhamento" }]) };
          delete novo.arquivadoAcompanhamento;
          return novo;
        });
        await marcarMudanca("sc");
        return json({ ok: true, id: body.id });
      }
      case "alterarStatusAcompanhamento": {
        if (!idValidoAcompanhamento(body.id)) throw new ErroRede("Informe a solicitação.");
        const valido = (v: unknown) => v === null || !!situacaoDoStatusPlanilha(v);
        if (!valido(body.status) || !valido(body.statusAnterior)) throw new ErroRede("Informe os status atual e anterior da conferência.");
        await atualizarNegocio("sc", body.id, (sc, contexto) => {
          if (!sc || sc.apagadoEm) throw new ErroRede("Solicitação indisponível.");
          if (sc.arquivadoAcompanhamento) throw new ErroRede("Restaure o pedido para conferir seu status.");
          const ordens = contexto.filter(r => r._col === "oc"), cotacoes = contexto.filter(r => r._col === "cot");
          const base = baseConferenciaSC(sc, ordens, cotacoes);
          const vigente = sc.conferenciaAcompanhamento?.base === base;
          const anterior = vigente ? sc.conferenciaAcompanhamento.status : null;
          const limparExpirada = !vigente && sc.conferenciaAcompanhamento && body.status === null;
          if (anterior === body.status && !limparExpirada) return null;
          if (anterior !== body.statusAnterior) throw new ErroConferencia("O status mudou em outro aparelho. Atualize para conferir.", 409);
          if (body.status !== null) {
            const motivo = impedimentoStatusSC(sc, body.status, ordens, cotacoes);
            if (motivo) throw new ErroRede(motivo);
          }
          const em = agora();
          const rotulo = body.status === null ? "automático" : body.status || "em branco";
          const novo = { ...sc, atualizadoEm: em, atualizadoPor: por, historico: unirPorId(sc.historico,
            [{id:idNovo(), em, por, o_que:"Status do acompanhamento alterado para " + rotulo}]) };
          if (body.status === null) delete novo.conferenciaAcompanhamento;
          else novo.conferenciaAcompanhamento = { status: body.status, por, em, base };
          return novo;
        });
        await marcarMudanca("sc");
        return json({ ok:true, id:body.id });
      }

      // Conferência física de material comprado fora do fluxo de OC. O cliente
      // informa o total já recebido; o servidor guarda cada ajuste e verifica
      // o saldo e a versão observada sob o mesmo lock usado pelas compras.
      case "registrarRecebimentoSemOrdem": {
        if (!idValidoAcompanhamento(body.id) || !idValidoAcompanhamento(body.itemId) || !idValidoAcompanhamento(body.operacaoId) ||
            !Array.isArray(body.itemBase) || typeof body.recebidoTotal !== "number" || !Number.isFinite(body.recebidoTotal) ||
            body.recebidoTotal < 0 || body.recebidoTotal > 1e9 || typeof body.recebidoAnterior !== "number" ||
            !Number.isFinite(body.recebidoAnterior) || body.recebidoAnterior < 0) throw new ErroRede("Confira o item e a quantidade recebida.");
        const salvo = await atualizarNegocio("sc",body.id,(sc,contexto) => {
          if (!sc || sc.apagadoEm || sc.origem === "planilha de compras") throw new ErroRede("Solicitação indisponível.");
          const eventos = Array.isArray(sc.recebimentosSemOrdem) ? sc.recebimentosSemOrdem : [];
          const anteriorOperacao = eventos.find((e: any) => e.id === body.operacaoId);
          if (anteriorOperacao) {
            if (anteriorOperacao.itemId === body.itemId && anteriorOperacao.qtd === body.recebidoTotal &&
                anteriorOperacao.anterior === body.recebidoAnterior) return null;
            throw new ErroConferencia("Este envio já foi usado com outros dados. Atualize e confira.",409);
          }
          if (sc.arquivadoAcompanhamento) throw new ErroRede("Restaure o pedido antes de registrar o recebimento.");
          if (["cancelada","recusada"].includes(sc.situacao)) throw new ErroRede("Este pedido está encerrado.");
          const item = (sc.itens || []).find((i: any) => i.id === body.itemId);
          if (!item) throw new ErroRede("Material não encontrado no pedido.");
          const itemAtual = [item.id,Number(item.qtd),item.unid || "",item.materialId || "",item.descricao || ""];
          if (!mesmoJson(itemAtual,body.itemBase)) throw new ErroConferencia("O material mudou em outro aparelho. Atualize e confira.",409);
          const recebidoAnterior = totalRecebidoSemOrdem(sc,item.id);
          if (Math.abs(recebidoAnterior - body.recebidoAnterior) > 0.000001) throw new ErroConferencia("O recebimento mudou em outro aparelho. Atualize e confira.",409);
          const ordens = contexto.filter(r => r._col === "oc"), cotacoes = contexto.filter(r => r._col === "cot");
          const conferencia = sc.conferenciaAcompanhamento;
          if (conferencia?.status === "CANCELADO" && conferencia.base === baseConferenciaSC(sc,ordens,cotacoes)) throw new ErroRede("Este pedido está cancelado no acompanhamento.");
          const comprometido = comprometidoEmOrdens(sc,item,ordens);
          if (recebidoAnterior <= 0 && comprometido > 0.001) throw new ErroRede("Este material tem uma ordem de compra. Registre o recebimento nela.");
          const limite = Math.max(0,Number(item.qtd) - comprometido);
          if (body.recebidoTotal > limite + 0.001) throw new ErroRede("A quantidade ultrapassa o saldo sem ordem. Confira as compras vinculadas.");
          if (Math.abs(body.recebidoTotal - recebidoAnterior) < 0.000001) return null;
          const em = agora();
          const evento = {id:body.operacaoId,itemId:item.id,qtd:body.recebidoTotal,anterior:recebidoAnterior,
            descricao:item.descricao || "",unid:item.unid || "",em,por};
          const novo = {...sc,recebimentosSemOrdem:[...eventos,evento],atualizadoEm:em,atualizadoPor:por,
            historico:unirPorId(sc.historico,[{id:idNovo(),em,por,evento:"recebimentoSemOrdem",
              o_que:"Recebimento manual sem ordem · " + (item.descricao || "material") + ": " + recebidoAnterior + " → " + body.recebidoTotal + " " + (item.unid || "")}])};
          novo.situacao = situacaoSolicitacao(novo,ordens,cotacoes);
          return novo;
        });
        await marcarMudanca("sc");
        return json({ok:true,id:body.id,registro:filtrarLeitura(quem,[{...salvo,_col:"sc"}])[0]});
      }

      // O PCP já importa as O.S. do Mubisys. Tanto a busca quanto a confirmação
      // usam essa base e devolvem apenas os dados necessários ao Compras.
      case "buscarOS": {
        const numero = String(body.numero ?? "").replace(/\D/g, "");
        if (!numero) return json({ error: "Informe o número da O.S." }, 400);
        return json({ ok: true, os: await consultarOSPCP(numero) });
      }
      case "vincularOSAcompanhamento": {
        const { tipo, id, numero, numeroAnterior } = body;
        if (!["sc", "cot", "oc"].includes(tipo) || !idValidoAcompanhamento(id)) throw new ErroRede("Escolha o pedido, a cotação ou a ordem de compra.");
        if (typeof numero !== "string" || !/^\d+$/.test(numero)) throw new ErroRede("Informe um único número de O.S.");
        if (numeroAnterior !== null && typeof numeroAnterior !== "string") throw new ErroRede("Informe o vínculo anterior para confirmar a alteração.");
        const os = await consultarOSPCP(numero);
        if (!os) throw new ErroConferencia("O.S. não encontrada no PCP. Confira o número.", 404);
        const salvo = await atualizarNegocio(tipo, id, (atual, contexto) => {
          if (!atual || atual.apagadoEm) throw new ErroConferencia("Registro indisponível.", 404);
          if (temSolicitacaoOrigemOS(tipo, atual, contexto)) {
            throw new ErroConferencia("Este documento tem solicitação de origem. Escolha a solicitação para vincular sua O.S.", 409);
          }
          const anterior = String(atual.os?.numero ?? "").trim() || null;
          if (anterior === numero && atual.vinculoOSAcompanhamento?.numero === numero) return null;
          if (anterior !== numeroAnterior) throw new ErroConferencia("O vínculo de O.S. mudou em outro aparelho. Atualize antes de confirmar.", 409);
          const em = agora();
          const vinculoOSAcompanhamento = { numero, em, por, porId: quem!.id };
          const evento = { id: idNovo(), em, por, porId: quem!.id, evento: "vinculoOSAcompanhamento", de: anterior, para: numero,
            o_que: anterior && anterior !== numero ? "O.S. alterada de " + anterior + " para " + numero : "O.S. " + numero + " conferida no PCP e vinculada" };
          const novo = { ...atual, os, vinculoOSAcompanhamento, historico: unirPorId(atual.historico, [evento]), atualizadoEm: em, atualizadoPor: por };
          if (tipo === "oc" && atual.situacao !== "rascunho" && !Object.hasOwn(atual,"osNaEmissao")) novo.osNaEmissao = referenciaCurta(atual.os);
          if (Object.hasOwn(atual, "osNumero")) novo.osNumero = numero;
          if (tipo === "oc") novo.versao = (atual.versao || 0) + 1;
          return novo;
        });
        await marcarMudanca(tipo);
        return json({ ok: true, tipo, id, os: salvo.os, vinculoOSAcompanhamento: salvo.vinculoOSAcompanhamento });
      }

      case "cfgPublico":
        return json({
          ok: true,
          empresa: { nome: cfg.empresa.nome, nomeCurto: cfg.empresa.nomeCurto },
          obras: (cfg.obras || []).filter((o: any) => o.ativa !== false).map((o: any) => ({ id: o.id, nome: o.nome })),
          setores: cfg.setores,
          unidades: cfg.unidades,
        });

      // Tudo que o painel precisa numa requisição só.
      case "snapshot": {
        // Aplicar a mesma política antes da consulta e de novo nos registros.
        // Uma seleção inteiramente negada não pode virar "todas" em lerTudo.
        const alvo = Array.isArray(body.colecoes) && body.colecoes.length
          ? NOMES_COLECOES.filter(c => body.colecoes.includes(c)) : NOMES_COLECOES;
        const permitidas = filtrarLeitura(quem, alvo.map(_col => ({ _col }))).map(r => r._col);
        const todos = permitidas.length ? await lerTudo(permitidas, NOMES_COLECOES) : [];
        // O celular do solicitante não leva preço nem contrato para casa: o cache fica
        // em texto no aparelho e sobrevive ao desligamento do acesso.
        const registros = filtrarLeitura(quem, todos);
        const cfgSaida = cfgSemSegredo(cfg);
        if (perfilDe(quem) !== "direcao") cfgSaida.usuarios = [];
        const eu = { id: quem!.id, nome: quem!.nome, perfil: quem!.perfil, proprio: quem!.proprio };
        const dados = {cfg: cfgSaida, registros, eu};
        // A revisão da meta é uma dica e pode faltar. Comparar a resposta
        // autorizada inteira, inclusive perfil, preços mascarados e exclusões.
        // O selo não é credencial e nunca dispensa a autorização acima.
        if (body.condicional === true && !body.colecoes) {
          const bytes = new TextEncoder().encode(JSON.stringify(dados));
          const hash = await crypto.subtle.digest("SHA-256", bytes);
          const selo = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
          if (selo === body.selo) return json({ok:true, semMudanca:true, selo, em:agora()});
          return json({ok:true, ...dados, selo, em:agora()});
        }
        return json({ok:true, ...dados, em:agora()});
      }

      // Recusa item a item, NUNCA o pacote inteiro: quem recebe manda o
      // recebimento e a solicitação no mesmo lote, e barrar tudo por causa de
      // um item fazia o app descartar o recebimento junto — trabalho de uma
      // manhã inteira sumindo por causa de uma linha proibida.
      case "aprovarProposta":
        return json(await aprovarProposta(body,por));

      case "salvarLote": {
        const itens = Array.isArray(body.itens) ? body.itens : [];
        if (!itens.length) return json({ ok: true, salvos: [] });
        const salvos: any[] = [];
        const recusados: any[] = [];
        for (const it of itens) {
          if (!it || !it.colecao || !it.registro) continue;
          try { salvos.push(await gravar(it.colecao, it.registro, por, quem)); }
          catch (e) { if (e instanceof ErroRede) recusados.push({ colecao: it.colecao, id: it.registro.id, motivo: e.message }); else throw e; }
        }
        if (recusados.length) {
          await registrarLog({
            acao: "recusou gravação", por, perfil: perfilDe(quem),
            detalhe: recusados.map((r) => r.colecao + ":" + r.motivo).join(" | "),
          });
        }
        await registrarLog({ acao: "salvou", por, qtd: salvos.length, cols: itens.map((i: any) => i.colecao).join(",") });
        return json({ ok: true, salvos: filtrarLeitura(quem, salvos), recusados });
      }

      // Lixeira: marca apagadoEm em vez de sumir com o registro.
      case "apagar": {
        const { colecao, id } = body;
        const r = await lerUm(colecao, id);
        if (!r) return json({ ok: true });
        if (!Object.hasOwn(COLECOES, colecao)) return json({ error: "Coleção inválida" }, 400);
        let solicitacoesAfetadas: string[] = [];
        const atualizar = ["sc", "oc", "cot"].includes(colecao) ? atualizarNegocio : atualizarRegistro;
        await atualizar(colecao, id, (atual, contexto: any[] = []) => {
          if (colecao === "sc" && atual?.origem === "planilha de compras") throw new ErroRede("Use Arquivados para retirar o pedido histórico da tela.");
          if (colecao === "oc" && atual?.recebimentos?.length) throw new ErroRede("Esta ordem já recebeu materiais. Use Encerrar com falta para preservar o recebido.");
          validarRetiradaOrigem(colecao, atual, contexto, true);
          solicitacoesAfetadas = solicitacoesVinculadas(colecao, atual, contexto);
          return atual ? ({ ...atual, apagadoEm: agora(), apagadoPor: por }) : null;
        });
        await atualizarSolicitacoes(solicitacoesAfetadas, por);
        await marcarMudanca(colecao);
        await registrarLog({ acao: "apagou", por, colecao, id, codigo: r.codigo || r.nome });
        return json({ ok: true });
      }

      // Apaga DE VEZ tudo que está na lixeira (o botão em Configurações), junto
      // com os arquivos que só aquele registro usava — senão uma planta de 60MB
      // ficaria ocupando espaço para sempre depois de apagada.
      case "esvaziarLixeira": {
        const { data } = await db.from("compras_registros").select("colecao, id, registro").eq("apagado", true);
        let apagados = 0, arquivos = 0;
        for (const linha of (data || [])) {
          const o = linha.registro as any;
          for (const idArq of arquivosDoRegistro(o)) {
            const meta = await lerUm("_arqmeta", idArq);
            const partes = (meta && meta.partes) || 1;
            const chaves = [idArq + "/meta"];
            for (let i = 0; i < partes; i++) chaves.push(idArq + "/p" + i);
            await apagarArquivo(chaves);
            await apagarDeVez("_arqmeta", idArq);
            arquivos++;
          }
          await apagarDeVez(linha.colecao, linha.id);
          apagados++;
        }
        await registrarLog({ acao: "esvaziou a lixeira", por, qtd: apagados, arquivos });
        return json({ ok: true, apagados, arquivos });
      }

      // Recomeça a numeração de uma coleção (virada de ano, ou depois de
      // limpar os testes).
      case "reiniciarNumeracao": {
        const col = body.colecao;
        if (!COLECOES[col] || !COLECOES[col].pre) return json({ ok: false, error: "Coleção sem numeração" }, 400);
        const proximo = Math.max(1, parseInt(body.proximo, 10) || 1);
        const { data } = await db.from("compras_seq_idx").delete().eq("colecao", col).gte("numero", proximo).select("numero");
        await definirNumeracao(col, proximo - 1);
        await registrarLog({ acao: "reiniciou a numeração", por, colecao: col, proximo });
        return json({ ok: true, proximo, soltas: (data || []).length });
      }

      case "restaurarItem": {
        const { colecao, id } = body;
        const r = await lerUm(colecao, id);
        if (!r) return json({ ok: false, error: "Não encontrado" }, 404);
        if (!Object.hasOwn(COLECOES, colecao)) return json({ error: "Coleção inválida" }, 400);
        const atualizar = ["sc", "oc", "cot"].includes(colecao) ? atualizarNegocio : atualizarRegistro;
        let solicitacoesAfetadas: string[] = [];
        const restaurado = await atualizar(colecao, id, (atual, contexto: any[] = []) => {
          if (!atual) throw new ErroRede("Registro não encontrado");
          const novo = { ...atual, atualizadoEm: agora(), atualizadoPor: por };
          delete novo.apagadoEm; delete novo.apagadoPor;
          validarCompromissos(colecao, novo, atual, contexto);
          solicitacoesAfetadas = solicitacoesVinculadas(colecao, novo, contexto);
          return novo;
        });
        await marcarMudanca(colecao);
        await atualizarSolicitacoes(solicitacoesAfetadas, por);
        return json({ ok: true, registro: restaurado });
      }

      // ── PÚBLICO: a equipe pede material sem senha ───────────────────────────
      case "novaSolicitacao": {
        const limpo: any = limparSolicitacao(body.registro || {});
        let assinatura: string | undefined;
        if (body.chaveEnvio !== undefined) {
          if (typeof body.chaveEnvio !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.chaveEnvio)) throw new ErroRede("Identificação de envio inválida. Reabra o formulário.");
          const conteudo = { ...limpo, itens: limpo.itens.map(({id, ...item}: any) => item) };
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(conteudo)));
          assinatura = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,"0")).join("");
          limpo.id = "link-" + body.chaveEnvio.toLowerCase();
        }
        if(limpo.solicitante.vendedorMubiId){
          const lista=await consultarVendedoresPublicos(),v=lista.vendedores.find(x=>x.id===limpo.solicitante.vendedorMubiId);
          if(!v)return json({ok:false,error:"Vendedor não disponível. Atualize a lista e selecione novamente."},400);
          limpo.solicitante.nome=v.nome;limpo.solicitante.funcao="Vendedor";limpo.solicitante.origemNome="Mubisys";
        }
        if(limpo.itens.some((i:any)=>!Number.isFinite(i.qtd)||i.qtd<=0))return json({ok:false,error:"Informe uma quantidade positiva para cada material."},400);
        if (!limpo.solicitante.nome) return json({ ok: false, error: "Informe seu nome" }, 400);
        if (!limpo.itens.length) return json({ ok: false, error: "Inclua pelo menos um item" }, 400);
        const autor = limpo.solicitante.nome;
        limpo.historico = [{ id: idNovo(), em: agora(), por: autor, o_que: "Solicitação registrada pelo link público" }];
        const salvo = await gravar("sc", limpo, autor, null, assinatura);
        await registrarLog({ acao: "nova solicitação", por: autor, codigo: salvo.codigo, obra: salvo.obra });
        return json({ ok: true, codigo: salvo.codigo, id: salvo.id, numero: salvo.numero });
      }

      // ── PÚBLICO: quadro de andamento da obra ───────────────────────────────
      // Basta abrir o link: a pessoa vê TODOS os pedidos e o que está por
      // chegar. O que NÃO sai daqui: preço unitário, valor da ordem e telefone
      // de quem pediu — informação comercial e dado pessoal de terceiro.
      case "andamento": {
        // Cache de 60s: sem ele, cada abertura varre a base inteira — e esta é
        // uma rota aberta, que pode ser chamada em rajada.
        const { data: cacheLinha } = await db.from("compras_meta").select("valor").eq("chave", "andamento_ativos_v2").maybeSingle();
        const cache = cacheLinha?.valor as any;
        if (cache && cache.em && (Date.now() - new Date(cache.em).getTime()) < 60000) {
          return json({ ok: true, em: cache.em, pedidos: cache.pedidos, doCache: true });
        }

        const todos = await lerTudo(["sc", "oc"], NOMES_COLECOES);
        const ocs = todos.filter((x: any) => x._col === "oc" && !x.apagadoEm);
        const pedidos = todos
          .filter((x: any) => x._col === "sc" && !x.apagadoEm && !x.arquivadoAcompanhamento)
          .sort((a: any, b: any) => String(b.criadoEm || "").localeCompare(String(a.criadoEm || "")))
          .map((s: any) => {
            const compras = ocs.filter((o: any) => ordemDaSolicitacao(s, o));
            const fonte = s.planilhaCompras;
            return {
              codigo: s.codigo, situacao: s.situacao, obra: s.obra, setor: s.setor, urgencia: s.urgencia,
              quem: s.solicitante?.nome || fonte?.solicitanteTexto || "—",
              criadoEm: s.criadoEm, necessidadeEm: s.necessidadeEm, motivoRecusa: s.motivoRecusa,
              statusAcompanhamento: s.conferenciaAcompanhamento?.status ?? (!compras.length ? fonte?.status : undefined),
              materialTexto: fonte?.materialTexto || undefined,
              itens: (s.itens || []).map((i: any) => ({ descricao: i.descricao, qtd: i.qtd, unid: i.unid })),
              compras: compras.map((o: any) => ({
                codigo: o.codigo, situacao: o.situacao,
                fornecedor: o.fornecedor?.nome || "",
                entregaPrevista: o.entregaPrevista, recebidoEm: o.recebidoEm,
              })),
              historico: (s.historico || []).slice(-6).map((x: any) => ({ em: x.em, por: x.por, o_que: x.o_que })),
            };
          });
        const em = agora();
        try {
          await db.from("compras_meta").upsert({ chave: "andamento_ativos_v2", valor: { em, pedidos }, atualizado_em: em });
        } catch { /* sem cache, só fica mais lento */ }
        return json({ ok: true, em, pedidos });
      }

      // ── PÚBLICO: fornecedor abre a OC/OS pelo link do WhatsApp ─────────────
      case "verPublico": {
        const { id } = body;
        const tipo = "oc";
        if (body.tipo && body.tipo !== "oc") return json({ ok: false, error: "Tipo inválido" }, 400);
        const r = await lerUm(tipo, id);
        if (!r || r.apagadoEm) return json({ ok: false, error: "Documento não encontrado" }, 404);
        if (!r.tokenPublico || r.tokenPublico !== body.t) return json({ ok: false, error: "Link inválido" }, 403);
        if (r.situacao === "rascunho") return json({ ok: false, error: "Documento ainda não emitido" }, 403);

        // LISTA BRANCA (nunca lista negra): só sai o que o documento precisa
        // mostrar. Lista negra sempre fica para trás quando um módulo novo passa
        // a guardar campo novo dentro do mesmo registro.
        const campos = ["id", "codigo", "situacao", "obra", "os", "dataEmissao", "entregaPrevista", "fornecedor",
          "localEntrega", "prazoEntrega", "validadeProposta", "modalidade", "condicaoPagamento",
          "formaPagamento", "dadosBancarios", "garantia", "notaFiscalObrigatoria", "itens",
          "ipiPerc", "icmsPerc", "temDifal", "difalValor", "frete", "seguro", "desconto", "total", "totalLiquido", "observacoes"];
        const enxuto: any = {};
        for (const c of campos) if (r[c] !== undefined) enxuto[c] = r[c];

        // Só números e clientes vinculados às linhas desta OC saem no link.
        // Sem ID direto em uma linha antiga, considere também as ligações reversas.
        let scs: any[], cots: any[] = [];
        if (r.itens?.length && r.itens.every((i: any) => i.origemScId)) {
          const ids = [...new Set<string>(r.itens.map((i: any) => i.origemScId))];
          scs = (await Promise.all(ids.map(sid => lerUm("sc",sid)))).filter(Boolean);
        } else {
          const registros = await lerTudo(["sc","cot"], ["sc","cot"]);
          scs = registros.filter(s => s._col === "sc");
          cots = registros.filter(c => c._col === "cot");
        }
        enxuto.os = referenciaCurta(r.os);
        const referenciasOS = referenciasOrdem(r,cots,scs);
        const publico = { empresa: cfg.empresa, assinaturas: cfg.assinaturas, clausulasOC: cfg.clausulasOC };
        return json({ ok: true, registro: enxuto, referenciasOS, cfg: publico });
      }

      // ── PÚBLICO: o fornecedor abre a cotação pelo link ─────────────────────
      case "verCotacao": {
        const c = await lerUm("cot", body.id);
        if (!c || c.apagadoEm) return json({ ok: false, error: "Cotação não encontrada" }, 404);
        const f = (c.fornecedores || []).find((x: any) => x.token && x.token === body.t);
        if (!f) return json({ ok: false, error: "Link inválido" }, 403);
        if (c.situacao === "cancelada") return json({ ok: false, error: "Esta cotação foi cancelada" }, 403);
        // O fornecedor vê SÓ o que precisa: os itens e a resposta dele. Nunca o
        // preço nem o nome dos concorrentes.
        return json({
          ok: true,
          empresa: { nome: cfg.empresa.nome, nomeCurto: cfg.empresa.nomeCurto },
          cotacao: {
            codigo: c.codigo, obra: c.obra, prazoResposta: c.prazoResposta,
            observacoes: c.observacoes, encerrada: c.situacao !== "aberta",
            itens: (c.itens || []).map((i: any) => ({ id: i.id, descricao: i.descricao, unid: i.unid, qtd: i.qtd, nomeFornecedor: (f.itensFornecedor?.[i.id] || {}).nome || "", codigoFornecedor: (f.itensFornecedor?.[i.id] || {}).codigo || "" })),
          },
          minhaResposta: {
            nome: f.nome, contato: f.contato, precos: f.precos || {}, frete: f.frete,
            prazoEntrega: f.prazoEntrega, condicaoPagamento: f.condicaoPagamento,
            validade: f.validade, obs: f.obs, respondidoEm: f.respondidoEm,
          },
        });
      }

      case "responderCotacao": {
        const respondidoEm = agora();
        const histId = idNovo();
        const salvo = await atualizarRegistro("cot", body.id, async c => {
          if (!c || c.apagadoEm) throw new ErroRede("Cotação não encontrada");
          if (c.situacao !== "aberta") throw new ErroRede("Esta cotação já foi encerrada");
          const i = (c.fornecedores || []).findIndex((x: any) => x.token && x.token === body.t);
          if (i < 0) throw new ErroRede("Link inválido");
          const precos: Record<string, number> = {};
          for (const it of (c.itens || [])) {
            const entrada = (body.precos || {})[it.id];
            if (entrada == null || entrada === "") continue;
            const v = typeof entrada === "number" || typeof entrada === "string" ? Number(String(entrada).replace(",", ".")) : NaN;
            if (!Number.isFinite(v) || v < 0) throw new ErroRede("Preço inválido");
            if (v > 0) precos[it.id] = v;
          }
          if (!Object.keys(precos).length) throw new ErroRede("Informe o preço de pelo menos um item");
          const frete = body.frete == null || body.frete === "" ? 0 :
            typeof body.frete === "number" || typeof body.frete === "string" ? Number(String(body.frete).replace(",", ".")) : NaN;
          if (!Number.isFinite(frete) || frete < 0) throw new ErroRede("Frete inválido");
          const f = c.fornecedores[i];
          const total = c.itens.reduce((s: number, it: any) => s + (precos[it.id] || 0) * it.qtd, 0) + frete;
          // Outra resposta mais nova do MESMO convite já venceu esta requisição.
          if (f.respondidoEm && f.respondidoEm > respondidoEm) return c;
          const resposta = { precos, frete, total,
            prazoEntrega: txt(body.prazoEntrega, 60), condicaoPagamento: txt(body.condicaoPagamento, 60),
            validade: txt(body.validade, 40), obs: txt(body.obs, 500), contato: txt(body.contato, 80) || f.contato };
          if (f.respondidoEm && Object.entries(resposta).every(([k, v]) => JSON.stringify(f[k]) === JSON.stringify(v))) return null;
          c.fornecedores[i] = { ...f, ...resposta, respondidoEm };
          c.historico = unirPorId(c.historico, [{ id: histId, em: respondidoEm, por: f.nome || "fornecedor", o_que: "Cotação respondida por " + (f.nome || "—") + ": " + total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) }]);
          c.atualizadoEm = agora();
          validarDocumento("cot", c, null);
          return c;
        });
        await marcarMudanca("cot");
        return json({ ok: true, total: salvo.fornecedores.find((f: any) => f.token === body.t)?.total });
      }

      // ── Configurações ──────────────────────────────────────────────────────
      case "salvarCfg": {
        const novo = { ...cfg, ...(body.cfg || {}) };
        novo.senhaHash = cfg.senhaHash;      // senha só muda pela ação própria
        novo.usuarios = cfg.usuarios || [];  // idem os acessos: o cliente nem vê os hashes
        novo.atualizadoEm = agora();
        novo.atualizadoPor = por;
        await gravarCfg(novo);
        await registrarLog({ acao: "mudou configuração", por });
        return json({ ok: true, cfg: cfgSemSegredo(novo) });
      }

      /* ── Acessos da equipe ─────────────────────────────────────────────────
         Um acesso por pessoa: o histórico passa a dizer QUEM aprovou, e
         desligar alguém não obriga a trocar a senha de todo mundo. */




      // ── Log e backup ───────────────────────────────────────────────────────
      case "log":
        return json({ ok: true, linhas: await lerLog(body.limite || 200) });

      // ── Protocolo do BACKUP DO HUB (painel-backup) ─────────────────────────
      // O Painel puxa cada sistema com {action:"list", after} até nextAfter
      // vir null, e depois {action:"getCfg"}. São as duas únicas ações que ele
      // conhece — o "backup" logo abaixo é o export manual da própria tela e
      // devolve tudo de uma vez, o que estouraria o tempo num sistema grande.
      case "list": {
        const PASSO = 500;
        const de = Number(body.after ?? 0) || 0;
        const { data, error } = await db.from("compras_registros")
          .select("colecao, id, registro, apagado, atualizado_em")
          .order("colecao").order("id").range(de, de + PASSO - 1);
        if (error) throw new Error(error.message);
        const linhas = (data ?? []).map((l: any) => ({ _col: l.colecao, ...l.registro }));
        // nextAfter só quando a página veio CHEIA: página parcial é o fim, e
        // devolver um cursor aqui faria o Painel pedir uma página vazia para
        // sempre (o laço dele só para quando isto vem null).
        return json({ ok: true, registros: linhas, nextAfter: linhas.length === PASSO ? de + PASSO : null });
      }

      case "getCfg": {
        /* O ELENCO SO PARA QUEM ADMINISTRA.
           cfgSemSegredo tira o hash, mas deixa a LISTA de contas: nome, login,
           papel e ativo de todo mundo. Qualquer pessoa logada (ou o backup)
           levava daqui o mapa de quem entra e com que poder -- exatamente o que
           a mascara de leitura das telas esconde. Quem administra ja tem a
           lista pela tela de acessos; para o resto ela nao serve para nada. */
        const limpa = cfgSemSegredo(cfg) as Record<string, unknown>;
        if (!ehBackup && perfilDe(quem) !== "direcao") delete limpa.usuarios;
        return json({ ok: true, cfg: limpa });
      }

      case "backup": {
        const registros = await lerTudo(null, NOMES_COLECOES);
        // O arquivo do backup sai do servidor e vai parar no computador de
        // alguém: nenhum hash de senha viaja junto.
        const limpo = cfgSemSegredo(cfg);
        // A numeração entra no backup: sem ela, uma restauração recomeçaria em
        // SC-0001 e repetiria número de documento que já foi para fornecedor.
        const seq = await lerNumeracao();
        return json({ ok: true, em: agora(), cfg: limpo, registros, seq });
      }

      case "restaurar": {
        if (!Array.isArray(body.registros)) throw new ErroRede("Selecione um backup com a lista de registros.");
        if (body.registros.some((r:any) => !r || !Object.hasOwn(COLECOES,r._col) || !idValidoAcompanhamento(r.id))) throw new ErroRede("Há um registro sem coleção ou identificação válida no backup.");
        const sequencias: Record<string,number> = {};
        for (const [col, dados] of Object.entries(COLECOES)) {
          const chave = "ultimo_" + col;
          if (!dados.pre || !Object.hasOwn(body.seq || {},chave)) continue;
          const n = body.seq[chave]?.n;
          if (!Number.isSafeInteger(n) || n < 0) throw new ErroRede("Numeração inválida no backup.");
          sequencias[col] = n;
        }
        const configuracao: Record<string,unknown> = {};
        for (const chave of ["empresa","obras","setores","unidades","disciplinas","tiposDoc","assinaturas","clausulasOC"]) {
          if (Object.hasOwn(body.cfg || {},chave)) configuracao[chave] = body.cfg[chave];
        }
        const {data,error} = await db.rpc("compras_restaurar_backup",{
          p_registros:body.registros,p_cfg:configuracao,p_sequencias:sequencias,
        });
        if (error || !Number.isInteger(data?.restaurados) || !Number.isInteger(data?.preservados)) {
          throw new Error("A recuperação do backup não foi confirmada. " + (error?.message || ""));
        }
        await marcarMudanca([...new Set<string>(body.registros.map((r:any) => String(r._col)))]);
        await registrarLog({acao:"restaurou backup",por,qtd:data.restaurados,preservados:data.preservados});
        return json({ok:true,...data});
      }

      default:
        return json({ error: "Ação desconhecida: " + action }, 400);
    }
  } catch (e) {
    console.error("[nucleo] erro:", e);
    return json({ error: (e as Error)?.message || String(e) }, e instanceof ErroConferencia ? e.status : e instanceof ErroRede ? 400 : 500);
  }
});
