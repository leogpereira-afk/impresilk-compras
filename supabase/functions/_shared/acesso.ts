// Quem é quem no COMPRAS, e o que cada um pode fazer. ÚNICO lugar disso.
//
// Diferença para a Domo (de onde este arquivo veio): a identidade não é mais
// senha conferida aqui — é o CRACHÁ da Central de Acessos (equipe-auth), o
// mesmo login do Brief e do PCP. Este arquivo só VALIDA o crachá (HS256 com o
// EQUIPE_JWT_SECRET) e traduz o papel para o perfil interno:
//
//   papel (equipe_contas)  →  perfil interno (herdado da Domo)
//   admin                     direcao      aprova, configura, apaga
//   comprador                 escritorio   cota, emite OC, fornecedores
//   solicitante               obra         pede material, registra recebimento
//
// Os nomes internos "direcao/escritorio/obra" foram MANTIDOS de propósito:
// o motor inteiro (nucleo + telas) foi lapidado em produção na Domo com esses
// nomes, e renomear identificador por estética é como nascem os bugs de porte.

export interface Quem {
  id: string;
  nome: string;
  cargo: string;
  perfil: "direcao" | "escritorio" | "obra";
  proprio: boolean;
}

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const JWT_SECRET = Deno.env.get("EQUIPE_JWT_SECRET") ?? "";
const SISTEMA = "compras";

// Cliente de servico so para a pergunta da revogacao (uma consulta por pessoa
// por minuto). Este arquivo continua sem tocar em dado do Compras.
const sb = createClient(
  Deno.env.get("SUPABASE_URL")!, (Deno.env.get("SB_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))!,
  { auth: { persistSession: false } },
);

const PAPEL_PARA_PERFIL: Record<string, Quem["perfil"]> = {
  admin: "direcao",
  comprador: "escritorio",
  solicitante: "obra",
};

export const PERFIS: Record<string, {
  txt: string; tudo?: boolean; escreve?: string[]; le?: string[]; semPreco?: string[];
}> = {
  direcao: { txt: "Gestão / aprovação", tudo: true },
  escritorio: { txt: "Compras / cotação", tudo: false },
  obra: {
    txt: "Solicitante",
    tudo: false,
    escreve: ["sc", "oc"],
    le: ["sc", "oc", "forn", "equipe", "doc", "proj", "trein", "mat", "transp"],
    semPreco: ["oc", "cot"],
  },
};

// Gestão de contas saiu daqui: quem cria/troca senha é a equipe-auth (Central).
export const ACOES_DIRECAO = ["salvarCfg", "esvaziarLixeira", "reiniciarNumeracao",
  "restaurar", "restaurarItem", "log", "backup", "diagMubi", "fornecedoresMubi", "conferenciaMubi"];

export const ACOES_NEGADAS_OBRA = ["aprovarProposta", "apagar", "arquivarAcompanhamento", "restaurarAcompanhamento", "alterarStatusAcompanhamento", "registrarRecebimentoSemOrdem", "vincularOSAcompanhamento"];

/* ── Crachá ─────────────────────────────────────────────────────────────────
   Payload: { sis, sub, nome, papel, iat, exp } assinado pela equipe-auth. */
const enc = new TextEncoder();
const b64urlBytes = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

async function chaveHmac(segredo: string) {
  return await crypto.subtle.importKey("raw", enc.encode(segredo),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const CACHE_REVOG = new Map<string, { ate: number; revogado: boolean }>();
async function crachaRevogado(sub: string, papel: string, escrita = false): Promise<boolean> {
  if (!sub) return false;
  const chave = `${papel}:${sub}`;
  const agora = Date.now();
  const emCache = CACHE_REVOG.get(chave);
  if (!escrita && emCache && emCache.ate > agora) return emCache.revogado;
  try {
    const { data, error } = await sb.rpc("acesso_revogado", {
      p_sistema: SISTEMA, p_sub: sub, p_papel: papel,
    });
    if (error) throw new Error(error.message);
    if (typeof data !== "boolean") throw new Error("Resposta de acesso inválida");
    const revogado = data;
    CACHE_REVOG.set(chave, { ate: agora + 60_000, revogado });
    return revogado;
  } catch (e) {
    console.error("[revogacao] indisponivel:", (e as Error)?.message);
    return true; // indisponibilidade nunca autoriza gravação ou leitura privada
  }
}

export async function identificarPorCracha(req: Request, escrita = false): Promise<Quem | null> {
  if (!JWT_SECRET) return null; // sem segredo configurado, ninguém entra — fail closed
  const m = (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const p = m[1].split(".");
  if (p.length !== 3) return null;
  const ok = await crypto.subtle.verify("HMAC", await chaveHmac(JWT_SECRET),
    b64urlBytes(p[2]), enc.encode(`${p[0]}.${p[1]}`));
  if (!ok) return null;
  try {
    const corpo = JSON.parse(new TextDecoder().decode(b64urlBytes(p[1])));
    if (!corpo.exp || corpo.exp < Math.floor(Date.now() / 1000)) return null;
    if (corpo.sis !== SISTEMA) return null; // crachá do Brief não abre o Compras
    const perfil = PAPEL_PARA_PERFIL[String(corpo.papel)] ?? "obra";
    /* "Esse cracha ainda vale?" -- a pergunta que esta porta nao fazia. O cracha
       dura 30 dias no aparelho; desativar alguem na tela de Acessos so tinha
       efeito quando ele vencia. A regra mora no BANCO (public.acesso_revogado),
       a mesma que as portas dos outros sete consultam: as functions estao em
       cinco repositorios e um arquivo compartilhado viraria doze copias
       envelhecendo caladas. Leitura usa cache de 60s; gravação sempre confirma
       no banco. Falha na consulta recusa o acesso. */
    if (await crachaRevogado(String(corpo.sub), String(corpo.papel ?? ""), escrita)) return null;
    return { id: String(corpo.sub), nome: String(corpo.nome || corpo.sub), cargo: "", perfil, proprio: true };
  } catch { return null; }
}

// Sem hash no cfg (a senha mora na equipe_contas), mas a limpeza continua:
// se algum campo sensível entrar no cfg um dia, ele não sai daqui por engano.
export function cfgSemSegredo(cfg: any) {
  const c = { ...(cfg || {}) };
  delete c.senhaHash;
  c.usuarios = ((cfg && cfg.usuarios) || []).map((u: any) => {
    const x = { ...u };
    delete x.hash;
    return x;
  });
  return c;
}

export const perfilDe = (quem: Quem | null) => (quem && PERFIS[quem.perfil]) ? quem.perfil : "obra";

// Os campos que a leitura esconde de quem não pode ver preço.
const CAMPOS_VALOR = ["preco", "total", "totalLiquido", "totalBruto", "desconto", "frete",
  "valor", "liquido", "bruto", "retencao", "adiantamento", "condicaoPagamento", "banco",
  "dadosBancarios", "seguro", "difalValor", "tokenPublico", "token"];

/* ── O que o solicitante pode mexer em cada coleção ─────────────────────────
   Esconder a tela no menu não protege nada: a porta é o servidor. */
const CAMPOS_OBRA: Record<string, string[]> = {
  // 'nf' e 'recebidoEm' são gravados pela MESMA tela de recebimento (o número
  // da nota que veio na caixa, e a hora em que a entrega fechou completa).
  // Sem eles aqui, o pacote inteiro era recusado por causa de um campo.
  oc: ["recebimentos", "historico", "situacao", "nf", "recebidoEm",
    "atualizadoEm", "atualizadoPor"],
};

const igual = (a: unknown, b: unknown) =>
  JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);

/* O solicitante RECEBE o registro sem preço (filtrarLeitura → semValores). Se
   ele mexe em qualquer coisa e devolve o pacote, os campos escondidos voltam
   ausentes — e isso quebrava dos dois lados ao mesmo tempo:

     • na comparação, `itens` sem preço != `itens` com preço, e o servidor
       recusava com 'solicitante não altera "itens" em oc'. Como a fila já tinha
       tirado a entrada, não havia reenvio: o recebimento (e a foto) se perdia.
     • se a comparação fosse simplesmente afrouxada, seria pior — em gravar(),
       `{ ...antigo, ...registro }` sobrescreve `itens` inteiro, e o preço de
       cada item seria APAGADO do banco pelo celular de quem nem pode vê-lo.

   Então, antes de comparar e antes de gravar, o servidor repõe do registro
   guardado exatamente o que a máscara tinha tirado. Quem não vê um campo não
   consegue mudá-lo — nem de propósito, nem sem querer. */
export function reporEscondidos(quem: Quem | null, colecao: string, registro: any, atual: any): any {
  const p = PERFIS[perfilDe(quem)];
  if (!p || p.tudo || !atual) return registro;
  if (!(p.semPreco || []).includes(colecao)) return registro;
  return repor(atual, registro);
}

function repor(guardado: any, veio: any): any {
  if (Array.isArray(veio)) {
    // Itens casam por id: a ordem pode mudar, e item novo (sem par) fica como veio.
    const porId = new Map((Array.isArray(guardado) ? guardado : [])
      .filter((x: any) => x && x.id).map((x: any) => [x.id, x]));
    return veio.map((x: any) => (x && x.id && porId.has(x.id)) ? repor(porId.get(x.id), x) : x);
  }
  if (!veio || typeof veio !== "object" || !guardado || typeof guardado !== "object") return veio;
  const saida: any = { ...veio };
  for (const [k, v] of Object.entries(guardado)) {
    if (k in veio) saida[k] = repor(v, veio[k]);
    else if (CAMPOS_VALOR.includes(k)) saida[k] = v;   // sumiu por causa da máscara: volta
  }
  return saida;
}

// Devolve '' quando pode, ou o motivo da recusa.
export function motivoRecusa(quem: Quem | null, colecao: string, registro: any, atual: any): string {
  const perfil = perfilDe(quem);
  if (perfil !== "direcao" && !igual(registro.referenciasErp, atual?.referenciasErp)) return "somente a direção altera referências do ERP";
  if (perfil !== "obra") return "";

  const escreve = PERFIS.obra.escreve!;
  if (!escreve.includes(colecao)) return "solicitante não grava " + colecao;

  if (colecao === "sc") {
    if (atual && atual.situacao !== "nova") return "a solicitação já saiu da fila";
    if (registro.situacao && registro.situacao !== "nova") return "solicitante não aprova a própria solicitação";
    const editaveis = ["id", "obraId", "obra", "os", "osNumero", "solicitante", "setor", "urgencia", "necessidadeEm", "justificativa", "itens", "situacao", "origem", "historico", "atualizadoEm", "atualizadoPor"];
    for (const k of Object.keys(registro)) {
      if (editaveis.includes(k) || (k === "versaoSolicitacao" && !atual && registro[k] === 2)) continue;
      const vinculoVazioNovo = !atual && ["ocIds", "cotIds"].includes(k) && Array.isArray(registro[k]) && !registro[k].length;
      if (!vinculoVazioNovo && !igual(registro[k], atual?.[k])) return 'solicitante não altera "' + k + '" em sc';
    }
    return "";
  }

  if (!atual) return "solicitante não cria ordem de compra";
  if (colecao === "oc") {
    if (["rascunho", "cancelada"].includes(atual.situacao) && registro.situacao && registro.situacao !== atual.situacao) return "solicitante não conclui uma ordem em rascunho ou cancelada";
    if (registro.situacao && registro.situacao !== atual.situacao &&
        !["parcial", "entregue"].includes(registro.situacao)) return "solicitante só registra recebimentos";
    if (["rascunho", "cancelada"].includes(atual.situacao) &&
        !igual(registro.recebimentos ?? atual.recebimentos, atual.recebimentos)) return "solicitante não recebe uma ordem em rascunho ou cancelada";
    // A foto pendente pode ser anexada depois; as quantidades e a autoria de
    // um recebimento existente são imutáveis para quem apenas recebe.
    for (const r of (registro.recebimentos || [])) {
      const a = (atual.recebimentos || []).find((x: any) => x.id === r.id);
      if (!a) continue;
      for (const k of Object.keys(r)) {
        if (["fotos", "fotosPendentes"].includes(k)) continue;
        if (!igual(r[k], a[k])) return "solicitante não altera recebimento já registrado";
      }
      if ((a.fotos || []).some((f: string) => !(r.fotos || []).includes(f))) return "solicitante não remove fotos do recebimento";
    }
  }

  const permitidos = CAMPOS_OBRA[colecao] || [];
  for (const k of Object.keys(registro)) {
    if (permitidos.includes(k) || k === "id") continue;
    if (!igual(registro[k], atual[k])) return 'solicitante não altera "' + k + '" em ' + colecao;
  }
  return "";
}

export function podeFazer(quem: Quem | null, action: string): boolean {
  if (!quem) return false;
  const perfil = perfilDe(quem);
  if (perfil === "direcao") return true;
  if (ACOES_DIRECAO.includes(action)) return false;
  if (perfil === "obra" && ACOES_NEGADAS_OBRA.includes(action)) return false;
  return true;
}

/* ── Leitura: o celular do solicitante não leva preço para casa ────────────── */
function semValores(o: any): any {
  if (Array.isArray(o)) return o.map(semValores);
  if (!o || typeof o !== "object") return o;
  const saida: any = {};
  for (const [k, v] of Object.entries(o)) {
    if (CAMPOS_VALOR.includes(k)) continue;
    saida[k] = semValores(v);
  }
  return saida;
}

/* semValores é lista de CHAVES — e dinheiro também mora dentro de TEXTO. As
   linhas do histórico são escritas assim: 'Cotação registrada: Fulano — R$
   1.234,00' e 'Ordem emitida — R$ 8.900'. Tirar o campo `total` e deixar o
   histórico intacto é fechar a porta e deixar a janela aberta: o celular do
   solicitante levava para casa o preço de cada compra e de cada concorrente. */
const RE_DINHEIRO = /R\$\s*-?[\d.]+(?:,\d{1,2})?/g;

function semDinheiroNoTexto(o: any): any {
  if (typeof o === "string") return o.replace(RE_DINHEIRO, "R$ •••");
  if (Array.isArray(o)) return o.map(semDinheiroNoTexto);
  if (!o || typeof o !== "object") return o;
  const saida: any = {};
  for (const [k, v] of Object.entries(o)) saida[k] = semDinheiroNoTexto(v);
  return saida;
}

export function filtrarLeitura(quem: Quem | null, registros: any[]): any[] {
  const p = PERFIS[perfilDe(quem)];
  if (!p || p.tudo || !p.le) return registros;
  return registros
    .filter((r) => p.le!.includes(r._col))
    .map((r) => {
      if (!(p.semPreco || []).includes(r._col)) return r;
      const limpo = semValores(r);
      delete limpo.medicoes;
      delete limpo.aditivos;
      if (Array.isArray(limpo.historico)) limpo.historico = semDinheiroNoTexto(limpo.historico);
      return limpo;
    });
}
