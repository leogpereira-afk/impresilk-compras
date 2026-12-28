/* App — casca do sistema: menu lateral, roteador, painel inicial,
   configurações e as telas públicas (equipe e fornecedor). */

/* ── Rotas ─────────────────────────────────────────────────────────────────── */
const PUBLICAS = ['solicitar', 'acompanhar', 'ver', 'cotar'];

/* ── Perfis de acesso ──────────────────────────────────────────────────────────
   Espelho do que o servidor faz valer (nucleo.mjs). Aqui é só para não mostrar
   à pessoa botão que ela não pode apertar — quem tranca a porta é o servidor. */
const PERFIS_APP = {
  direcao: {
    txt: 'Direção',
    desc: 'Faz tudo, inclusive criar acessos, mexer nas configurações e apagar.',
    telas: null   // null = todas
  },
  escritorio: {
    txt: 'Compras',
    desc: 'O dia a dia inteiro de compras: cota, negocia, emite ordem e cobra o ' +
      'fornecedor. Não cria acessos, não mexe nas configurações e não esvazia a lixeira.',
    telas: ['painel', 'acompanhamento', 'solicitacoes', 'cotacoes', 'compras', 'recebimento',
      'fornecedores', 'transportadoras', 'materiais', 'catalogos', 'manuais', 'treinamentos', 'acessos', 'config']
  },
  obra: {
    txt: 'Solicitante (produção / instalação)',
    desc: 'Pede material, registra o recebimento e consulta catálogo, manual e ' +
      'treinamento. Não aprova compra, não vê preço de cotação e não apaga nada.',
    // 'config' entra para TODOS: era por ali que a pessoa trocava a própria
    // senha, e a tela mostra a cada perfil só os cartões que são dele.
    telas: ['painel', 'acompanhamento', 'solicitacoes', 'recebimento', 'catalogos', 'manuais', 'treinamentos', 'config']
  }
};

const perfilAtual = () => PERFIS_APP[S.perfil] ? S.perfil : 'obra';
const ehDirecao = () => perfilAtual() === 'direcao';
function podeVer(rota) {
  if (rota === 'conferencia') return perfilAtual() === 'direcao';
  const p = PERFIS_APP[perfilAtual()];
  return !p.telas || p.telas.includes(rota);
}

function rotaAtual() {
  const h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
  const partes = h.split('/').filter((x) => x !== '');
  return { tela: partes[0] || 'painel', args: partes.slice(1) };
}

async function irPara(r) {
  const destino = '#/' + r;
  if (destino === location.hash) return;
  if (!await permitirSaidaEdicao()) return;
  location.hash = destino;
}
let _rotaRenderizada = location.hash || '#/painel';
let _chaveRascunho = '';
let _saidaPendente = false;
function limparRascunhoEdicao() {
  S.formSujo = false;
  try { if (_chaveRascunho) sessionStorage.removeItem(_chaveRascunho); } catch { /* indisponível */ }
}
async function permitirSaidaEdicao() {
  if (!S.formSujo) return true;
  if (_saidaPendente) return false;
  _saidaPendente = true;
  try {
    const sair = await confirmar('Há alterações não salvas nesta ordem. Deseja descartá-las e sair?', {ok:'Descartar e sair',cancelar:'Continuar editando',perigo:true});
    if (sair) limparRascunhoEdicao();
    return sair;
  } finally { _saidaPendente = false; }
}
function protegerEdicaoOC() {
  const form = document.getElementById('fOC');
  if (!form) return;
  _chaveRascunho = 'compras_rascunho:' + (S.usuarioId || S.quem) + ':' + location.hash;
  const capturar = () => {
    const campos = [...form.querySelectorAll('[data-campo],#selForn')].filter(e => !e.closest('[data-item]')).map(e=>({chave:e.dataset.campo||e.id,valor:e.value,marcado:e.checked}));
    const itens = [...form.querySelectorAll('[data-item]')].map(e=>({meta:{...e.dataset},campos:[...e.querySelectorAll('[data-i]')].map(x=>({chave:x.dataset.i,valor:x.value}))}));
    return {campos,itens,em:new Date().toISOString()};
  };
  const aviso = document.createElement('div');
  aviso.className = 'aviso info'; aviso.id = 'edicaoAviso'; aviso.setAttribute('role','status'); aviso.hidden = true;
  form.prepend(aviso);
  const guardar = () => {
    S.formSujo = true; aviso.hidden = false;
    try { sessionStorage.setItem(_chaveRascunho, JSON.stringify(capturar())); aviso.textContent = 'Alterações não salvas. Rascunho recuperável nesta aba; use Salvar para guardar a ordem.'; }
    catch { aviso.textContent = 'Alterações não salvas. Não foi possível guardar rascunho nesta aba; mantenha a tela aberta até salvar.'; }
  };
  form.addEventListener('input', e=>{if(!e.target.matches('[type=search]'))guardar();});
  form.addEventListener('change', guardar);
  form.addEventListener('click', e=>{if(e.target.closest('[data-tirar],#maisItem'))guardar();});
  let anterior;
  try { anterior = JSON.parse(sessionStorage.getItem(_chaveRascunho)||'null'); } catch { /* inexistente */ }
  if (anterior && Array.isArray(anterior.campos) && Array.isArray(anterior.itens)) {
    aviso.hidden = false; aviso.textContent = 'Existe um rascunho desta ordem guardado nesta aba. ';
    const recuperar = document.createElement('button'); recuperar.className='btn pequeno'; recuperar.textContent='Recuperar rascunho';
    const descartar = document.createElement('button'); descartar.className='btn pequeno'; descartar.textContent='Descartar rascunho';
    aviso.append(recuperar,descartar);
    recuperar.onclick=()=>{
      const sel=form.querySelector('#selForn'), fornecedor=anterior.campos.find(x=>x.chave==='selForn');
      if(sel && fornecedor){sel.value=fornecedor.valor;sel.dispatchEvent(new Event('change',{bubbles:true}));}
      for(const e of form.querySelectorAll('[data-campo],#selForn')){
        if(e.closest('[data-item]'))continue;
        const x=anterior.campos.find(x=>x.chave===(e.dataset.campo||e.id));
        if(x){e.value=x.valor; if(e.type==='checkbox')e.checked=!!x.marcado;}
      }
      const caixa=form.querySelector('#itensOC');
      if(caixa){
        caixa.innerHTML=anterior.itens.map(x=>linhaItem(Object.assign(Object.fromEntries(x.campos.map(c=>[c.chave,c.valor])),{id:x.meta.id,origemScId:x.meta.origemScId,origemScItemId:x.meta.origemScItemId,nomeFornecedor:x.meta.nomeFornecedor,codigoFornecedor:x.meta.codigoFornecedor}),true)).join('');
        for(const [i,row] of [...caixa.querySelectorAll('[data-item]')].entries())for(const e of row.querySelectorAll('[data-i]')){
          const x=anterior.itens[i].campos.find(x=>x.chave===e.dataset.i);if(x)e.value=x.valor;
        }
        ligarItens(caixa,true); ligarRotulosRede(caixa);
      }
      const difal=form.querySelector('#ocDifal');if(difal)difal.dispatchEvent(new Event('change',{bubbles:true}));
      recalcularOC();guardar();
      toast('Rascunho recuperado. Confira fornecedor, banco e vínculo da O.S. antes de salvar.');
    };
    descartar.onclick=()=>{limparRascunhoEdicao();aviso.hidden=true;};
  }
}
window.addEventListener('beforeunload', e=>{if(S.formSujo){e.preventDefault();e.returnValue='';}});
document.addEventListener('click', e=>{
  const a=e.target.closest && e.target.closest('a[href^="#/"]');
  if(a && S.formSujo && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey){e.preventDefault();irPara(a.getAttribute('href').slice(2));}
},true);


/* ── Menu ──────────────────────────────────────────────────────────────────── */
const MENU = [
  { grupo: 'Compras' },
  { rota: 'painel', icone: '◧', texto: 'Painel' },
  { rota: 'solicitacoes', icone: '📋', texto: 'Solicitações', bolha: () => lista('sc').filter((s) => solicitacaoOperacional(s) && s.situacao === 'nova').length },
  { rota: 'acompanhamento', icone: '▤', texto: 'Acompanhamento' },
  { rota: 'cotacoes', icone: '💵', texto: 'Cotações', bolha: () => lista('cot').filter((c) => c.situacao === 'aberta').length },
  { rota: 'compras', icone: '🧾', texto: 'Ordens de compra', bolha: () => lista('oc').filter((o) => ['emitida', ...SIT_ESPERANDO].includes(o.situacao)).length },
  { rota: 'recebimento', icone: '📦', texto: 'Recebimento', bolha: () => lista('oc').filter((o) => SIT_ESPERANDO.includes(o.situacao)).length },
  { rota: 'conferencia', icone: '🔎', texto: 'Conferência ERP' },
  { grupo: 'Rede de suprimentos' },
  { rota: 'transportadoras', icone: '🚚', texto: 'Transportadoras' },
  { rota: 'materiais', icone: '📦', texto: 'Produtos e materiais' },
  { rota: 'fornecedores', icone: '🏢', texto: 'Fornecedores' },
  // Acervo da comunicação visual: catálogo do que os fornecedores vendem,
  // manual do que a fábrica usa, e o treinamento de quem opera.
  { grupo: 'Acervo' },
  { rota: 'catalogos', icone: '📚', texto: 'Catálogos' },
  { rota: 'manuais', icone: '📘', texto: 'Manuais', bolha: () => docsVencendo(30).length },
  { rota: 'treinamentos', icone: '🎓', texto: 'Treinamentos' },
  { grupo: 'Sistema' },
  { rota: 'acessos', icone: '🔑', texto: 'Links para fornecedor' },
  // Os acessos da equipe moram DENTRO de Configurações: é configuração, e o
  // menu antes prometia "Minha senha" e abria a tela de gerenciar todo mundo.
  { rota: 'config', icone: '⚙️', texto: 'Configurações' }
];

/* ── Casca ─────────────────────────────────────────────────────────────────── */
function montarShell() {
  const app = document.getElementById('app');
  if (app.dataset.shell === '1') return;
  app.dataset.shell = '1';
  app.innerHTML =
    '<div class="app">' +
      '<aside class="lateral" id="lateralMenu">' +
        '<div class="marca"><img src="icons/logo-impresilk.png" alt="Impresilk" width="190"><small>Compras e suprimentos</small></div>' +
        '<nav class="menu" id="menu"></nav>' +
        '<div class="rodape-lateral" id="rodapeLateral"></div>' +
      '</aside>' +
      '<a class="pular-conteudo" href="#pagina">Ir para o conteúdo</a><main class="conteudo">' +
        '<header class="topo silk-faixa" data-tom="petroleo">' +
          '<button class="hamburguer" id="btnMenu" aria-label="Menu">☰</button>' +
          '<img class="silk-imagem" src="icons/silk-compacto.webp" alt="" width="72" height="80"><div class="silk-texto"><p class="silk-contexto">IMPRESILK · COMPRAS</p><h1 id="tituloTela">Painel</h1><div class="sub" id="subTela"></div></div>' +
          '<div class="dir silk-acoes" id="acoesTopo"></div>' +
        '</header>' +
        '<div class="pagina" id="pagina" tabindex="-1"></div>' +
      '</main>' +
    '</div>';

  document.querySelector('.pular-conteudo').addEventListener('click',e=>{e.preventDefault();document.getElementById('pagina').focus();});
  document.getElementById('btnMenu').addEventListener('click', () => {
    document.body.classList.toggle('menu-aberto'); sincronizarMenuAcessivel();
    if(document.body.classList.contains('menu-aberto'))document.querySelector('#menu a')?.focus();
  });
  document.getElementById('menu').addEventListener('click', (e) => {
    if (e.target.closest('a')) {document.body.classList.remove('menu-aberto');sincronizarMenuAcessivel();}
  });
}

function iconeAtalho(tipo) {
  const desenhos = {
    painel: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
    list: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM9 12h6M9 16h6',
    pedidos: 'M3 4h3l2 12h11l2-9H7M10 20h.1M18 20h.1',
    receber: 'M4 14v5h16v-5M12 3v12M7 10l5 5 5-5',
    menu: 'M4 6h16M4 12h16M4 18h16',
    mais: 'M5 12h.1M12 12h.1M19 12h.1',
    dinheiro: 'M4 19V7M4 19h16M7 14l4-4 3 2 6-7M15 5h5v5',
    arquivos: 'M3 5h7l2 3h9v11H3z',
  };
  return '<svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="' +
    (tipo === 'mais' ? '4' : '1.85') + '" stroke-linecap="round" stroke-linejoin="round"><path d="' + desenhos[tipo] + '"/></svg>';
}

function atalhosCompras() {
  const menu = document.getElementById('menu');
  const corpo = menu?.closest?.('.app');
  if (!corpo) return;
  let barra = corpo.querySelector('.imp-atalhos');
  if (!barra) {
    barra = document.createElement('nav');
    barra.className = 'imp-atalhos';
    barra.setAttribute('aria-label','Atalhos de Compras');
    corpo.append(barra);
  }
  const prioridades = [
    ['painel','Painel','painel'], ['solicitacoes','Solicitações','list'],
    ['cotacoes','Cotações','dinheiro'], ['compras','Ordens','pedidos'],
    ['recebimento','Receber','receber'], ['acompanhamento','Andamento','list'],
    ['materiais','Materiais','arquivos'], ['catalogos','Catálogos','arquivos']
  ];
  const atalhos = [];
  for (const [rota, nome, icone] of prioridades) {
    const original = menu.querySelector('a[href="#/' + rota + '"]');
    if (!original || original.hidden || atalhos.length >= 4) continue;
    const link = original.cloneNode(false);
    link.className = 'imp-item';
    link.title = original.textContent.trim();
    link.innerHTML = iconeAtalho(icone) + '<span>' + nome + '</span>';
    link.onclick = e => {
      if (location.hash === link.hash && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        corpo.querySelector('.conteudo').scrollTop = 0;
      }
    };
    atalhos.push(link);
  }
  const mais = document.createElement('button');
  mais.type = 'button';
  mais.className = 'imp-item imp-ver-menu';
  if (!atalhos.some(a=>a.hasAttribute('aria-current'))) mais.classList.add('imp-atual');
  mais.setAttribute('aria-controls','lateralMenu');
  mais.innerHTML = iconeAtalho('mais') + '<span class="imp-movel">Mais</span><span class="imp-grande">Menu</span>';
  mais.onclick = () => {
    if (window.matchMedia('(max-width: 900px)').matches) document.getElementById('btnMenu').click();
    else {
      corpo.classList.toggle('imp-recolhido');
      sincronizarMenuAcessivel();
    }
  };
  const foco = document.activeElement;
  const tinhaFoco = barra.contains(foco);
  barra.replaceChildren(...atalhos, mais);
  if (tinhaFoco) (atalhos.find(a=>a.hash === foco.hash) || mais).focus({preventScroll:true});
}

function pintarMenu(telaAtiva) {
  const visivel = MENU.filter((m) => m.grupo || podeVer(m.rota));
  // Grupo sem nenhum item visível não aparece (o pessoal da empresa não vê o
  // título "Sistema" sozinho no meio do menu).
  const html = visivel.filter((m, i) => !m.grupo || (visivel[i + 1] && !visivel[i + 1].grupo)).map((m) => {
    if (m.grupo) return '<div class="grupo">' + esc(m.grupo) + '</div>';
    const n = m.bolha ? m.bolha() : 0;
    return '<a href="#/' + m.rota + '" class="' + (m.rota === telaAtiva ? 'ativo' : '') + '">' +
      '<span class="ic">' + m.icone + '</span>' + esc(typeof m.texto === 'function' ? m.texto() : m.texto) +
      (n ? '<span class="bolha">' + n + '</span>' : '') + '</a>';
  }).join('');
  document.getElementById('menu').innerHTML = html;
  document.querySelector('#menu a.ativo')?.setAttribute('aria-current','page');
  atalhosCompras();
  sincronizarMenuAcessivel();

  const pend = S.fila.length;
  const rodape = document.getElementById('rodapeLateral');
  rodape.innerHTML =
    '<div><b>' + esc(S.quem || 'sem nome') + '</b>' +
      (S.perfil && S.perfil !== 'direcao' ? ' · ' + esc((PERFIS_APP[S.perfil] || {}).txt || '') : '') + '</div>' +
    '<div>' + (S.erroSync ? 'Atenção: ' + esc(S.erroSync)
      : !S.online ? 'Sem internet' + (pend ? ' · alterações guardadas aguardando envio' : '')
      : pend ? pend + ' alteração(ões) aguardando confirmação do servidor'
      : S.ultimoPull ? 'Servidor atualizado ' + new Date(S.ultimoPull).toLocaleString('pt-BR') : 'Aguardando atualização') + '</div>' +
    (S.erroCache ? '<div class="aviso ruim" role="status">'+esc(S.erroCache)+'</div>' : S.cacheDisponivel ? '<div>Cópia local disponível</div>' : '') +
    '<div class="rodape-botoes">' +
      '<button id="btnSincronizar" title="Buscar novidades e enviar o que está esperando">' +
        (S.sincronizando ? '⏳ sincronizando…' : '🔄 Sincronizar' + (pend ? ' (' + pend + ')' : '')) + '</button>' +
      '<button id="btnSair" title="Trocar de usuário">🚪 Sair</button>' +
    '</div>' +
    '<div style="margin-top:6px">Compras Impresilk ' + esc(VERSAO) + '</div>';

  const bs = document.getElementById('btnSincronizar');
  if (bs) bs.addEventListener('click', sincronizarAgora);
  const bx = document.getElementById('btnSair');
  if (bx) bx.addEventListener('click', sair);
}

// A confirmação guardada por um aparelho só vale para o saldo que a pessoa viu.
// Se outra baixa chegou primeiro, revisa a entrega pendente antes de reenviá-la.
async function conferirExcedentesPendentes() {
  const pendentes = S.fila.filter(f => f.colecao === 'oc' && f.erro?.startsWith('O recebimento excede o saldo atual'));
  if (!pendentes.length) return true;
  const sessao = capturarSessaoDados();
  const snapshot = await api('snapshot', {colecoes:['oc']});
  for (const fila of pendentes) {
    const atual = snapshot.registros.find(o => o._col === 'oc' && o.id === fila.registro.id && !o.apagadoEm);
    if (!atual) throw new Error('A ordem do recebimento pendente não está disponível para conferência.');
    const registro = structuredClone(fila.registro);
    const enviados = new Set((atual.recebimentos || []).map(r => r.id));
    const saldos = new Map((atual.itens || []).map(i => [i.id, jaRecebido(atual, i.id)]));
    const conferir = [];
    for (const r of registro.recebimentos || []) {
      if (enviados.has(r.id)) continue;
      for (const linha of r.itens) {
        const item = atual.itens.find(i => i.id === linha.itemId);
        if (!item) throw new Error('O material do recebimento pendente mudou na ordem. Confira os itens.');
        const antes = saldos.get(item.id);
        const depois = antes + linha.qtd;
        if (depois > item.qtd + 0.001 && (linha.excedenteConfirmado?.pedido !== item.qtd ||
            linha.excedenteConfirmado?.recebidoAntes !== antes)) {
          conferir.push((item.descricao || linha.descricao || 'Material') + ': ' + fmt.numero(antes) + ' já lançado(s), ' +
            fmt.numero(linha.qtd) + ' nesta baixa, total ' + fmt.numero(depois) + ' de ' + fmt.numero(item.qtd) + ' ' + (item.unid || ''));
          linha.excedenteConfirmado = {pedido:item.qtd, recebidoAntes:antes};
        }
        saldos.set(item.id, depois);
      }
    }
    if (conferir.length && !await confirmar(conferir.join(' · ') + '. Confira se a quantidade chegou além do pedido.',
        {titulo:'Revisar excedente · ' + (atual.codigo || 'Ordem de compra'), ok:'Confirmar excedente', cancelar:'Revisar depois'})) return false;
    if (!sessaoDadosAtual(sessao) || !abaPodeEscrever() || !S.fila.includes(fila)) throw new Error('A fila mudou. Abra a sincronização novamente.');
    const proxima = S.fila.map(f => f === fila ? {...f, registro, erro:undefined} : f);
    if (!gravarFila(proxima)) throw new Error('O aparelho não conseguiu guardar a conferência.');
    S.fila = proxima;
  }
  return true;
}

// Sincronizar na mão: na rua o sinal vai e volta, e esperar o ciclo
// automático de 90s com o caminhão parado no portão não serve.
async function sincronizarAgora() {
  if (!navigator.onLine) { toast('Sem internet agora. Confira as alterações aguardando envio no rodapé.', 'ruim'); return; }
  if (S.sincronizando) return;
  toast('Sincronizando…');
  if (!abaPodeEscrever()) {
    await puxar();
    toast(S.erroSync ? 'Não consegui atualizar a consulta: ' + S.erroSync : 'Consulta atualizada. Para alterar dados, use a aba de edição.', S.erroSync ? 'ruim' : 'bom');
    renderSeSeguro(); return;
  }
  const pendAntes = S.fila.length;
  try {
    if (S.fila.some(f => f.erro) && !await conferirExcedentesPendentes()) {
      toast('Recebimento pendente de conferência no aparelho.', 'info'); return;
    }
    const tentativa = S.fila.map(f=>{const n={...f};delete n.erro;return n;});
    if(gravarFila(tentativa))S.fila=tentativa;
    // puxar() já tenta enviar a fila antes de consultar o servidor.
    await puxar();
    if (S.erroSync) throw new Error(S.erroSync);
    toast(pendAntes && !S.fila.length ? pendAntes + ' item(ns) enviado(s) · tudo em dia'
      : S.fila.length ? S.fila.length + ' item(ns) ainda esperando'
      : 'Tudo em dia', S.fila.length ? '' : 'bom');
  } catch (e) {
    toast('Não consegui sincronizar: ' + e.message, 'ruim');
  }
  renderSeSeguro();
}

// Sair = trocar de usuário. Leva junto o cache do aparelho: os dados ficam em
// texto no celular e, sem isso, continuavam lá depois de a pessoa sair — ou de
// a direção desligar o acesso dela.
async function sair() {
  if (!abaPodeEscrever()) { toast('Esta aba está somente para consulta. Para sair sem apagar trabalho de outra aba, use Sair na aba que está editando.', 'ruim'); return; }
  if (S.fila.length) {
    const ok = await confirmar(S.fila.length + ' alteração(ões) ainda não subiram para o servidor. ' +
      'Se você sair agora, esse trabalho se perde. Quer tentar sincronizar antes?',
      { perigo: true, ok: 'Sair mesmo assim', cancelar: 'Voltar e sincronizar' });
    if (!ok) { sincronizarAgora(); return; }
  } else if (!await confirmar('Sair do sistema? Na próxima visita, entre de novo com Google ou com usuário e senha.', { ok: 'Sair' })) {
    return;
  }
  if(!await permitirSaidaEdicao())return;
  invalidarSessaoDados();
  await limparCacheLocal();
  try {
    for(let i=sessionStorage.length-1;i>=0;i--){const k=sessionStorage.key(i);if(k?.startsWith('compras_rascunho:'))sessionStorage.removeItem(k);}
    // Sair de propósito desliga a entrada automática. Crachá vencido não passa por aqui.
    if (typeof EntradaGoogle !== 'undefined' && typeof EntradaGoogle.aoSair === 'function') EntradaGoogle.aoSair();
    AUTH.esquecer();
    localStorage.removeItem(K.perfil);
    localStorage.removeItem(K.usuario);
    localStorage.removeItem(K.cache);
    localStorage.removeItem(K.fila);
  } catch { /* modo privado */ }
  S.senhaHash = ''; S.perfil = 'obra'; S.usuarioId = ''; S.acessoProprio = false;
  S.reg = regVazio(); S.fila = []; S.cfg = null;
  consultaERP = null;
  location.hash = '#/painel';
  render();
}

function cabecalho(titulo, sub, acoesHtml) {
  document.getElementById('tituloTela').textContent = titulo;
  document.getElementById('subTela').textContent = sub || '';
  document.getElementById('acoesTopo').innerHTML = acoesHtml || '';
}

function pintarAvisoAba() {
  const anterior = document.getElementById('avisoOutraAba');
  if (anterior) anterior.remove();
  if (abaPodeEscrever()) return;
  const pagina = document.getElementById('pagina');
  const entrada = document.querySelector('#app .caixa');
  if (!pagina && !entrada) return;
  const aviso = document.createElement('div');
  aviso.id = 'avisoOutraAba'; aviso.className = 'aviso info'; aviso.setAttribute('role','status');
  aviso.style.margin = '12px 20px';
  aviso.textContent = S.avisoAba + ' ';
  if (navigator.locks && typeof navigator.locks.request === 'function') {
    const b = document.createElement('button'); b.className = 'btn pequeno'; b.textContent = 'Assumir edição';
    b.onclick = async () => {
      if (!await permitirSaidaEdicao()) return;
      b.disabled = true;
      const assumiu = await iniciarControleAbas();
      if (assumiu) { S.formAberto = false; await puxar(); render(); toast('Esta aba está pronta para editar. A fila local foi recuperada.','bom'); }
      else { b.disabled = false; toast(S.avisoAba,'ruim'); }
    };
    aviso.append(b);
  }
  if (pagina) pagina.before(aviso); else entrada.prepend(aviso);
}

/* ── Roteador ──────────────────────────────────────────────────────────────── */
/* (o objeto TELAS é declarado no ui.js, que carrega antes de quem o preenche) */
function render() {
  const { tela, args } = rotaAtual();

  if (PUBLICAS.includes(tela)) { renderPublico(tela, args); return; }
  if (!AUTH.temCracha()) {
    if (_entrandoGoogle) mostrarEntrando();
    else telaEntrar();
    pintarAvisoAba();
    return;
  }

  montarShell();
  pintarAvisoAba();
  // O <datalist> tem de existir no documento para o list= dos campos funcionar.
  // Reescrito a cada render porque o catálogo pode ter acabado de ser trazido.
  let dl = document.getElementById('caixaDatalist');
  if (!dl) {
    dl = document.createElement('div');
    dl.id = 'caixaDatalist';
    dl.hidden = true;
    document.body.appendChild(dl);
  }
  dl.innerHTML = htmlDatalistProdutos();
  document.getElementById('app').style.display = '';
  pintarMenu(tela);
  const pagina = document.getElementById('pagina');
  const t = TELAS[tela];
  if (!t) { irPara('painel'); return; }
  // Digitar o endereço na mão não pula a trava: quem não vê a tela no menu
  // também não a abre pela URL.
  if (!podeVer(tela)) {
    cabecalho('Sem acesso', '');
    pagina.innerHTML = '<div class="cartao">' +
      vazio('🔒', 'Esta parte não é do seu acesso',
        'Seu acesso é "' + (PERFIS_APP[perfilAtual()] || {}).txt + '". Fale com a direção se precisar entrar aqui.') +
      '<div style="text-align:center"><a class="btn primario" href="#/painel">Voltar ao painel</a></div></div>';
    return;
  }
  t(pagina, args);
  _rotaRenderizada=location.hash || '#/painel';
  protegerEdicaoOC();
  associarRotulosUI(pagina);
  sincronizarMenuAcessivel();
  // Agora sim a tela está mostrando os dados desta assinatura.
  if (S.assinaturaPendente) { S.assinatura = S.assinaturaPendente; S.assinaturaPendente = null; }
}

// Redesenha quando chegam dados novos — mas nunca por cima de quem está
// digitando (formulário aberto ou campo em foco perderiam o que foi escrito).
function renderSeSeguro() {
  if (rotaAtual().tela === 'conferencia' && !ehDirecao()) {
    consultaERP = null; S.formAberto = false;
    if (document.querySelector('.fundo-modal')) fecharModal();
    render(); return;
  }
  // Tela pública (equipe preenchendo pedido) nunca é redesenhada por sincronização.
  if (PUBLICAS.includes(rotaAtual().tela)) return;
  if (document.querySelector('.fundo-modal')) { pintarMenuSeguro(); return; }
  const foco = document.activeElement;
  if (foco && foco.matches && foco.matches('input,textarea,select')) { pintarMenuSeguro(); return; }
  if (S.formAberto || S.formSujo) { pintarMenuSeguro(); return; }
  render();
}
function pintarMenuSeguro() {
  if (document.getElementById('menu')) pintarMenu(rotaAtual().tela);
}

window.addEventListener('hashchange', async () => {
  const destino=location.hash;
  if (document.body.classList.contains("menu-aberto")) {
    document.body.classList.remove('menu-aberto');
    sincronizarMenuAcessivel();
  }
  if(S.formSujo){
    history.replaceState(null,'',_rotaRenderizada);
    if(!await permitirSaidaEdicao())return;
    location.hash=destino;return;
  }
  if (!PUBLICAS.includes(rotaAtual().tela) && !_controleAbasIniciado) await iniciarControleAbas();
  S.formAberto = false;
  render(); window.scrollTo(0, 0);
  const area = document.querySelector('#app .conteudo');
  if (area) area.scrollTop = 0;
});
window.addEventListener('resize',()=>{
  if (!window.matchMedia('(max-width: 900px)').matches) document.body.classList.remove('menu-aberto');
  sincronizarMenuAcessivel();
});
document.addEventListener('click', e => {
  if (!document.body.classList.contains('menu-aberto') || !window.matchMedia('(max-width: 900px)').matches ||
      e.target.closest('#lateralMenu, #btnMenu, .fundo-modal, .imp-ver-menu')) return;
  document.body.classList.remove('menu-aberto');
  sincronizarMenuAcessivel();
  document.getElementById('btnMenu')?.focus();
}, true);
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !e.defaultPrevented && document.body.classList.contains('menu-aberto') && !document.querySelector('.fundo-modal')){
    document.body.classList.remove('menu-aberto');sincronizarMenuAcessivel();document.getElementById('btnMenu')?.focus();
  }
});
window.addEventListener('storage', async e => {
  if (e.key !== 'compras_cracha') return;
  invalidarSessaoDados();
  S.reg = regVazio(); S.cfg = null; S.fila = []; S.formAberto = false; S.formSujo = false;
  S.usuarioId = ''; S.perfil = 'obra'; S.quem = '';
  // O token muda antes das demais chaves no login da outra aba. Não recuperar
  // seu cache com a identidade antiga: a próxima consulta define o novo papel.
  render();
  if (AUTH.temCracha()) puxar();
});
document.addEventListener('domo:dados', renderSeSeguro);
document.addEventListener('domo:status', pintarMenuSeguro);
document.addEventListener('domo:sempermissao', (e) => {
  const d = (e && e.detail) || {};
  const quais = (d.itens || []).map((x) => (x.codigo || x.colecao)).filter(Boolean).slice(0, 4).join(', ');
  toast('Não foi salvo: ' + (d.msg || 'seu acesso não permite') +
    (quais ? ' — ' + quais : '') + (d.qtd > 4 ? ' e mais ' + (d.qtd - 4) : ''), 'ruim');
  renderSeSeguro();
});
document.addEventListener('domo:semsenha', () => {
  if (!AUTH.temCracha()) return;
  invalidarSessaoDados();
  AUTH.esquecer();
  toast('Sua sessão venceu. Entre de novo.', 'ruim');
  render();
});

/* ── Entrada — senha (equipe-auth) ou Google (acesso-entrar) ───────────────────
   O crachá gravado é o mesmo dos dois jeitos: localStorage compras_cracha.
   O Google em silêncio mora em entrada-google.js. O botão troca o ID token
   pelo crachá do sistema compras. Sair explícito desliga o automático. */
const PAPEL_PERFIL = { admin: 'direcao', comprador: 'escritorio', solicitante: 'obra' };
const URL_ENTRADA_GOOGLE = 'https://heveemylixartyijxewh.supabase.co/functions/v1/acesso-entrar';
const AVISO_SEM_BOTAO = 'Não consegui carregar o botão do Google. Entre com usuário e senha.';
const AVISO_SEM_ACESSO = 'Sua conta Google não tem acesso ao Compras. Fale com a gestão.';
const AVISO_FILA_OUTRO = 'Há alterações pendentes de outro usuário neste aparelho. Entre com o usuário anterior para sincronizar primeiro.';
let _entrandoGoogle = false;
let avisoEntradaGoogle = '';
let senhaEntradaAberta = false;
let semBotaoGoogle = false;

function googleDisponivel() {
  return typeof EntradaGoogle !== 'undefined' && !!EntradaGoogle && typeof EntradaGoogle.entrarSistema === 'function';
}
function marcouSemAutoGoogle() {
  try { return localStorage.getItem('impresilk_google_sem_auto') === '1'; } catch { return false; }
}
function payloadCracha(token) {
  try {
    const parte = String(token || '').split('.')[1];
    if (!parte) return null;
    const b64 = parte.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(pad);
    const json = decodeURIComponent(Array.from(bin, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
    return JSON.parse(json);
  } catch { return null; }
}
function mostrarEntrando() {
  const app = document.getElementById('app');
  if (!app) return;
  app.dataset.shell = '';
  app.innerHTML =
    '<div class="publico"><div class="caixa" style="max-width:420px">' +
      '<div class="marca-topo"><img src="icons/logo-impresilk.png" alt="Impresilk" width="190"><p>Compras e suprimentos</p></div>' +
      '<div class="cartao entrada-espera" role="status" aria-live="polite" aria-busy="true">' +
        '<p>Entrando…</p>' +
      '</div>' +
    '</div></div>';
}
function anotarFalhaGoogle(r) {
  const motivo = (r && r.motivo) || '';
  if (r && r.erro) avisoEntradaGoogle = r.erro;
  if (motivo === 'recusado' && !avisoEntradaGoogle) avisoEntradaGoogle = AVISO_SEM_ACESSO;
  if (motivo && motivo !== 'silencio' && motivo !== 'sem-auto') senhaEntradaAberta = true;
  if (motivo === 'sem-client-id' || motivo === 'script') {
    semBotaoGoogle = true;
    if (!avisoEntradaGoogle) avisoEntradaGoogle = AVISO_SEM_BOTAO;
  }
}
function desfazerCrachaNovo(token) {
  try { if (token && AUTH.cracha() === token) AUTH.esquecer(); } catch { /* segue na tela de senha */ }
}
async function aplicarSessao(r, usuario) {
  invalidarSessaoDados();
  const id = r.usuario || usuario;
  if (S.usuarioId && id !== S.usuarioId) {
    await limparCacheLocal();
    S.reg = regVazio();
    S.cfg = null;
    S.ultimoPull = 0;
  }
  S.quem = r.nome || usuario;
  S.usuarioId = id;
  S.acessoProprio = true;
  S.perfil = PAPEL_PERFIL[r.papel] || 'obra';
  // A restrição vale imediatamente, mesmo se a consulta seguinte falhar.
  S.reg = registrosVisiveisLocais(S.reg);
  S.cfg = cfgVisivelLocal(S.cfg);
  await gravarCache();
  localStorage.setItem(K.quem, S.quem);
  localStorage.setItem(K.perfil, S.perfil);
  localStorage.setItem(K.usuario, S.usuarioId);
  if (r.trocarSenha) setTimeout(() => toast('Sua senha é temporária. Troque em Configurações.', 'ruim'), 1200);
}
async function concluirCrachaGoogle(token, extra) {
  const corpo = payloadCracha(token) || {};
  const usuario = (extra && extra.usuario) || corpo.sub || '';
  const nome = (extra && extra.nome) || corpo.nome || usuario;
  const papel = (extra && extra.papel) || corpo.papel || '';
  if (S.fila.length && S.usuarioId && usuario && usuario !== S.usuarioId) {
    desfazerCrachaNovo(token);
    return { ok: false, erro: AVISO_FILA_OUTRO };
  }
  try { exigirAbaEscrita(); }
  catch (e) {
    desfazerCrachaNovo(token);
    return { ok: false, erro: e.message || '' };
  }
  if (AUTH.cracha() !== token) {
    try { localStorage.setItem('compras_cracha', token); } catch { /* modo privado */ }
  }
  // Sem o nome no crachá, a consulta seguinte (puxar) é quem preenche a pessoa.
  if (!usuario) return { ok: true };
  await aplicarSessao({
    usuario, nome, papel,
    trocarSenha: !!(extra && extra.trocarSenha),
  }, usuario);
  return { ok: true };
}
function formularioGoogleParado() {
  const senha = document.getElementById('senha');
  const usuario = document.getElementById('usuario');
  if (!senha || !usuario) return true;
  if (senha.value) return false;
  let lembrado = '';
  try { lembrado = localStorage.getItem(K.usuario) || ''; } catch { lembrado = ''; }
  return usuario.value.trim() === lembrado;
}
async function aplicarGoogleTarde(tarde) {
  if (!tarde || !tarde.token || !formularioGoogleParado()) {
    if (tarde && tarde.token) desfazerCrachaNovo(tarde.token);
    return;
  }
  const c = await concluirCrachaGoogle(tarde.token);
  if (!c.ok) {
    avisoEntradaGoogle = c.erro || '';
    senhaEntradaAberta = true;
    if (!AUTH.temCracha()) telaEntrar();
    return;
  }
  await puxar();
  render();
}
async function tentarEntradaGoogle() {
  if (!googleDisponivel() || !abaPodeEscrever() || marcouSemAutoGoogle()) return;
  _entrandoGoogle = true;
  mostrarEntrando();
  const pedido = EntradaGoogle.entrarSistema('compras', 'compras_cracha');
  let r;
  try {
    r = await new Promise((resolve) => {
      const t = setTimeout(() => resolve({ motivo: 'silencio', cortado: true }), 8000);
      pedido.then((v) => { clearTimeout(t); resolve(v || { motivo: 'silencio' }); }, (e) => {
        clearTimeout(t);
        const rede = !e || e.message === 'Failed to fetch' || e.name === 'TypeError';
        resolve({ motivo: rede ? 'rede' : 'script', erro: rede ? 'Sem internet para entrar com o Google.' : '' });
      });
    });
  } finally {
    _entrandoGoogle = false;
  }
  if (r && r.token) {
    const c = await concluirCrachaGoogle(r.token);
    if (!c.ok) { avisoEntradaGoogle = c.erro || ''; senhaEntradaAberta = true; }
    return;
  }
  if (r && r.cortado) pedido.then((tarde) => aplicarGoogleTarde(tarde)).catch(() => {});
  else anotarFalhaGoogle(r);
}
function abrirSenhaComAviso(msg, esconderGoogle) {
  const box = document.getElementById('loginSenha');
  const btn = document.getElementById('abrirSenha');
  if (box) box.hidden = false;
  if (btn) btn.setAttribute('aria-expanded', 'true');
  if (esconderGoogle) {
    const bloco = document.getElementById('blocoGoogle');
    if (bloco) bloco.hidden = true;
    if (btn) btn.hidden = true;
  }
  const erro = document.getElementById('erroEntrar');
  if (erro && msg && !erro.textContent) erro.innerHTML = '<div class="aviso ruim">' + esc(msg) + '</div>';
  else if (erro && msg && !erro.querySelector('.aviso')) erro.innerHTML = '<div class="aviso ruim">' + esc(msg) + '</div>';
}
function carregarScriptGoogle() {
  const pronto = () => window.google && window.google.accounts && window.google.accounts.id;
  if (pronto()) return Promise.resolve(window.google.accounts.id);
  return new Promise((resolve, reject) => {
    const fim = (erro) => {
      clearTimeout(timer);
      if (pronto()) resolve(window.google.accounts.id);
      else reject(erro || new Error('script'));
    };
    const timer = setTimeout(() => fim(new Error('script')), 8000);
    let tag = document.querySelector && document.querySelector('script[src^="https://accounts.google.com/gsi/client"]');
    if (tag && !pronto()) { fim(new Error('script')); return; }
    if (!document.head) { fim(new Error('script')); return; }
    tag = document.createElement('script');
    tag.src = 'https://accounts.google.com/gsi/client?hl=pt-BR';
    tag.async = true;
    tag.onload = () => fim();
    tag.onerror = () => fim(new Error('script'));
    document.head.appendChild(tag);
  });
}
function pintarBotaoGoogle(clientId, aoToken) {
  const caixa = document.getElementById('botaoGoogle');
  if (!caixa || !clientId) { abrirSenhaComAviso(AVISO_SEM_BOTAO, true); return; }
  carregarScriptGoogle().then((gis) => {
    if (!document.getElementById('botaoGoogle')) return;
    try { gis.cancel(); } catch { /* prompt antigo */ }
    gis.initialize({
      client_id: clientId,
      callback: (resp) => { if (resp && resp.credential) aoToken(resp.credential); },
      ux_mode: 'popup',
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    caixa.replaceChildren();
    const largura = Math.max(240, Math.min(320, caixa.offsetWidth || 280));
    gis.renderButton(caixa, {
      type: 'standard', theme: 'outline', size: 'large', text: 'signin_with',
      shape: 'rectangular', width: largura, locale: 'pt-BR', logo_alignment: 'left',
    });
  }).catch(() => abrirSenhaComAviso(AVISO_SEM_BOTAO, true));
}

function telaEntrar() {
  const app = document.getElementById('app');
  const aviso = avisoEntradaGoogle;
  const senhaAberta = senhaEntradaAberta;
  const semBotao = semBotaoGoogle || !googleDisponivel();
  avisoEntradaGoogle = '';
  senhaEntradaAberta = false;
  semBotaoGoogle = false;
  try { window.google.accounts.id.cancel(); } catch { /* sem o script do Google */ }
  const mostraGoogle = googleDisponivel() && !semBotao;
  const aberta = senhaAberta || !mostraGoogle;
  let usuarioLembrado = '';
  try { usuarioLembrado = localStorage.getItem(K.usuario) || ''; } catch { usuarioLembrado = ''; }
  app.dataset.shell = '';
  app.innerHTML =
    '<div class="publico"><div class="caixa" style="max-width:420px">' +
      '<div class="marca-topo"><img src="icons/logo-impresilk.png" alt="Impresilk" width="190"><p>Compras e suprimentos</p></div>' +
      '<div class="cartao">' +
        '<h2>Entrar</h2>' +
        (mostraGoogle
          ? '<div id="blocoGoogle">' +
              '<p class="titulo-google">Entrar com Google</p>' +
              '<div id="botaoGoogle" class="entrada-google"></div>' +
              '<p class="dica">A mesma conta Google aprovada no Painel. Sem vínculo? Fale com a gestão.</p>' +
            '</div>'
          : '') +
        '<div id="erroEntrar" role="alert" style="margin-top:10px">' +
          (aviso ? '<div class="aviso ruim">' + esc(aviso) + '</div>' : '') +
        '</div>' +
        (mostraGoogle
          ? '<button type="button" class="link-senha" id="abrirSenha" aria-expanded="' + (aberta ? 'true' : 'false') + '" aria-controls="loginSenha">Não tem Google? Entrar com usuário e senha</button>'
          : '') +
        '<div id="loginSenha"' + (aberta ? '' : ' hidden') + '>' +
          '<div class="campo"><label for="usuario">Usuário</label>' +
            '<input type="text" id="usuario" value="' + esc(usuarioLembrado) + '" placeholder="seu usuário da equipe" autocomplete="username">' +
            '<div class="dica">O mesmo login da Central de Acessos. Sem acesso? Fale com a gestão.</div></div>' +
          '<div class="campo"><label for="senha">Senha</label>' +
            '<input type="password" id="senha" autocomplete="current-password"></div>' +
          '<button class="btn primario" id="btnEntrar" style="width:100%">Entrar</button>' +
        '</div>' +
      '</div>' +
      '<div class="cartao">' +
        '<h3>Fornecedor?</h3>' +
        '<p class="legenda">Cotações e ordens de compra chegam por link direto — não precisa de login.</p>' +
      '</div>' +
    '</div></div>';

  let entrando = false;
  const entrar = async () => {
    if (entrando) return;           // clique duplo não entra duas vezes
    const usuario = document.getElementById('usuario').value.trim();
    const senha = document.getElementById('senha').value;
    const erro = document.getElementById('erroEntrar');
    if (!usuario || !senha) { erro.innerHTML = '<div class="aviso ruim">Preencha usuário e senha.</div>'; return; }
    erro.innerHTML = '<div class="aviso info">Conferindo…</div>';
    entrando = true;
    document.getElementById('btnEntrar').disabled = true;
    try {
      if (S.fila.length && S.usuarioId && usuario !== S.usuarioId) throw new Error(AVISO_FILA_OUTRO);
      exigirAbaEscrita();
      const r = await AUTH.login(usuario, senha);
      await aplicarSessao(r, usuario);
      await puxar();
      render();
    } catch (e) {
      erro.innerHTML = '<div class="aviso ruim">' + esc(e.message === 'Failed to fetch' ? 'Sem internet para conferir a senha.' : e.message) + '</div>';
      entrando = false;
      const b = document.getElementById('btnEntrar');
      if (b) b.disabled = false;
    }
  };
  const entrarComGoogle = async (credential) => {
    if (entrando) return;
    entrando = true;
    const erro = document.getElementById('erroEntrar');
    if (erro) erro.innerHTML = '<div class="aviso info">Conferindo…</div>';
    try {
      const resp = await fetch(URL_ENTRADA_GOOGLE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'entrarGoogle', idToken: credential }),
      });
      let body = null;
      try { body = await resp.json(); } catch { body = null; }
      const badge = body && body.crachas && body.crachas.compras;
      const token = badge && badge.token;
      if (!resp.ok || !token) {
        const msg = (body && body.erro) || (resp.ok ? AVISO_SEM_ACESSO : 'Não consegui entrar com o Google.');
        if (erro) erro.innerHTML = '<div class="aviso ruim">' + esc(msg) + '</div>';
        const box = document.getElementById('loginSenha');
        const abrirBtn = document.getElementById('abrirSenha');
        if (box) box.hidden = false;
        if (abrirBtn) abrirBtn.setAttribute('aria-expanded', 'true');
        entrando = false;
        return;
      }
      const c = await concluirCrachaGoogle(token, {
        usuario: body.usuario, nome: body.nome, papel: badge.papel, trocarSenha: body.trocarSenha,
      });
      if (!c.ok) {
        if (erro) erro.innerHTML = '<div class="aviso ruim">' + esc(c.erro || 'Não consegui entrar com o Google.') + '</div>';
        const box = document.getElementById('loginSenha');
        const abrirBtn = document.getElementById('abrirSenha');
        if (box) box.hidden = false;
        if (abrirBtn) abrirBtn.setAttribute('aria-expanded', 'true');
        entrando = false;
        return;
      }
      try { localStorage.removeItem('impresilk_google_sem_auto'); } catch { /* a próxima visita tenta de novo */ }
      await puxar();
      render();
    } catch (e) {
      if (erro) erro.innerHTML = '<div class="aviso ruim">' + esc(e.message === 'Failed to fetch' ? 'Sem internet para entrar com o Google.' : e.message) + '</div>';
      const box = document.getElementById('loginSenha');
      const abrirBtn = document.getElementById('abrirSenha');
      if (box) box.hidden = false;
      if (abrirBtn) abrirBtn.setAttribute('aria-expanded', 'true');
      entrando = false;
    }
  };
  document.getElementById('btnEntrar').addEventListener('click', entrar);
  app.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') entrar(); }));
  const abrir = document.getElementById('abrirSenha');
  if (abrir) abrir.addEventListener('click', () => {
    const box = document.getElementById('loginSenha');
    const vaiAbrir = !!(box && box.hidden);
    if (box) box.hidden = !vaiAbrir;
    abrir.setAttribute('aria-expanded', vaiAbrir ? 'true' : 'false');
    if (vaiAbrir) document.getElementById('usuario')?.focus();
  });
  if (mostraGoogle && typeof EntradaGoogle.clientId === 'function') {
    EntradaGoogle.clientId().then((id) => {
      if (!document.getElementById('blocoGoogle')) return;
      if (!id) { abrirSenhaComAviso(AVISO_SEM_BOTAO, true); return; }
      pintarBotaoGoogle(id, entrarComGoogle);
    }).catch(() => abrirSenhaComAviso(AVISO_SEM_BOTAO, true));
  } else if (mostraGoogle) {
    abrirSenhaComAviso(AVISO_SEM_BOTAO, true);
  }
}

/* ── Painel inicial ────────────────────────────────────────────────────────── */
TELAS.painel = function (el) {
  const scs = lista('sc').filter(solicitacaoOperacional);
  const ocs = lista('oc');
  const cots = lista('cot');

  const novas = scs.filter((s) => s.situacao === 'nova');
  const emRota = ocs.filter((o) => SIT_ESPERANDO.includes(o.situacao)&&saldoMaterial(o).itens.some(i=>i.falta>0))
    .sort((a, b) => (diasAte(a.entregaPrevista) ?? Infinity) - (diasAte(b.entregaPrevista) ?? Infinity));
  const semPrevisao = emRota.filter((o) => diasAte(o.entregaPrevista) == null);
  const semEnvio = ocs.filter((o) => o.situacao === 'emitida');
  const atrasadas = emRota.filter((o) => o.entregaPrevista && diasAte(o.entregaPrevista) < 0);
  const vencendo = docsVencendo(30);

  const cotsAbertas = cots.filter((c) => c.situacao === 'aberta');
  const cotsProntas = cotsAbertas.filter((c) =>
    (c.fornecedores || []).length && (c.fornecedores || []).every((f) => respondeu(f) && propostaCompleta(c, f)));
  const cotsVencidas = cotsAbertas.filter((c) => c.prazoResposta && diasAte(c.prazoResposta) < 0);

  // Dinheiro do PERÍODO escolhido (antes era sempre "deste mês", sem dizer
  // qual e sem deixar olhar outro -- no dia 1º o painel zerava e parecia que a
  // empresa tinha parado de comprar).
  const per = periodoAtual();
  const doMes = ocs.filter((o) => !['cancelada', 'rascunho'].includes(o.situacao) && noPeriodo(o, per));
  const gastoMes = doMes.reduce((s, o) => s + (Number(o.totalLiquido) || 0), 0);
  const itensEntregues = doMes.flatMap(o => saldoMaterial(o).itens);
  const entregueMes = itensEntregues.some(i => i.entregue == null) ? null :
    itensEntregues.reduce((s, i) => s + i.entregue, 0);

  // Como estão as ordens do período, uma etiqueta por situação. Clicar leva
  // para a lista já filtrada -- o painel deixa de ser só leitura.
  const ORDEM_SIT = ['rascunho', 'emitida', 'enviada', 'confirmada', 'transito', 'parcial', 'entregue', 'cancelada'];
  const doPeriodoTodas = ocs.filter((o) => noPeriodo(o, per));
  const porSituacao = ORDEM_SIT
    .map((sit) => ({ sit, ocs: doPeriodoTodas.filter((o) => o.situacao === sit) }))
    .filter((x) => x.ocs.length);
  const saldosPainel=emRota.map(saldoMaterial),aChegar=saldosPainel.some(s=>s.valorItens==null)?null:saldosPainel.reduce((s,x)=>s+x.valorItens,0);

  cabecalho('Painel', 'Visão geral das compras',
    seletorPeriodo() +
    '<button class="btn" data-acao="linkObra">🔗 Link da empresa</button>' +
    (podeVer('cotacoes') ? '<a class="btn primario" href="#/cotacoes">Pedir cotação</a>' : ''));

  el.innerHTML =
    htmlCentralDecisoes() +

    // ── como estão as compras do período ──
    (podeVer('compras') && porSituacao.length
      ? '<div class="cartao" style="margin-bottom:16px">' +
        '<h3>📊 Ordens de ' + esc(rotuloPeriodo()) + '</h3>' +
        '<div class="faixa-status">' +
        porSituacao.map((x) =>
          '<button class="chip-status" data-sit="' + esc(x.sit) + '">' +
            etiqueta(x.sit) +
            '<b>' + x.ocs.length + '</b>' +
            '<span>' + esc(fmt.brl(x.ocs.reduce((s, o) => s + (Number(o.totalLiquido) || 0), 0))) + '</span>' +
          '</button>').join('') +
        '</div></div>'
      : '') +

    // ── números ──
    // Quem é da empresa vê o movimento, não o dinheiro: o servidor nem manda os
    // valores para o aparelho dele, então aqui os cartões mudam de conteúdo.
    (podeVer('compras')
      ? '<div class="grade g3 compacto" style="margin-bottom:16px">' +
        indicador('Comprado em ' + rotuloPeriodo(), fmt.brl(gastoMes),
          doMes.length + ' ordem(ns) · ' + (entregueMes == null ? 'Preço incompleto nos materiais entregues' : fmt.brl(entregueMes) + ' em materiais já entregues') + ' · antes de frete, descontos e encargos', '', 'compras') +
        indicador('Material ainda a receber · todos os meses', aChegar==null?'Preço incompleto':fmt.brl(aChegar),
          emRota.length + ' ordem(ns) · sem rateio de frete e encargos' + (atrasadas.length ? ' · ' + atrasadas.length + ' atrasada(s)' : semPrevisao.length ? ' · ' + semPrevisao.length + ' sem previsão' : ' com previsão'),
          atrasadas.length ? 'alerta' : '', 'recebimento') +
        indicador('Aguardando aprovação', String(novas.length),
          'esperando aprovação', '', 'solicitacoes') +
      '</div>'
      : '<div class="grade g3 compacto" style="margin-bottom:16px">' +
        indicador('Pedido em ' + rotuloPeriodo(), String(doMes.length), 'ordem(ns) de compra', '', '') +
        indicador('A caminho', String(emRota.length),
          atrasadas.length ? atrasadas.length + ' atrasada(s)' : semPrevisao.length ? semPrevisao.length + ' sem previsão' : 'com previsão',
          atrasadas.length ? 'alerta' : '', 'recebimento') +
        indicador('Aguardando aprovação', String(novas.length), 'esperando aprovação', '', 'solicitacoes') +
      '</div>') +

    htmlInteligenciaCompras() +
    '<div class="grade">' +
      // ── chegando ──
      '<div class="cartao">' +
        '<h3>📦 Chegando</h3>' +
        (emRota.length ? emRota.slice(0, 6).map((o) => {
          const d = o.entregaPrevista ? diasAte(o.entregaPrevista) : null;
          const aviso = d == null ? '<span class="etiqueta">sem data</span>'
            : d < 0 ? '<span class="etiqueta et-vencido">' + (-d) + ' dia(s) de atraso</span>'
            : d === 0 ? '<span class="etiqueta et-vencendo">chega hoje</span>'
            : '<span class="etiqueta">em ' + d + ' dia(s)</span>';
          return '<div class="arquivo-solto clicavel" data-ir="' +
            (podeVer('compras') ? 'compras/' + esc(o.id) : 'recebimento') + '">' +
            '<span class="ic">🚚</span><div style="flex:1;min-width:0">' +
            '<div class="nome">' + esc(o.codigo || '—') +
              (podeVer('compras') ? ' · saldo de itens '+(saldoMaterial(o).valorItens==null?'sem preço completo':fmt.brl(saldoMaterial(o).valorItens)) : '') + '</div>' +
            '<div class="meta">' + esc((o.fornecedor || {}).nome || '—') + ' · ' +
              esc((o.itens || []).map((i) => i.descricao).join(', ').slice(0, 50)) + '</div></div>' +
            '<div class="acoes">' + aviso + '</div></div>';
        }).join('') : '<p class="legenda">Nada a caminho.</p>') +
      '</div>' +

    '</div>' +

    // ── cotações esperando fornecedor ──
    (cotsAbertas.length && podeVer('cotacoes') ? '<div class="cartao"><h3>💵 Cotações em aberto</h3>' +
      cotsAbertas.map((c) => {
        const fs = c.fornecedores || [];
        const faltam = fs.filter((f) => !f.respondidoEm);
        const d = c.prazoResposta ? diasAte(c.prazoResposta) : null;
        return '<div class="arquivo-solto clicavel" data-ir="cotacoes/' + esc(c.id) + '">' +
          '<span class="ic">' + (!fs.length ? '👥' : faltam.length ? '⏳' : '✅') + '</span><div style="flex:1;min-width:0">' +
          '<div class="nome">' + esc(c.codigo || '—') + ' · ' + (c.itens || []).length + ' item(ns)</div>' +
          '<div class="meta">' + (fs.length - faltam.length) + ' de ' + fs.length + ' responderam' +
            (!fs.length ? ' — adicione fornecedores' : faltam.length ? ' · falta ' + esc(faltam.map((f) => f.nome).join(', ')) : (fs.every(f => propostaCompleta(c, f)) ? ' — pronta para decidir' : ' — confira os itens não cotados')) + '</div></div>' +
          '<div class="acoes">' + (d == null ? '' : d < 0
            ? '<span class="etiqueta et-vencido">prazo venceu</span>'
            : '<span class="etiqueta">responder em ' + d + 'd</span>') + '</div></div>';
      }).join('') + '</div>' : '') +

    // ── documentos ──
    (vencendo.length ? '<div class="cartao"><h3>📘 Manuais e certidões que vencem</h3>' +
      '<table><tbody>' + vencendo.map((d) => {
        const dias = diasAte(d.validadeEm);
        return '<tr class="clicavel" data-ir="manuais"><td><b>' + esc(d.tipo) + '</b> ' + esc(d.nome || '') + '</td>' +
          '<td class="num">' + fmt.data(d.validadeEm) + '</td>' +
          '<td class="num"><span class="etiqueta ' + (dias < 0 ? 'et-vencido' : 'et-vencendo') + '">' +
          (dias < 0 ? 'vencido' : 'faltam ' + dias + ' dia(s)') + '</span></td></tr>';
      }).join('') + '</tbody></table></div>' : '');

  el.querySelectorAll('[data-ir]').forEach(n => n.addEventListener('click', () => {
    if (n.dataset.ir === 'compras') S.filtroOC = { busca: '', situacao: '', periodo: { ...per }, somenteCompradas: true };
    irPara(n.dataset.ir);
  }));
  ligarSeletorPeriodo();
  // Clicar numa situação abre a lista de ordens JÁ FILTRADA por ela: o número
  // do painel e a lista passam a ser a mesma coisa vista de dois jeitos.
  el.querySelectorAll('[data-sit]').forEach((b) => b.addEventListener('click', () => {
    S.filtroOC = { situacao: b.dataset.sit, busca: '', periodo: { ...per } };
    irPara('compras');
  }));
  document.querySelectorAll('[data-acao="linkObra"]').forEach((b) => b.addEventListener('click', mostrarLinkObra));
};

function indicador(rotulo, valor, pe, classe, ir) {
  const tag = ir ? 'button' : 'div';
  return '<' + tag + ' class="indicador ' + (classe || '') + (ir ? ' clicavel' : '') + '"' + (ir ? ' type="button" data-ir="' + esc(ir) + '"' : '') + '>' +
    '<span class="rotulo">' + esc(rotulo) + '</span>' +
    '<span class="valor">' + esc(valor) + '</span>' +
    '<span class="pe">' + esc(pe || '') + '</span></' + tag + '>';
}

function mostrarLinkObra() {
  const url = location.origin + location.pathname + '#/solicitar';
  abrirModal({
    titulo: 'Link para a equipe pedir material',
    corpo:
      '<p>Mande este link no grupo do WhatsApp da empresa. Quem abrir pede material <b>sem senha nenhuma</b> — o pedido cai direto em Solicitações.</p>' +
      '<div class="campo"><input type="text" id="linkObra" value="' + esc(url) + '" readonly></div>' +
      '<p class="legenda">Dica: peça pra salvarem na tela inicial do celular. Vira quase um aplicativo.</p>',
    acoes: [
      { texto: 'Copiar link', classe: 'primario', aoClicar: () => {
        const campo = document.getElementById('linkObra');
        if (!navigator.clipboard) { if (campo) campo.select(); toast('Selecione e copie à mão', 'ruim'); return; }
        navigator.clipboard.writeText(url)
          .then(() => toast('Link copiado', 'bom'))
          .catch(() => { if (campo) campo.select(); toast('Não consegui copiar — selecione e copie à mão', 'ruim'); });
      } },
      { texto: 'Mandar no WhatsApp', classe: 'zap', aoClicar: () => {
        window.open(linkWhats('', 'Pessoal, para pedir material da empresa usem este link: ' + url), '_blank');
      } },
      { texto: 'Fechar', aoClicar: () => fecharModal() }
    ]
  });
}

/* ── Acessos externos ──────────────────────────────────────────────────────────
   Tudo que dá para entregar a alguém de fora num lugar só. Ninguém precisa
   caçar link dentro de cada tela. Nenhum destes pede senha — cada um mostra
   apenas o que aquela pessoa precisa ver. */
/* ── Nossos dados para o fornecedor cadastrar ───────────────────────────────
   Fornecedor novo sempre pede a mesma coisa antes de faturar: razão social,
   CNPJ, inscrições, endereço e para onde mandar a nota. Isso ia e voltava por
   WhatsApp, digitado na mão toda vez — e CNPJ digitado na mão volta errado,
   nota sai com dado torto e o pagamento trava.

   O cartão sai pronto daqui, do mesmo cadastro que imprime a ordem de compra:
   um lugar só para manter certo. Campo em branco simplesmente não aparece —
   melhor faltar uma linha do que mandar "Inscrição municipal: —". */
function textoCadastroEmpresa() {
  const e = (S.cfg || {}).empresa || {};
  const linha = (rot, v) => (String(v || '').trim() ? rot + ': ' + String(v).trim() + '\n' : '');
  const cidade = String(e.cidade || '').trim();
  const cep = String(e.cep || '').trim();

  return 'DADOS PARA CADASTRO\n\n' +
    linha('Razão social', e.nome) +
    linha('CNPJ', e.cnpj ? fmt.cnpj(e.cnpj) : '') +
    linha('Inscrição estadual', e.ie) +
    linha('Inscrição municipal', e.im) +
    linha('Endereço', e.endereco) +
    // Cidade e CEP na mesma linha quando há as duas; sozinhas, cada uma na sua.
    // Concatenar sem olhar produzia "Cidade/UF: — CEP 39400-100" e o CEP repetido.
    (cidade ? linha('Cidade/UF', cidade + (cep ? ' — CEP ' + cep : '')) : linha('CEP', cep)) +
    linha('Telefone', e.telefone ? fmt.telefone(e.telefone) : '') +
    linha('E-mail', e.email) +
    linha('NF-e e boleto para', e.emailNfe) +
    '\nPedidos chegam por ordem de compra numerada, com os dados fiscais nela.';
}

// Quais campos estão faltando — dito na hora, não depois que o fornecedor
// responder "e a inscrição estadual?".
function faltamNoCadastro() {
  const e = (S.cfg || {}).empresa || {};
  return [
    ['Razão social', e.nome], ['CNPJ', e.cnpj], ['Inscrição estadual', e.ie],
    ['Endereço', e.endereco], ['Cidade/UF', e.cidade], ['E-mail para NF-e', e.emailNfe],
  ].filter(([, v]) => !String(v || '').trim()).map(([r]) => r);
}

/* `paraQuem` é opcional: com telefone, o botão do WhatsApp já vai direto para
   aquele fornecedor; sem, abre o WhatsApp para você escolher na agenda. */
function mandarNossosDados(paraQuem = {}) {
  const texto = textoCadastroEmpresa();
  const faltam = faltamNoCadastro();
  const tel = String(paraQuem.telefone || '').replace(/\D/g, '');
  const saudacao = 'Olá' + (paraQuem.contato ? ' ' + paraQuem.contato : '') + '! Seguem os dados da ' +
    (((S.cfg || {}).empresa || {}).nomeCurto || 'nossa empresa') + ' para o cadastro:\n\n';

  abrirModal({
    titulo: 'Nossos dados para cadastro',
    largo: true,
    corpo:
      (faltam.length
        ? '<div class="aviso atencao">Falta preencher: <b>' + esc(faltam.join(', ')) + '</b>. ' +
          'O fornecedor vai pedir esses campos — complete em Configurações antes de mandar.</div>'
        : '<div class="aviso bom">Cadastro completo — é só mandar.</div>') +
      '<p class="legenda">Isto é o que o fornecedor recebe:</p>' +
      '<textarea id="txtCadastro" rows="14" readonly ' +
        'style="width:100%;font-family:ui-monospace,monospace;font-size:.86rem">' +
        esc(texto) + '</textarea>',
    acoes: [
      { texto: 'Fechar', aoClicar: () => fecharModal() },
      { texto: 'Copiar', aoClicar: () => {
        const cx = document.getElementById('txtCadastro');
        if (!navigator.clipboard) { if (cx) { cx.removeAttribute('readonly'); cx.select(); } toast('Selecione e copie à mão', 'ruim'); return; }
        navigator.clipboard.writeText(texto)
          .then(() => toast('Dados copiados', 'bom'))
          .catch(() => toast('Não consegui copiar — selecione o texto à mão', 'ruim'));
      } },
      // O window.open fica DENTRO do clique: depois de um await o navegador não
      // reconhece mais o gesto e o bloqueador de pop-up engole a janela.
      { texto: 'Mandar no WhatsApp', classe: 'zap', aoClicar: () => {
        window.open(linkWhats(tel, saudacao + texto), '_blank');
      } }
    ]
  });
}

TELAS.acessos = function (el) {
  const base = location.origin + location.pathname;

  const linha = (icone, titulo, sub, url, tel, msg) =>
    '<div class="arquivo-solto"><span class="ic">' + icone + '</span>' +
    '<div style="flex:1;min-width:0">' +
      '<div class="nome">' + esc(titulo) + '</div>' +
      '<div class="meta">' + esc(sub) + '</div>' +
      '<input type="text" class="linkzin" value="' + esc(url) + '" readonly>' +
    '</div>' +
    '<div class="acoes">' +
      (tel ? '<button class="btn pequeno zap" data-zap="' + esc(tel) + '" data-msg="' + esc(msg || '') + '">WhatsApp</button>' : '') +
      '<button class="btn pequeno primario" data-copiar="' + esc(url) + '">Copiar</button>' +
    '</div></div>';

  const cotAbertas = lista('cot').filter((c) => c.situacao === 'aberta');
  const docsPublicos = lista('oc')
    .filter((o) => o.tokenPublico && !['rascunho', 'cancelada'].includes(o.situacao))
    .map((o) => ({ tipo: 'oc', r: o, quem: (o.fornecedor || {}).nome, tel: (o.fornecedor || {}).telefone }));

  cabecalho('Links para fornecedor e equipe', 'Endereços sem senha, para entregar a quem está fora do escritório', '');

  el.innerHTML =
    '<div class="aviso info">Nenhum destes links pede senha — e cada pessoa vê só o que é dela. ' +
    'Quem pede material não vê preço; quem responde cotação não vê o concorrente.</div>' +

    '<div class="cartao"><h3>🧾 Nossos dados para o fornecedor cadastrar</h3>' +
      '<p class="legenda">Razão social, CNPJ, inscrições e para onde mandar a nota — do mesmo cadastro que ' +
      'imprime a ordem de compra. Copie ou mande no WhatsApp em vez de digitar na mão.</p>' +
      '<div class="barra-acoes"><button class="btn primario" id="acNossosDados">📤 Abrir o cartão de cadastro</button></div>' +
    '</div>' +

    '<div class="cartao"><h3>🏭 Para a equipe (produção e instalação)</h3>' +
      linha('📋', 'Pedir material', 'Qualquer um da equipe abre e pede — vira solicitação numerada',
        base + '#/solicitar', '', 'Pessoal, para pedir material usem este link: ' + base + '#/solicitar') +
      linha('🔎', 'Andamento das compras', 'Mostra tudo que foi pedido e o que está a caminho',
        base + '#/acompanhar', '', 'Para acompanhar as compras: ' + base + '#/acompanhar') +
    '</div>' +

    '<div class="cartao"><h3>💵 Cotações em aberto</h3>' +
      (cotAbertas.length
        ? cotAbertas.map((c) => (c.fornecedores || []).map((f) =>
            linha(f.respondidoEm ? '✅' : '⏳', f.nome + ' — ' + (c.codigo || ''),
              (f.respondidoEm ? 'já respondeu' : 'aguardando preço') + ' · ' + (c.itens || []).length + ' item(ns)',
              base + '#/cotar/' + c.id + '/' + (f.token || ''), f.telefone,
              'Pedido de cotação ' + (c.codigo || '') + ' da ' + ((S.cfg.empresa || {}).nomeCurto || 'Impresilk') +
              '. Responda por aqui: ' + base + '#/cotar/' + c.id + '/' + (f.token || ''))).join('')).join('')
        : '<p class="legenda">Nenhuma cotação aberta.</p>') +
    '</div>' +

    '<div class="cartao"><h3>🧾 Documentos emitidos</h3>' +
      (docsPublicos.length
        ? docsPublicos.map((x) => linha('🧾',
            (x.r.codigo || '') + ' — ' + (x.quem || ''),
            'ordem de compra · ' + ((SITUACOES[x.r.situacao] || {}).txt || ''),
            base + '#/ver/' + x.tipo + '/' + x.r.id + '/' + x.r.tokenPublico, x.tel,
            'Ordem de compra ' + (x.r.codigo || '') +
            ': ' + base + '#/ver/' + x.tipo + '/' + x.r.id + '/' + x.r.tokenPublico)).join('')
        : '<p class="legenda">Nenhum documento emitido ainda.</p>') +
    '</div>';

  const bnd = document.getElementById('acNossosDados');
  if (bnd) bnd.addEventListener('click', () => mandarNossosDados());

  el.querySelectorAll('[data-copiar]').forEach((b) => b.addEventListener('click', () => {
    const url = b.dataset.copiar;
    if (!navigator.clipboard) { toast('Copie da caixa ao lado: ' + url, 'ruim'); return; }
    navigator.clipboard.writeText(url).then(() => toast('Link copiado', 'bom'))
      .catch(() => toast('Não consegui copiar — selecione e copie à mão', 'ruim'));
  }));
  el.querySelectorAll('[data-zap]').forEach((b) => b.addEventListener('click', () => {
    window.open(linkWhats(b.dataset.zap, b.dataset.msg), '_blank');
  }));
};

/* ── Configurações ─────────────────────────────────────────────────────────── */

/* ── Acessos da equipe (dentro de Configurações) ────────────────────────────
   As contas moram na CENTRAL DE ACESSOS (equipe-auth) — o mesmo login do Brief
   e do PCP. Daqui só se lista, cria e remove; senha nunca passa por este app.

   Era uma tela própria no menu. Virou cartão de Configurações porque é
   configuração, e porque o menu mostrava "Minha senha" para quem não é direção
   e abria a tela de gerenciar TODO MUNDO — que o servidor recusa. Agora quem
   não é direção abre Configurações e vê só o que é dele. */
/* Os dois desenhos de Configurações (direção e o resto) mostram os mesmos dois
   cartões de "minha senha" e "este aparelho" — então os ouvintes moram aqui, um
   lugar só. Duplicar isso é como um lado sai consertado e o outro não. */
function ligarSenhaEAparelho(el) {
  const bs = document.getElementById('trocarSenha');
  if (bs) bs.addEventListener('click', async () => {
    const atual = document.getElementById('senhaAtual').value;
    const a = document.getElementById('senhaNova').value;
    const b = document.getElementById('senhaNova2').value;
    if (!atual) { toast('Digite a senha atual', 'ruim'); return; }
    if (a.length < 6) { toast('Senha muito curta', 'ruim'); return; }
    if (a !== b) { toast('As duas senhas não são iguais', 'ruim'); return; }
    try {
      // A senha é da equipe-auth (Central de Acessos), não deste app.
      exigirAbaEscrita();
      await AUTH.trocarMinhaSenha(atual, a);
      toast('Senha trocada', 'bom');
      ['senhaAtual', 'senhaNova', 'senhaNova2'].forEach((id) => { document.getElementById(id).value = ''; });
    } catch (e) { toast(e.message, 'ruim'); }
  });

  const bn = document.getElementById('salvarNome');
  if (bn) bn.addEventListener('click', () => {
    const n = document.getElementById('meuNome').value.trim();
    if (!n) return;
    try { exigirAbaEscrita(); } catch(e) { toast(e.message, 'ruim'); return; }
    S.quem = n; localStorage.setItem(K.quem, n); toast('Nome salvo', 'bom'); pintarMenu('config');
  });

  // Só apagava a chave da senha compartilhada, que nem é mais usada: o crachá
  // continuava no aparelho e a pessoa seguia dentro. Quem identifica é o crachá.
  const bx = document.getElementById('sair');
  if (bx) bx.addEventListener('click', sair);
}

function cartaoAcessosEquipe() {
  return '<div class="cartao">' +
    '<h3>👥 Acessos da equipe</h3>' +
    '<p class="legenda">Contas do Compras na Central de Acessos. ' +
    'Papéis: <b>admin</b> aprova e configura · <b>comprador</b> cota e emite ordens · ' +
    '<b>solicitante</b> pede material e registra recebimento. A conta vale só para o Compras; ' +
    'Brief e PCP têm as suas na mesma Central.</p>' +
    '<div id="listaContas"><p class="legenda">Carregando contas…</p></div>' +
    '<div class="barra-acoes" style="margin-top:10px">' +
      '<button class="btn primario" id="novaConta">+ Criar acesso</button>' +
    '</div></div>';
}

function ligarAcessosEquipe() {
  const desenhar = async () => {
    const caixa = document.getElementById('listaContas');
    if (!caixa) return;
    try {
      const r = await AUTH.listarContas();
      const contas = r.contas || r.lista || [];
      caixa.innerHTML = contas.length
        ? '<div class="tabela-rolagem"><table><thead><tr><th>Usuário</th><th>Nome</th><th>Papel</th><th>Situação</th><th></th></tr></thead><tbody>' +
          contas.map((c) => '<tr><td>' + esc(c.usuario) + '</td><td>' + esc(c.nome || '—') + '</td>' +
            '<td>' + esc(c.papel || '—') + '</td>' +
            '<td>' + (c.ativo === false ? '<span class="etiqueta et-cancelada">desativado</span>' : '<span class="etiqueta et-entregue">ativo</span>') + '</td>' +
            '<td class="num"><button class="btn pequeno" data-remover="' + esc(c.usuario) + '">Remover</button></td></tr>').join('') +
          '</tbody></table></div>'
        : '<p class="legenda">Nenhuma conta ainda — crie a primeira.</p>';
      caixa.querySelectorAll('[data-remover]').forEach((b) => b.addEventListener('click', async () => {
        if (!await confirmar('Remover o acesso de "' + b.dataset.remover + '" ao Compras?', { perigo: true, ok: 'Remover' })) return;
        try { exigirAbaEscrita(); await AUTH.removerConta(b.dataset.remover); toast('Acesso removido', 'bom'); desenhar(); }
        catch (e) { toast(e.message, 'ruim'); }
      }));
    } catch (e) {
      caixa.innerHTML = '<div class="aviso ruim">' + esc(e.message || 'Sem permissão para listar') +
        '</div><p class="legenda">Só o papel <b>admin</b> (ou a Central do Léo) gerencia contas.</p>';
    }
  };
  desenhar();

  const bn = document.getElementById('novaConta');
  if (bn) bn.addEventListener('click', () => {
    abrirModal({
      titulo: 'Criar acesso ao Compras',
      corpo: '<div id="fConta">' +
        campo('Usuário (para entrar)', entrada('usuario', '')) +
        campo('Nome', entrada('nome', '')) +
        campo('Papel', seletor('papel', 'solicitante', [
          { v: 'admin', t: 'Admin — aprova e configura' },
          { v: 'comprador', t: 'Comprador — cota e emite ordens' },
          { v: 'solicitante', t: 'Solicitante — pede material' }])) +
        campo('Senha inicial (a pessoa troca no primeiro uso)', entrada('senha', '', { tipo: 'password' })) +
      '</div>',
      acoes: [
        { texto: 'Voltar', aoClicar: () => fecharModal() },
        { texto: 'Criar', classe: 'primario', aoClicar: async (fundo) => {
          const d = lerCampos(fundo.querySelector('#fConta'));
          if (!d.usuario || !d.senha) { toast('Preencha usuário e senha', 'ruim'); return; }
          try {
            exigirAbaEscrita();
            await AUTH.salvarConta({ usuario: d.usuario, nome: d.nome, papel: d.papel, senha: d.senha });
            fecharEste(fundo); toast('Acesso criado', 'bom'); desenhar();
          } catch (e) { toast(e.message, 'ruim'); }
        } }
      ]
    });
  });
}

TELAS.config = function (el) {
  const cfg = S.cfg || {};
  const emp = cfg.empresa || {};
  const ass = cfg.assinaturas || {};
  // Quem não é direção abre esta tela só para trocar a própria senha e ajustar
  // o nome do aparelho — o resto é dela e o servidor recusaria de qualquer jeito.
  const manda = ehDirecao();
  cabecalho('Configurações',
    manda ? 'Empresa, destinos, acessos e backup' : 'Sua senha e este aparelho', '');
  S.formAberto = true;

  if (!manda) {
    el.innerHTML =
      '<div class="cartao">' +
        '<h3>🔒 Minha senha</h3>' +
        '<p class="legenda">Vale só para a sua conta, na Central de Acessos. ' +
        'Quem cria e remove acesso das outras pessoas é a direção.</p>' +
        '<div class="campo"><label>Senha atual</label><input type="password" id="senhaAtual"></div>' +
        '<div class="campo"><label>Senha nova</label><input type="password" id="senhaNova" placeholder="mínimo 6 letras/números"></div>' +
        '<div class="campo"><label>Repita a senha nova</label><input type="password" id="senhaNova2"></div>' +
        '<button class="btn primario" id="trocarSenha">Trocar minha senha</button>' +
      '</div>' +
      '<div class="cartao">' +
        '<h3>👤 Este aparelho</h3>' +
        '<div class="linha"><div class="campo"><label>Seu nome</label>' +
          '<input type="text" id="meuNome" value="' + esc(S.quem) + '"></div></div>' +
        '<div class="barra-acoes"><button class="btn" id="salvarNome">Salvar nome</button>' +
        '<button class="btn perigo" id="sair">Sair do painel neste aparelho</button></div>' +
      '</div>';
    ligarSenhaEAparelho(el);
    return;
  }

  el.innerHTML =
    (typeof avisoCadastroEmpresa === 'function' ? avisoCadastroEmpresa(emp) : '') +
    '<div class="cartao" id="cEmpresa">' +
      '<h3>🏢 Dados da empresa</h3>' +
      '<p class="legenda">Vão no cabeçalho da ordem de compra e no cartão que você manda para o fornecedor te cadastrar.</p>' +
      '<div class="linha">' +
        campo('Razão social', entrada('empresa.nome', emp.nome)) +
        campo('Nome curto', entrada('empresa.nomeCurto', emp.nomeCurto)) +
      '</div>' +
      '<div class="linha">' +
        campo('CNPJ', entrada('empresa.cnpj', emp.cnpj, { inputmode: 'numeric' })) +
        campo('Inscrição estadual', entrada('empresa.ie', emp.ie),
          'Escreva ISENTO se for o caso — em branco o fornecedor liga para perguntar') +
        campo('Inscrição municipal', entrada('empresa.im', emp.im)) +
      '</div>' +
      '<div class="linha">' +
        campo('Endereço', entrada('empresa.endereco', emp.endereco, { placeholder: 'Rua, número, bairro' })) +
        campo('Cidade / UF', entrada('empresa.cidade', emp.cidade, { placeholder: 'Montes Claros/MG' })) +
        campo('CEP', entrada('empresa.cep', emp.cep, { inputmode: 'numeric' })) +
      '</div>' +
      '<div class="linha">' +
        campo('Telefone', entrada('empresa.telefone', emp.telefone, { tipo: 'tel' })) +
        campo('E-mail', entrada('empresa.email', emp.email, { tipo: 'email' })) +
        campo('E-mail para NF-e e boleto', entrada('empresa.emailNfe', emp.emailNfe, { tipo: 'email' }),
          'Para onde o fornecedor manda nota e cobrança') +
      '</div>' +
      '<h3 style="margin-top:16px">✍️ Assinaturas dos documentos</h3>' +
      '<p class="legenda">Quem assina a ordem de compra que vai para o fornecedor.</p>' +
      '<div class="linha">' +
        campo('Quem aprova a compra', entrada('assinaturas.diretor.nome', (ass.diretor || {}).nome)) +
        campo('Cargo', entrada('assinaturas.diretor.crea', (ass.diretor || {}).crea)) +
      '</div>' +
      '<div class="linha">' +
        campo('Responsável de compras', entrada('assinaturas.engenheiro.nome', (ass.engenheiro || {}).nome)) +
        campo('Cargo', entrada('assinaturas.engenheiro.crea', (ass.engenheiro || {}).crea)) +
      '</div>' +
      '<div class="barra-acoes">' +
        '<button class="btn primario" id="salvarEmpresa">Salvar</button>' +
        '<button class="btn" id="mandarDados">📤 Mandar nossos dados para um fornecedor</button>' +
      '</div>' +
    '</div>' +

    '<div class="cartao">' +
      '<h3>🏭 Destinos do material</h3>' +
      '<p class="legenda">Para onde o material vai: produção, estoque ou instalação em cliente. Toda solicitação e compra pertence a um destino.</p>' +
      '<table><thead><tr><th>Destino</th><th>Endereço</th><th></th></tr></thead><tbody>' +
      (cfg.obras || []).map((o, i) =>
        '<tr><td><b>' + esc(o.nome) + '</b>' + (o.ativa === false ? ' <span class="etiqueta">desativado</span>' : '') + '</td>' +
        '<td>' + esc(o.endereco || '—') + '</td>' +
        '<td class="num"><button class="btn pequeno" data-obra="' + i + '">Editar</button></td></tr>').join('') +
      '</tbody></table>' +
      '<div class="barra-acoes" style="margin-top:10px"><button class="btn" id="novoDestino">+ Novo destino</button></div>' +
    '</div>' +

    '<div class="grade g2">' +
      // Não existe mais senha compartilhada: cada pessoa entra com a conta dela
      // na Central de Acessos. Este cartão troca a SUA senha, pela equipe-auth.
      '<div class="cartao">' +
        '<h3>🔒 Minha senha</h3>' +
        '<p class="legenda">Vale só para a sua conta. Quem cria e remove acesso das outras pessoas é a ' +
        'direção, no cartão "Acessos da equipe"; quem tem o link da empresa não precisa de senha nenhuma.</p>' +
        '<div class="campo"><label>Senha atual</label><input type="password" id="senhaAtual"></div>' +
        '<div class="campo"><label>Senha nova</label><input type="password" id="senhaNova" placeholder="mínimo 6 letras/números"></div>' +
        '<div class="campo"><label>Repita a senha nova</label><input type="password" id="senhaNova2"></div>' +
        '<button class="btn primario" id="trocarSenha">Trocar minha senha</button>' +
      '</div>' +
      cartaoAcessosEquipe() +
      '<div class="cartao">' +
        '<h3>💾 Backup</h3>' +
        '<p class="legenda">Baixe uma cópia dos registros para guardar em local seguro. A rotina automática externa e sua recuperação precisam ser verificadas; esta tela não confirma backup diário nem inclui o conteúdo dos anexos.</p>' +
        '<div class="barra-acoes">' +
          '<button class="btn" id="baixarBackup">Baixar backup agora</button>' +
          '<button class="btn" id="verLog">Ver histórico de acessos</button>' +
        '</div>' +
        '<div id="usoArq" class="legenda" style="margin-top:10px"></div>' +
      '</div>' +
    '</div>' +

    '<div class="cartao">' +
      '<h3>🔗 Links públicos</h3>' +
      '<p class="legenda">Não pedem senha. Podem ser mandados para qualquer pessoa.</p>' +
      '<div class="arquivo-solto"><span class="ic">📋</span><div><div class="nome">Pedir material (equipe)</div>' +
        '<div class="meta">' + esc(location.origin + location.pathname) + '#/solicitar</div></div>' +
        '<div class="acoes"><button class="btn pequeno" data-copiar="#/solicitar">Copiar</button></div></div>' +
      '<div class="arquivo-solto"><span class="ic">🔎</span><div><div class="nome">Andamento das compras (só o nome)</div>' +
        '<div class="meta">' + esc(location.origin + location.pathname) + '#/acompanhar</div></div>' +
        '<div class="acoes"><button class="btn pequeno" data-copiar="#/acompanhar">Copiar</button></div></div>' +
    '</div>' +

    '<div class="cartao">' +
      '<h3>🗑️ Lixeira</h3>' +
      '<p class="legenda">O que é apagado fica aqui por 90 dias antes de sumir de vez.</p>' +
      '<div id="lixeira"></div>' +
      '<div class="barra-acoes" style="margin-top:10px">' +
        '<button class="btn perigo" id="esvaziar">Esvaziar lixeira agora</button>' +
        '<button class="btn" id="renumerar">Recomeçar a numeração…</button>' +
      '</div>' +
    '</div>' +

    '<div class="cartao">' +
      '<h3>👤 Este aparelho</h3>' +
      '<div class="linha"><div class="campo"><label>Seu nome</label>' +
        '<input type="text" id="meuNome" value="' + esc(S.quem) + '"></div></div>' +
      '<div class="barra-acoes"><button class="btn" id="salvarNome">Salvar nome</button>' +
      '<button class="btn perigo" id="sair">Sair do painel neste aparelho</button></div>' +
    '</div>';

  // Empresa
  document.getElementById('mandarDados').addEventListener('click', () => mandarNossosDados());
  document.getElementById('salvarEmpresa').addEventListener('click', async () => {
    const dados = lerCampos(document.getElementById('cEmpresa'));
    const novo = Object.assign({}, S.cfg, dados);
    novo.assinaturas = Object.assign({}, S.cfg.assinaturas, dados.assinaturas);
    try {
      const r = await api('salvarCfg', { cfg: novo });
      S.cfg = r.cfg; gravarCache(); toast('Dados salvos', 'bom');
    } catch (e) { toast(e.message, 'ruim'); }
  });

  // Obras
  el.querySelectorAll('[data-obra]').forEach((b) => b.addEventListener('click', () => editarObra(Number(b.dataset.obra))));
  document.getElementById('novoDestino').addEventListener('click', () => editarObra(-1));

  ligarSenhaEAparelho(el);
  ligarAcessosEquipe();

  // Backup / log
  document.getElementById('baixarBackup').addEventListener('click', async () => {
    toast('Montando o backup…');
    try {
      const r = await api('backup');
      baixarTexto('backup-compras-' + hojeISO() + '.json', JSON.stringify(r, null, 2));
      toast('Backup baixado', 'bom');
    } catch (e) { toast(e.message, 'ruim'); }
  });
  document.getElementById('verLog').addEventListener('click', async () => {
    try {
      const r = await api('log', { limite: 150 });
      abrirModal({
        titulo: 'Histórico de acessos e alterações',
        largo: true,
        corpo: '<table><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th></tr></thead><tbody>' +
          (r.linhas || []).map((l) => '<tr><td>' + fmt.dataHora(l.em) + '</td><td>' + esc(l.por || '—') + '</td>' +
            '<td>' + esc(l.acao || '') + ' ' + esc(l.codigo || l.obra || '') + '</td></tr>').join('') +
          '</tbody></table>',
        acoes: [{ texto: 'Fechar', aoClicar: () => fecharModal() }]
      });
    } catch (e) { toast(e.message, 'ruim'); }
  });
  apiArq('uso').then((r) => {
    const d = document.getElementById('usoArq');
    if (d) d.textContent = 'Arquivos guardados: ' + r.arquivos + ' (' + fmt.tamanho(r.bytes) + ').';
  }).catch(() => {});

  // Links
  el.querySelectorAll('[data-copiar]').forEach((b) => b.addEventListener('click', () => {
    const url = location.origin + location.pathname + b.dataset.copiar;
    if (!navigator.clipboard) { toast('Copie da barra de endereço: ' + url, 'ruim'); return; }
    navigator.clipboard.writeText(url)
      .then(() => toast('Copiado', 'bom'))
      .catch(() => toast('Não consegui copiar. O link é: ' + url, 'ruim'));
  }));

  document.getElementById('esvaziar').addEventListener('click', async () => {
    if (!await confirmar('Apagar DE VEZ tudo que está na lixeira? Isso não tem volta.', { perigo: true, ok: 'Apagar de vez' })) return;
    try {
      const r = await api('esvaziarLixeira');
      await puxar(); render();
      toast(r.apagados + ' registro(s) apagado(s) de vez', 'bom');
    } catch (e) { toast(e.message, 'ruim'); }
  });

  document.getElementById('renumerar').addEventListener('click', () => {
    abrirModal({
      titulo: 'Recomeçar a numeração',
      corpo:
        '<p>Use na virada de ano ou depois de limpar testes. O próximo documento criado vai receber o número que você escolher.</p>' +
        '<div class="aviso atencao">Se já existir um documento com esse número, vai haver <b>número repetido</b>. ' +
        'Confira antes.</div>' +
        '<div id="fNum"><div class="linha">' +
          campo('Documento', seletor('colecao', 'sc', [
            { v: 'sc', t: 'Solicitações (SC)' }, { v: 'oc', t: 'Ordens de compra (OC)' }, { v: 'cot', t: 'Cotações (CT)' }])) +
          campo('Próximo número', entrada('proximo', '1', { inputmode: 'numeric' })) +
        '</div></div>',
      acoes: [
        { texto: 'Voltar', aoClicar: () => fecharModal() },
        { texto: 'Recomeçar', classe: 'perigo', aoClicar: async (fundo) => {
          const d = lerCampos(fundo.querySelector('#fNum'));
          try {
            const r = await api('reiniciarNumeracao', {
              colecao: d.colecao, proximo: Math.max(1, Math.round(numeroBR(d.proximo)) || 1)
            });
            fecharEste(fundo);
            toast('Próximo número: ' + r.proximo, 'bom');
          } catch (e) { toast(e.message, 'ruim'); }
        } }
      ]
    });
  });

  pintarLixeira();
};

function editarObra(i) {
  const obras = (S.cfg.obras || []).slice();
  const o = i >= 0 ? obras[i] : { id: 'obra' + Date.now().toString(36).slice(-4), nome: '', endereco: '', ativa: true };
  abrirModal({
    titulo: i >= 0 ? 'Editar destino' : 'Novo destino',
    corpo: '<div id="fObra">' +
      campo('Nome do destino', entrada('nome', o.nome, { placeholder: 'Ex.: Fábrica / produção' })) +
      campo('Endereço', entrada('endereco', o.endereco)) +
      campo('Situação', seletor('ativa', o.ativa === false ? 'nao' : 'sim', [{ v: 'sim', t: 'Ativo' }, { v: 'nao', t: 'Desativado' }])) +
      '</div>',
    acoes: [
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Salvar', classe: 'primario', aoClicar: async (fundo) => {
        const d = lerCampos(fundo.querySelector('#fObra'));
        if (!d.nome.trim()) { toast('Dê um nome ao destino', 'ruim'); return; }
        const nova = { id: o.id, nome: d.nome.trim(), endereco: d.endereco.trim(), ativa: d.ativa === 'sim' };
        if (i >= 0) obras[i] = nova; else obras.push(nova);
        try {
          const r = await api('salvarCfg', { cfg: Object.assign({}, S.cfg, { obras }) });
          S.cfg = r.cfg; gravarCache(); fecharModal(); render(); toast('Destino salvo', 'bom');
        } catch (e) { toast(e.message, 'ruim'); }
      } }
    ]
  });
}

function pintarLixeira() {
  const alvo = document.getElementById('lixeira');
  if (!alvo) return;
  const cols = { sc: 'Solicitação', oc: 'Ordem de compra', cot: 'Cotação', forn: 'Fornecedor',
    doc: 'Manual', proj: 'Catálogo', trein: 'Treinamento' };
  const itens = [];
  for (const c of Object.keys(cols)) {
    for (const r of (S.reg[c] || [])) if (r.apagadoEm) itens.push({ c, r });
  }
  if (!itens.length) { alvo.innerHTML = '<p class="legenda">Vazia.</p>'; return; }
  alvo.innerHTML = '<table><tbody>' + itens.map(({ c, r }) =>
    '<tr><td>' + esc(cols[c]) + '</td><td><b>' + esc(r.codigo || r.nome || r.id) + '</b></td>' +
    '<td>apagado ' + fmt.quando(r.apagadoEm) + ' por ' + esc(r.apagadoPor || '—') + '</td>' +
    '<td class="num"><button class="btn pequeno" data-restaurar="' + esc(c) + '|' + esc(r.id) + '">Restaurar</button></td></tr>'
  ).join('') + '</tbody></table>';
  alvo.querySelectorAll('[data-restaurar]').forEach((b) => b.addEventListener('click', async () => {
    const [c, id] = b.dataset.restaurar.split('|');
    try {
      await api('restaurarItem', { colecao: c, id });
      await puxar();
      pintarLixeira();          // a tela de Configurações não se redesenha sozinha
      toast('Restaurado', 'bom');
    } catch (e) { toast(e.message, 'ruim'); }
  }));
}

/* ── Telas públicas ────────────────────────────────────────────────────────── */
function molduraPublica(conteudo, sub) {
  document.getElementById('app').dataset.shell = '';
  document.getElementById('app').innerHTML =
    '<div class="publico"><div class="caixa">' +
      '<div class="marca-topo"><img src="icons/logo-impresilk-branco.png" alt="Impresilk" width="150">' +
      '<p>' + esc(sub || '') + '</p></div>' + conteudo + '</div></div>';
}

function renderPublico(tela, args) {
  if (tela === 'solicitar') return telaSolicitar();
  if (tela === 'acompanhar') return telaAcompanhar();
  if (tela === 'ver') return telaVerPublico(args);
  if (tela === 'cotar') return telaCotarPublico(args);
}

let _cfgPub = null;
async function cfgPublico() {
  if (_cfgPub) return _cfgPub;
  _cfgPub = await api('cfgPublico', {}, { publico: true });
  return _cfgPub;
}

async function telaSolicitar() {
  molduraPublica('<div class="cartao"><p class="legenda">Carregando…</p></div>', 'Solicitação de material');
  let cfg;
  try { cfg = await cfgPublico(); }
  catch { molduraPublica('<div class="cartao"><div class="aviso ruim">Sem internet. Tente de novo quando o sinal voltar.</div></div>', ''); return; }
  if (!cfg.obras || !cfg.obras.length) {
    molduraPublica('<div class="cartao"><div class="aviso atencao">Nenhum destino ativo no momento. ' +
      'Fale com o time de compras da Impresilk.</div></div>', 'Solicitação de material');
    return;
  }

  const lembrado = JSON.parse(localStorage.getItem('compras_solicitante') || '{}');
  const linhaItem = (i) =>
    '<div class="item-linha" data-item>' +
      '<div class="campo descricao"><label>Material</label><input type="text" data-i="descricao" placeholder="Ex.: Vinil branco brilho 1,00m"></div>' +
      '<div class="campo"><label>Unid.</label>' + seletorSimples('unid', cfg.unidades, 'un') + '</div>' +
      '<div class="campo"><label>Quantidade</label><input type="text" data-i="qtd" inputmode="decimal" placeholder="0"></div>' +
      '<button class="lixeira" data-tirar title="Tirar">✕</button>' +
    '</div>';

  molduraPublica(
    '<div class="cartao">' +
      '<h2>Pedir material</h2>' +
      '<p class="legenda">Preencha e envie. O setor de compras recebe na hora e você acompanha pelo número do pedido.</p>' +
      '<div class="publico-vendedor"><h3>Quem está pedindo?</h3><button class="btn" id="pBuscarVendedores" type="button">Selecionar vendedor do Mubisys</button><div id="pVendedores" hidden>'+campo('Vendedor do Mubisys','<select id="pVendedor"><option value="">Selecione seu nome</option></select>')+'</div><p id="pVendedorEstado" class="legenda" role="status">Você também pode informar seus dados abaixo se não for vendedor.</p></div>' +
      '<div class="linha">' +
        campo('Seu nome', '<input type="text" id="pNome" value="' + esc(lembrado.nome || '') + '" placeholder="Nome de quem está pedindo">') +
        campo('Seu WhatsApp', '<input type="tel" id="pTel" value="' + esc(lembrado.telefone || '') + '" inputmode="tel" placeholder="(38) 9 9999-9999">') +
      '</div>' +
      '<div class="linha">' +
        campo('Sua função', '<input type="text" id="pFuncao" value="' + esc(lembrado.funcao || '') + '" placeholder="Ex.: Encarregado">') +
        campo('Destino', '<select id="pObra">' + cfg.obras.map((o) => '<option value="' + esc(o.id) + '">' + esc(o.nome) + '</option>').join('') + '</select>') +
      '</div>' +
      '<div class="linha">' +
        campo('Setor', '<select id="pSetor">' + cfg.setores.map((s) => '<option>' + esc(s) + '</option>').join('') + '</select>') +
        campo('Precisa até', '<input type="date" id="pData" value="' + esc(hojeISO()) + '">') +
      '</div>' +
      campo('Urgência',
        '<div class="opcoes" id="pUrg">' +
          '<label class="opcao marcada"><input type="radio" name="urg" value="normal" checked>Normal</label>' +
          '<label class="opcao"><input type="radio" name="urg" value="urgente">Urgente</label>' +
          '<label class="opcao"><input type="radio" name="urg" value="critica">Parou a produção</label>' +
        '</div>') +
      '<h3 style="margin-top:18px">O que você precisa</h3>' +
      '<div id="pItens">' + linhaItem() + linhaItem() + '</div>' +
      '<button class="btn" id="pMais">+ Adicionar item</button>' +
      campo('Para quê / observação', '<textarea id="pObs" placeholder="Ex.: para a fachada da O.S. 4821 — instalar sexta"></textarea>') +
      '<div class="barra-acoes" style="margin-top:10px"><button class="btn primario" id="pEnviar" style="width:100%">Enviar solicitação</button></div>' +
      '<div id="pErro" style="margin-top:10px"></div>' +
    '</div>' +
    '<div style="text-align:center"><a class="btn fantasma" href="#/acompanhar">Ver o andamento das compras</a></div>',
    'Solicitação de material');

  ligarRotulosRede(document.querySelector('#app'));
  let vendedoresLink=[];
  const selVendedor=document.getElementById('pVendedor'),bVendedores=document.getElementById('pBuscarVendedores'),nomeLink=document.getElementById('pNome'),funcaoLink=document.getElementById('pFuncao');
  bVendedores.onclick=async()=>{bVendedores.disabled=true;const estado=document.getElementById('pVendedorEstado');estado.textContent='Consultando vendedores ativos no Mubisys…';try{const r=await api('vendedoresPublicos',{}, {publico:true});if(!r.ok||!Array.isArray(r.vendedores))throw new Error(r.error||'Lista indisponível.');const anterior=selVendedor.value;vendedoresLink=r.vendedores;selVendedor.innerHTML='<option value="">Informar meu nome manualmente</option>'+r.vendedores.map(v=>'<option value="'+esc(v.id)+'">'+esc(v.nome)+'</option>').join('');selVendedor.value=r.vendedores.some(v=>v.id===anterior)?anterior:'';selVendedor.onchange();document.getElementById('pVendedores').hidden=false;estado.textContent=r.vendedores.length+' vendedores ativos · consulta '+fmt.dataHora(r.em);bVendedores.textContent='Consultar vendedores novamente';}catch(e){estado.textContent='Não foi possível carregar os vendedores: '+e.message;}finally{bVendedores.disabled=false;}};
  selVendedor.onchange=()=>{const v=vendedoresLink.find(x=>x.id===selVendedor.value);if(v){nomeLink.value=v.nome;funcaoLink.value='Vendedor';}nomeLink.readOnly=!!v;funcaoLink.readOnly=!!v;};
  let chaveEnvio;
  try { chaveEnvio = sessionStorage.getItem('compras_envio_publico'); } catch { /* navegador privado */ }
  chaveEnvio ||= crypto.randomUUID();
  const itens = document.getElementById('pItens');
  const ligarLinha = (linha) => linha.querySelector('[data-tirar]').addEventListener('click', () => {
    if (itens.children.length > 1) linha.remove();
  });
  Array.from(itens.children).forEach(ligarLinha);
  document.getElementById('pMais').addEventListener('click', () => {
    if (itens.children.length >= 40) { toast('Cada solicitação aceita até 40 materiais.', 'ruim'); return; }
    itens.insertAdjacentHTML('beforeend', linhaItem());
    ligarLinha(itens.lastElementChild);
    itens.lastElementChild.querySelector('input').focus();
  });
  document.getElementById('pUrg').addEventListener('change', (e) => {
    document.querySelectorAll('#pUrg .opcao').forEach((o) => o.classList.toggle('marcada', o.contains(e.target)));
  });

  document.getElementById('pEnviar').addEventListener('click', async () => {
    const erro = document.getElementById('pErro');
    const nome = document.getElementById('pNome').value.trim();
    const tel = document.getElementById('pTel').value.trim();
    if (!nome || tel.replace(/\D/g, '').length < 10) {
      erro.innerHTML = '<div class="aviso ruim">Escreva seu nome e um WhatsApp com DDD — é por ele que a gente te responde.</div>';
      return;
    }
    const linhas = Array.from(itens.querySelectorAll('[data-item]')).map((l) => ({
      descricao: l.querySelector('[data-i=descricao]').value.trim(),
      unid: l.querySelector('[data-i=unid]').value,
      qtd: numeroBR(l.querySelector('[data-i=qtd]').value)
    })).filter((x) => x.descricao);
    if(linhas.some(i=>!Number.isFinite(i.qtd)||i.qtd<=0)){erro.innerHTML='<div class="aviso ruim">Informe uma quantidade positiva para cada material.</div>';return;}
    if (!linhas.length) { erro.innerHTML = '<div class="aviso ruim">Escreva pelo menos um material.</div>'; return; }

    const obraSel = document.getElementById('pObra');
    const opcaoObra = obraSel.options[obraSel.selectedIndex];
    if (!opcaoObra) {
      erro.innerHTML = '<div class="aviso ruim">Nenhum destino ativo no momento. Fale com o escritório.</div>';
      return;
    }
    const registro = {
      obraId: obraSel.value,
      obra: opcaoObra.text,
      solicitante: { nome, telefone: tel, funcao: document.getElementById('pFuncao').value.trim(),vendedorMubiId:selVendedor.value||'' },
      setor: document.getElementById('pSetor').value,
      necessidadeEm: document.getElementById('pData').value,
      urgencia: (document.querySelector('input[name=urg]:checked') || {}).value || 'normal',
      justificativa: document.getElementById('pObs').value.trim(),
      itens: linhas
    };
    localStorage.setItem('compras_solicitante', JSON.stringify(registro.solicitante));

    const enviar=document.getElementById('pEnviar');if(enviar.disabled)return;enviar.disabled=true;
    erro.innerHTML = '<div class="aviso info">Enviando…</div>';
    try {
      try { sessionStorage.setItem('compras_envio_publico', chaveEnvio); } catch { /* conserva a chave na aba */ }
      const r = await api('novaSolicitacao', { registro, chaveEnvio }, { publico: true });
      try { sessionStorage.removeItem('compras_envio_publico'); } catch { /* navegador privado */ }
      molduraPublica(
        '<div class="cartao" style="text-align:center">' +
          '<div style="font-size:3rem">✅</div>' +
          '<h2>Pedido enviado</h2>' +
          '<p>Seu número é <b style="font-size:1.4rem;color:var(--azul)">' + esc(r.codigo) + '</b></p>' +
          '<p class="legenda">O setor de compras já recebeu. Para ver o andamento é só abrir o mesmo link e escrever seu nome.</p>' +
          '<div class="barra-acoes" style="justify-content:center">' +
            '<a class="btn primario" href="#/acompanhar">Ver o andamento</a>' +
            '<button class="btn" onclick="location.reload()">Fazer outro pedido</button>' +
          '</div>' +
        '</div>', 'Solicitação registrada');
    } catch (e) {
      enviar.disabled=false;
      if (e.status === 409) {
        try { sessionStorage.removeItem('compras_envio_publico'); } catch { /* navegador privado */ }
        chaveEnvio = crypto.randomUUID();
      }
      erro.innerHTML = '<div class="aviso ruim">' + esc(e.message === 'Failed to fetch' ? 'Sem internet. Tente de novo em instantes.' : e.message) + '</div>';
    }
  });
}

const seletorSimples = (nome, opcoes, padrao) =>
  '<select data-i="' + nome + '">' + opcoes.map((o) =>
    '<option' + (o === padrao ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select>';

// Quadro de andamento das compras. Abre JÁ com tudo na tela — quem está na
// quer ver, não preencher formulário. O nome é opcional e serve só para separar
// "meus pedidos" do resto. Sem preço e sem valor de ordem: isso é informação
// comercial e o link circula no grupo do WhatsApp.
async function telaAcompanhar() {
  const lembrado = JSON.parse(localStorage.getItem('compras_solicitante') || '{}');

  molduraPublica(
    '<div id="aSaida"><div class="cartao"><div class="aviso info">Carregando o andamento…</div></div></div>' +
    '<div class="cartao">' +
      '<div class="linha" style="align-items:flex-end">' +
        campo('Destacar os pedidos de (opcional)',
          '<input type="text" id="aNome" value="' + esc(lembrado.nome || '') + '" placeholder="Seu nome" autocomplete="name">') +
        '<div style="flex:0 0 auto"><button class="btn" id="aAtualizar">Atualizar</button></div>' +
      '</div>' +
    '</div>' +
    '<div style="text-align:center"><a class="btn primario" href="#/solicitar">Fazer um novo pedido</a></div>',
    'Andamento das compras');

  let pedidos = [];
  let emQuando = '';

  const pintar = () => {
    const saida = document.getElementById('aSaida');
    if (!saida) return;
    const nome = (document.getElementById('aNome') || {}).value || '';
    if (!pedidos.length) {
      saida.innerHTML = '<div class="cartao">' + vazio('📋', 'Nada pedido ainda',
        'Assim que alguém pedir material, aparece aqui.') + '</div>';
      return;
    }
    const meus = nome.trim().length >= 3 ? pedidos.filter((p) => mesmaPessoa(p.quem, nome)) : [];
    const outros = pedidos.filter((p) => !meus.includes(p));
    saida.innerHTML =
      (meus.length ? '<div class="cartao"><h3>Meus pedidos</h3>' + meus.map(cartaoPedido).join('') + '</div>' : '') +
      '<div class="cartao"><h3>' + (meus.length ? 'Outros pedidos da empresa' : 'Pedidos da empresa') +
        ' <span class="etiqueta">' + outros.length + '</span></h3>' +
        (outros.length ? outros.map(cartaoPedido).join('') : '<p class="legenda">Nenhum outro pedido.</p>') + '</div>' +
      '<p class="legenda" style="text-align:center">Atualizado ' + esc(emQuando) + '.</p>';
  };

  const carregar = async () => {
    try {
      const r = await api('andamento', { nome: (document.getElementById('aNome') || {}).value || '' }, { publico: true });
      pedidos = r.pedidos || [];
      emQuando = fmt.quando(r.em);
      pintar();
    } catch (e) {
      const saida = document.getElementById('aSaida');
      if (saida) saida.innerHTML = '<div class="cartao"><div class="aviso ruim">' +
        esc(e.message === 'Failed to fetch' ? 'Sem internet. Tente de novo quando o sinal voltar.' : e.message) +
        '</div></div>';
    }
  };

  document.getElementById('aAtualizar').addEventListener('click', carregar);
  // Digitar o nome só reorganiza a tela; não precisa ir ao servidor de novo.
  document.getElementById('aNome').addEventListener('input', () => {
    const n = document.getElementById('aNome').value.trim();
    localStorage.setItem('compras_solicitante', JSON.stringify(Object.assign({}, lembrado, { nome: n })));
    pintar();
  });

  carregar();
}

// "chico" e "Chico Encarregado" são a mesma pessoa para efeito de destaque.
function mesmaPessoa(a, b) {
  const limpa = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const A = limpa(a), B = limpa(b);
  return !!A && !!B && (A === B || A.startsWith(B) || B.startsWith(A));
}

// Um pedido no quadro: o que foi pedido, em que pé está e quando chega.
function cartaoPedido(p) {
  const compras = (p.compras || []).filter(c => c.situacao !== 'cancelada');
  const encerrado = ['atendida', 'recusada', 'cancelada'].includes(p.situacao) ||
    ['RECEBIDO', 'CANCELADO'].includes(p.statusAcompanhamento);
  const pendentes = encerrado ? [] : compras.filter(c => c.situacao !== 'entregue');
  const proxima = pendentes.map(c => c.entregaPrevista).filter(Boolean).sort()[0];
  const dias = proxima ? diasAte(proxima) : null;
  const previsao = !pendentes.length ? ''
    : dias == null ? '<span class="etiqueta">sem data de entrega</span>'
    : dias < 0 ? '<span class="etiqueta et-vencido">' + (-dias) + ' dia(s) de atraso</span>'
    : dias === 0 ? '<span class="etiqueta et-vencendo">chega hoje</span>'
    : '<span class="etiqueta">chega em ' + dias + ' dia(s)</span>';
  const materiais = (p.itens || []).map(i => esc(i.descricao) +
    (i.qtd == null ? '' : ' (' + fmt.numero(i.qtd) + ' ' + esc(i.unid || '') + ')')).join(' · ');

  return '<div class="arquivo-solto" style="align-items:flex-start">' +
    '<span class="ic">' + (p.situacao === 'atendida' ? '✅' : p.situacao === 'recusada' ? '⛔' : '📦') + '</span>' +
    '<div style="flex:1;min-width:0">' +
      '<div class="nome">' + esc(p.codigo || '—') + ' · ' + esc(p.quem) +
        ' ' + (p.statusAcompanhamento == null ? etiqueta(p.situacao) : seloStatusAcompanhamento({status:p.statusAcompanhamento}, false)) + ' ' + etiquetaUrgencia(p.urgencia) + '</div>' +
      '<div class="meta">' + esc(p.obra || '') + (p.setor ? ' · ' + esc(p.setor) : '') +
        ' · pedido ' + fmt.quando(p.criadoEm) + '</div>' +
      '<div class="meta">' + (esc(p.materialTexto || '') || materiais) + '</div>' +
      (p.motivoRecusa ? '<div class="meta" style="color:var(--vermelho)">Recusado: ' + esc(p.motivoRecusa) + '</div>' : '') +
      (compras.length
        ? '<div class="meta" style="margin-top:4px">' + compras.map((c) =>
            '🧾 ' + esc(c.codigo || '') + ' — ' + esc((SITUACOES[c.situacao] || {}).txt || c.situacao) +
            (c.fornecedor ? ' · ' + esc(c.fornecedor) : '') +
            (c.entregaPrevista ? ' · previsto ' + fmt.data(c.entregaPrevista) : '') +
            (c.situacao === 'entregue' && c.recebidoEm ? ' · recebido em ' + fmt.data(dataEntregaLocal(c.recebidoEm)) : '')).join('<br>') +
          ' ' + previsao + '</div>'
        : '') +
    '</div></div>';
}

// #/ver/oc/<id>/<token> — o que o fornecedor abre pelo WhatsApp
async function telaVerPublico(args) {
  const [tipo, id, t] = args;   // tipo é sempre 'oc': só ordem de compra tem link público
  molduraPublica('<div class="cartao"><p class="legenda">Abrindo documento…</p></div>', '');
  try {
    const r = await api('verPublico', { tipo, id, t }, { publico: true });
    const d = r.registro;

    molduraPublica(
      '<div class="cartao">' +
        '<div class="barra-acoes" style="justify-content:space-between">' +
          '<h2 style="margin:0">' + esc(d.codigo) + '</h2>' + etiqueta(d.situacao) +
        '</div>' +
        '<p class="legenda">' + esc(r.cfg.empresa.nome) + (r.cfg.empresa.cnpj ? ' · CNPJ ' + esc(fmt.cnpj(r.cfg.empresa.cnpj)) : '') + '</p>' +
        '<div class="linha" style="margin-top:10px">' +
          '<div><b>Fornecedor</b><br>' + esc((d.fornecedor || {}).nome || '—') + '</div>' +
          '<div><b>Destino</b><br>' + esc(d.obra || '—') +
            ('<div class="meta">O.S. registrada na ordem · ' + esc(rotuloOSCompra(r.referenciasOS?.emitida ?? (r.referenciasOS ? null : d.os))) + '</div>') + '</div>' +
          '<div><b>Prazo de entrega</b><br>' + esc(d.prazoEntrega || '—') + '</div>' +
        '</div>' +
        '<div class="tabela-rolagem" style="margin-top:14px"><table><thead><tr><th>#</th><th>Descrição</th><th class="num">Qtd</th><th class="num">Unit.</th><th class="num">Total</th></tr></thead><tbody>' +
        (d.itens || []).map((i, n) => '<tr><td>' + (n + 1) + '</td><td>' + esc(i.descricao) +
          (r.referenciasOS ? '<div class="meta">O.S. vigente · '+esc(rotuloOSCompra(r.referenciasOS.porItem[n]))+'</div>' : '') +
          (i.marca ? '<div class="meta" style="font-size:.8rem;color:var(--texto-fraco)">' + esc(i.marca) + '</div>' : '') + '</td>' +
          '<td class="num">' + fmt.numero(i.qtd) + ' ' + esc(i.unid || '') + '</td>' +
          '<td class="num">' + fmt.brl(i.preco) + '</td><td class="num">' + fmt.brl((Number(i.qtd) || 0) * (Number(i.preco) || 0)) + '</td></tr>').join('') +
        '</tbody><tfoot><tr><td colspan="4">Total</td><td class="num">' + fmt.brl(d.totalLiquido != null ? d.totalLiquido : d.total) + '</td></tr></tfoot></table></div>' +
        (d.observacoes ? '<p style="margin-top:12px"><b>Observações:</b> ' + esc(d.observacoes) + '</p>' : '') +
        '<div class="barra-acoes" style="margin-top:14px"><button class="btn primario" id="vPdf">Baixar em PDF</button></div>' +
      '</div>', 'Ordem de compra');
    document.getElementById('vPdf').addEventListener('click', () => {
      pdfOC(d, r.cfg, r.referenciasOS || { emitida:d.os, porItem:(d.itens || []).map(() => d.os) });
    });
  } catch (e) {
    molduraPublica('<div class="cartao"><div class="aviso ruim">' + esc(e.message) + '</div></div>', '');
  }
}

/* ── Partida ───────────────────────────────────────────────────────────────── */
async function iniciarCompras(){
  if (PUBLICAS.includes(rotaAtual().tela)) { render(); return; }
  // A aba de edição já recuperou a cópia e a fila ao assumir o controle.
  if (!await iniciarControleAbas()) await lerCache();
  if (!AUTH.temCracha()) await tentarEntradaGoogle();
  render();
  if (AUTH.temCracha()) puxar();
}
iniciarCompras().catch(e=>{console.error('Abertura:',e);render();toast('Não foi possível abrir a cópia local. Conecte e sincronize.','ruim');});
// Era `if (S.senhaHash) puxar()` — e S.senhaHash vem da chave da senha
// compartilhada, que ninguém escreve desde que o login virou crachá. Resultado:
// o app NUNCA sincronizava ao abrir. Quem chegava de manhã via o cache de
// ontem até fazer alguma ação que puxasse. Quem identifica hoje é o crachá.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
