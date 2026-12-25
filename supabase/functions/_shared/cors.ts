// CORS: o app roda em origens oficiais diferentes do domínio da Edge Function
// (*.supabase.co) — sem estes cabeçalhos o navegador bloqueia a chamada antes
// mesmo de ela chegar aqui. A autorização de verdade continua sendo o TOKEN +
// o crachá nos headers, conferidos dentro da função. A origem só decide se o
// navegador pode LER a resposta; por isso a lista é fechada e o valor nunca é
// "*" nem uma concatenação de origens.
export const ORIGENS_PERMITIDAS = [
  "https://leogpereira-afk.github.io",
  "https://www.minaslab.online",
  "https://minaslab.online",
  "https://domoconstrutora.com.br",
  "https://www.domoconstrutora.com.br",
  "https://impresilk.com.br",
  "https://www.impresilk.com.br",
] as const;

const PERMITIDAS = new Set<string>(ORIGENS_PERMITIDAS);

const CORS_BASE = {
  "access-control-allow-headers": "authorization, apikey, content-type, x-token, x-senha, x-quem",
  "access-control-allow-methods": "POST, OPTIONS",
  "vary": "Origin",
} as const;

export function cabecalhosCors(origem: string | null): Record<string, string> {
  const headers: Record<string, string> = { ...CORS_BASE };
  // Sem Origin (curl, backup servidor-a-servidor) a resposta segue normal:
  // CORS é regra de navegador, não de autorização. Origem fora da lista não
  // é refletida — o navegador bloqueia a leitura, e Vary impede cache cruzado.
  if (origem && PERMITIDAS.has(origem)) {
    headers["access-control-allow-origin"] = origem;
  }
  return headers;
}

export function comCors(req: Request) {
  const cors = cabecalhosCors(req.headers.get("Origin"));
  return {
    json(corpo: unknown, status = 200): Response {
      return new Response(JSON.stringify(corpo), {
        status,
        headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...cors },
      });
    },
    preflight(): Response | null {
      return req.method === "OPTIONS" ? new Response(null, { status: 204, headers: cors }) : null;
    },
  };
}
