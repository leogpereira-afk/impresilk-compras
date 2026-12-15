/* Compras — o miolo do sistema:
   solicitação da empresa → aprovação → cotação → ordem de compra → WhatsApp →
   a caminho → recebimento com foto → entregue.
   Também cuida do cadastro de fornecedores. */

/* ── Apoio ─────────────────────────────────────────────────────────────────── */
// Fotos já baixadas, por id de arquivo. Evita rebaixar tudo a cada redesenho.
const CACHE_FOTOS = new Map();
const obras = () => (S.cfg && S.cfg.obras) || [];
// Lista de configuração à prova de cfg ainda não carregado (login que deu certo
// com o snapshot falhando deixava S.cfg nulo e a tela estourava).
const cfgLista = (nome) => (S.cfg && Array.isArray(S.cfg[nome]) ? S.cfg[nome] : []);
const nomeObra = (id) => (obras().find((o) => o.id === id) || {}).nome || '';
const unidades = () => (cfgLista('unidades').length ? S.cfg.unidades : ['un']);

const ordemNomeFornecedor = new Intl.Collator('pt-BR', {
  sensitivity: 'base', numeric: true, ignorePunctuation: true
});
function ordenarFornecedores(registros) {
  return registros.slice().sort((a, b) =>
    ordemNomeFornecedor.compare(String(a.nome || '').trim(), String(b.nome || '').trim()) ||
    String(a.id || '').localeCompare(String(b.id || '')));
}
function fornecedoresAtivos() {
  return ordenarFornecedores(lista('forn'));
}

/* ══════════════════════════════════════════════════════════════════════════
   QUEM FORNECE ISSO — casa o material pedido com o cadastro e com o histórico
   Sem isso, quem recebe a solicitação abre a agenda e tenta lembrar de cabeça
   quem vende telha. O sistema já sabe: ele guardou toda compra e toda cotação.
   ══════════════════════════════════════════════════════════════════════════ */

// Palavras que não distinguem material nenhum (unidade, embalagem, enchimento).
const PALAVRA_VAZIA = new Set(['para', 'com', 'sem', 'pra', 'dos', 'das', 'nos', 'nas',
  'tipo', 'marca', 'unid', 'saco', 'sacos', 'caixa', 'caixas', 'pacote', 'rolo', 'rolos',
  'metro', 'metros', 'litro', 'litros', 'peca', 'pecas', 'material', 'obra', 'novo', 'nova',
  'qualidade', 'primeira', 'comum', 'kit', 'jogo', 'par', 'und', 'pct']);

function palavrasChave(txt) {
  return String(txt || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((p) => p.length >= 3 && !PALAVRA_VAZIA.has(p) && !/^\d+$/.test(p));
}

// Índice do que cada fornecedor já vendeu (OC) ou cotou com preço.
function historicoDeVenda() {
  const idx = new Map();
  const por = (id, nome, txt, onde, vendeu) => {
    const k = id || chaveNome(nome);
    if (!k || !txt) return;
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push({ txt, onde, vendeu });
  };
  for (const o of lista('oc')) {
    if (o.situacao === 'cancelada') continue;
    for (const i of (o.itens || [])) por(o.fornecedorId, (o.fornecedor || {}).nome, i.descricao, o.codigo, true);
  }
  // Ter dado preço numa cotação também conta: ele trabalha com o material,
  // mesmo que a compra tenha ficado com outro.
  for (const c of lista('cot')) {
    for (const f of (c.fornecedores || [])) {
      if (!f.respondidoEm) continue;
      for (const i of (c.itens || [])) {
        if ((f.precos || {})[i.id] != null) por(f.fornecedorId, f.nome, i.descricao, c.codigo, false);
      }
    }
  }
  return idx;
}

// Fornecedores que casam com os itens pedidos, do mais provável para o menos.
// Já ter vendido o material pesa mais que estar escrito no cadastro.
function sugerirFornecedores(itens, limite = 6) {
  const alvo = (itens || [])
    .map((i) => ({ desc: i.descricao, item: i, pal: new Set(palavrasChave(i.descricao)) }))
    .filter((x) => x.pal.size);
  if (!alvo.length) return [];

  const hist = historicoDeVenda();
  const saida = [];

  for (const f of fornecedoresAtivos()) {
    const cad = new Set(palavrasChave(f.categorias));
    const vendas = hist.get(f.id) || hist.get(chaveNome(f.nome)) || [];
    let pontos = 0;
    const motivos = [];

    for (const a of alvo) {
      const vinculo = ofertaMaterial(f.id, a.item);
      if (vinculo) { pontos += 100; motivos.push('catálogo vinculado: <b>' + esc(vinculo.nomeFornecedor) + '</b> · ' + esc(vinculo.unidade)); continue; }
      let jaVendeu = null;
      let maisPalavras = 0;
      for (const v of vendas) {
        const pv = new Set(palavrasChave(v.txt));
        const n = [...a.pal].filter((p) => pv.has(p)).length;
        // Empate: a venda de verdade ganha da cotação.
        if (n > maisPalavras || (n === maisPalavras && n > 0 && v.vendeu && !(jaVendeu || {}).vendeu)) {
          maisPalavras = n; jaVendeu = v;
        }
      }
      if (jaVendeu) {
        pontos += maisPalavras * (jaVendeu.vendeu ? 3 : 2);
        motivos.push((jaVendeu.vendeu ? 'já forneceu <b>' : 'já deu preço em <b>') + esc(jaVendeu.txt) + '</b>' +
          (jaVendeu.onde ? ' na ' + esc(jaVendeu.onde) : ''));
        continue;
      }
      const noCadastro = [...a.pal].filter((p) => cad.has(p)).length;
      if (noCadastro) {
        pontos += noCadastro;
        motivos.push('cadastro: ' + esc(f.categorias || ''));
      }
    }

    if (pontos) {
      // Quem já provou que entrega sobe na lista: a sugestão deixa de ser só
      // "quem tem o material" e passa a ser "quem tem o material E cumpre".
      const q = notaFornecedor(f);
      saida.push({ forn: f, pontos, vendas: vendas.length, nota: q.nota,
        motivos: [...new Set(motivos)].slice(0, 3) });
    }
  }

  return saida.sort((a, b) =>
    b.pontos - a.pontos ||
    (b.nota == null ? -1 : b.nota) - (a.nota == null ? -1 : a.nota) ||
    b.vendas - a.vendas).slice(0, limite);
}

// Linha de item usada nos formulários (com ou sem preço).
/* ── Catálogo de produtos do ERP ────────────────────────────────────────────
   Quem pede material digitava do zero, e a mesma chapa virava "ACM 3mm",
   "acm 3 mm branco" e "Chapa ACM". Depois nada casa: nem o histórico de quem
   já vendeu aquilo, nem a comparação de preço entre cotações.

   O catálogo fica GUARDADO no aparelho (o ERP leva 25-40s por página; buscar
   a cada digitação seria insuportável) e é atualizado quando a pessoa manda.
   É sugestão, nunca amarra: material fora do catálogo continua sendo digitado
   à mão -- compra de emergência não espera cadastro no ERP. */
const K_CATALOGO = 'compras_catalogo_v1';

function catalogoProdutos() {
  if (S._catalogo) return S._catalogo;
  try {
    const cru = JSON.parse(localStorage.getItem(K_CATALOGO) || 'null');
    S._catalogo = cru && Array.isArray(cru.produtos) ? cru : { produtos: [], em: '' };
  } catch { S._catalogo = { produtos: [], em: '' }; }
  return S._catalogo;
}

function htmlDatalistProdutos() {
  const c = catalogoProdutos();
  if (!c.produtos.length) return '';
  return '<datalist id="catalogoProdutos">' +
    c.produtos.slice(0, 2000).map((p) =>
      '<option value="' + esc(p.nome) + '">' + esc([p.codigo, p.categoria].filter(Boolean).join(' · ')) + '</option>'
    ).join('') + '</datalist>';
}

async function trazerProdutosDoMubi() {
  const fundo = abrirModal({
    titulo: 'Matérias-primas do Mubisys',
    corpo: '<div id="prodCorpo"><div class="aviso info">Falando com o Mubisys… ' +
      'O ERP é lento (25 a 40 segundos por página) — pode deixar aberto.</div></div>',
    acoes: [{ texto: 'Fechar', aoClicar: () => fecharModal() }]
  });
  const corpo = fundo.querySelector('#prodCorpo');
  try {
    let todos = [], p = 1, paginas = 1;
    for (;;) {
      corpo.innerHTML = '<div class="aviso info">Trazendo — página ' + p +
        (paginas > 1 ? ' de ' + paginas : '') + '…</div>';
      const r = await api('produtosMubi', { pagina: p, catalogo: 'materias' });
      if (!r.ok) throw new Error(r.error || 'O Mubisys não respondeu');
      todos = todos.concat(r.produtos || []);
      paginas = r.paginas || 1;
      if (!r.temMais) break;
      if (p >= 40) throw new Error('Catálogo excede 40 páginas. O catálogo anterior foi mantido; a carga não foi concluída.');
      if (!fundo.isConnected) return;
      p++;
    }
    // Mesmo nome repetido no ERP vira uma sugestão só.
    const porNome = new Map();
    for (const x of todos) if (x.nome && !porNome.has(x.nome.toLowerCase())) porNome.set(x.nome.toLowerCase(), x);
    const catalogo = { produtos: [...porNome.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')), em: new Date().toISOString() };
    S._catalogo = catalogo;
    try { localStorage.setItem(K_CATALOGO, JSON.stringify(catalogo)); } catch { /* aparelho cheio: fica só em memória */ }
    corpo.innerHTML = '<div class="aviso bom">' + catalogo.produtos.length +
      ' matéria(s)-prima(s) no catálogo. Agora eles aparecem enquanto você digita o material.</div>';
  } catch (e) {
    corpo.innerHTML = '<div class="aviso ruim">' + esc(e.message || 'Falha ao trazer o catálogo') + '</div>';
  }
}

function descricaoMaterialPadrao(m){return m.nome+(m.especificacao?' — '+m.especificacao.replace(/\n/g,' · '):'');}
function linhaItem(it = {}, comPreco = false) {
  const uns = [...new Set([...unidades(), it.unid].filter(Boolean))];
  const mats = redeAtivos('mat');
  if (it.materialId && !mats.some(m => m.id === it.materialId)) {
    mats.push(achar('mat', it.materialId) || { id: it.materialId, nome: it.descricao || 'Material do pedido', unidade: it.unid || '' });
  }
  return '<div class="item-linha' + (comPreco ? ' com-preco' : '') + '" data-item' +
    (it.id ? ' data-id="' + esc(it.id) + '"' : '') + ' data-origem-sc-id="' + esc(it.origemScId || '') + '" data-origem-sc-item-id="' + esc(it.origemScItemId || '') + '" data-nome-fornecedor="' + esc(it.nomeFornecedor || '') + '" data-codigo-fornecedor="' + esc(it.codigoFornecedor || '') + '">' +
    '<div class="campo descricao"><label>Material padrão (opcional)</label><select data-i="materialId"><option value="">Descrição livre — sem agrupamento</option>' + mats.map(m => '<option value="' + esc(m.id) + '"' + (it.materialId === m.id ? ' selected' : '') + '>' + esc(m.nome) + ' · ' + esc(m.unidade) + '</option>').join('') + '</select>' + (podeVer('materiais') ? '<button type="button" class="btn pequeno produto-montar-item" data-montar-produto>Montar produto por cor e medida</button>' : '') + '<label>Descrição da compra</label>' +
      '<input type="text" data-i="descricao" value="' + esc(it.descricao || '') + '" placeholder="Material / serviço"' +
      (catalogoProdutos().produtos.length ? ' list="catalogoProdutos"' : '') + '></div>' +
    '<div class="campo"><label>Unid.</label><select data-i="unid">' +
      uns.map((u) => '<option' + (u === (it.unid || 'un') ? ' selected' : '') + '>' + esc(u) + '</option>').join('') +
    '</select></div>' +
    '<div class="campo"><label>Qtd</label><input type="text" data-i="qtd" inputmode="decimal" value="' + esc(paraCampo(it.qtd)) + '"></div>' +
    (comPreco ?
      '<div class="campo"><label>Preço unit.</label><input type="text" data-i="preco" inputmode="decimal" value="' + esc(paraCampo(it.preco)) + '"></div>' +
      '<div class="campo"><label>Marca / obs</label><input type="text" data-i="marca" value="' + esc(it.marca || '') + '"></div>'
      : '') +
    '<button type="button" class="lixeira" data-tirar title="Tirar item" aria-label="Tirar item">✕</button>' +
  '</div>';
}

function lerItens(raiz, comPreco) {
  return Array.from(raiz.querySelectorAll('[data-item]')).map((l, i) => {
    const v = (n) => { const e = l.querySelector('[data-i=' + n + ']'); return e ? e.value : ''; };
    return {
      id: l.dataset.id || (Date.now().toString(36) + i),
      n: i + 1,
      materialId: v('materialId'), origemScId: l.dataset.origemScId || '', origemScItemId: l.dataset.origemScItemId || '',
      nomeFornecedor: l.dataset.nomeFornecedor || '', codigoFornecedor: l.dataset.codigoFornecedor || '',
      descricao: v('descricao').trim(),
      unid: v('unid'),
      qtd: numeroBR(v('qtd')),
      preco: comPreco ? numeroBR(v('preco')) : undefined,
      marca: comPreco ? v('marca').trim() : undefined
    };
  }).filter((x) => x.descricao);
}

function ligarItens(caixa, comPreco) {
  const ligar = (linha) => {
    const sm = linha.querySelector('[data-i=materialId]'), un = linha.querySelector('[data-i=unid]');
    const oc = comPreco && caixa.id === 'itensOC' && S.ocEditando;
    const recebido = oc && jaRecebido(oc, linha.dataset.id) > 0;
    const {origemScId, origemScItemId, id} = linha.dataset;
    const solicitacao = origemScId ? achar('sc', origemScId) : null;
    const explicito = solicitacao?.itens?.find(item => String(item.id) === String(origemScItemId));
    const legado = !origemScId && !origemScItemId && oc?.id && id && lista('sc').some(sc =>
      (sc.itens || []).some(item => item.materialId && vinculaItemOC(sc,item,oc,{id})));
    const produtoVinculado = explicito?.materialId || legado;
    if (recebido || produtoVinculado) {
      un.disabled = true; if (sm) sm.disabled = true;
      un.title = produtoVinculado ? 'Unidade do produto solicitado.' : 'Este item já teve recebimento. A unidade precisa ser preservada.';
      if (sm) sm.title = produtoVinculado ? 'Produto vinculado à solicitação.' : 'Este item já teve recebimento. Preserve o material do pedido.';
      const montar = linha.querySelector('[data-montar-produto]'); if (montar) montar.disabled = true;
    }
    if (sm) sm.addEventListener('change', () => { const m = achar('mat', sm.value); if (!m) return; linha.dataset.nomeFornecedor = ''; linha.dataset.codigoFornecedor = ''; linha.querySelector('[data-i=descricao]').value = descricaoMaterialPadrao(m); if (![...un.options].some(o => o.value === m.unidade)) un.add(new Option(m.unidade, m.unidade)); un.value = m.unidade; });
    un.addEventListener('change', async () => {
      const m = sm && achar('mat', sm.value);
      if (!m || m.unidade === un.value) return;
      const desejada = un.value;
      un.value = m.unidade;
      if (await confirmar('O material padrão usa ' + m.unidade + '. Usar ' + desejada + ' transforma este item em descrição livre, sem agrupamento no catálogo.', { titulo: 'Alterar a unidade?', ok: 'Usar descrição livre' })) {
        un.value = desejada; sm.value = ''; linha.dataset.nomeFornecedor = ''; linha.dataset.codigoFornecedor = '';
        document.getElementById('fOC')?.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    // A descrição do pedido pode ganhar detalhes sem perder a classificação.
    // A escolha explícita de "Descrição livre" continua disponível no seletor.
    sm?.addEventListener('change', () => { if (!sm.value) { linha.dataset.nomeFornecedor = ''; linha.dataset.codigoFornecedor = ''; } });
    linha.querySelectorAll('[data-i]').forEach((c) => {
      const nomes = { materialId: 'Material padrão', descricao: 'Descrição da compra', unid: 'Unidade', qtd: 'Quantidade', preco: 'Preço unitário', marca: 'Marca ou observação' };
      c.setAttribute('aria-label', nomes[c.dataset.i]);
    });
    ligarRotulosRede(linha);
    if (typeof associarRotulosUI === 'function') associarRotulosUI(linha);
    const montar=linha.querySelector('[data-montar-produto]');
    if(montar && !montar.disabled)montar.onclick=()=>escolherModeloProduto(m=>{if(![...sm.options].some(o=>o.value===m.id))sm.add(new Option(m.nome+' · '+m.unidade,m.id));sm.value=m.id;sm.dispatchEvent(new Event('change', { bubbles: true }));});
    const b = linha.querySelector('[data-tirar]');
    if (b) b.addEventListener('click', () => { linha.remove(); if (caixa.dataset.recalcula) recalcularOC(); });
    if (comPreco) linha.querySelectorAll('input').forEach((i) => i.addEventListener('input', () => {
      if (caixa.dataset.recalcula) recalcularOC();
    }));
  };
  Array.from(caixa.children).forEach(ligar);
  return ligar;
}

/* ── Totais da ordem de compra ─────────────────────────────────────────────── */
function totaisOC(oc) {
  const total = (oc.itens || []).reduce((s, i) => s + (Number(i.qtd) || 0) * (Number(i.preco) || 0), 0);
  // IPI e ICMS/ST em porcentagem saíram da tela em 05/08/2026 — quem compra
  // aqui não digita alíquota, e campo que ninguém preenche vira zero mudo no
  // total. Continuam sendo LIDOS para não mudar o valor das ordens antigas.
  const ipi = total * (Number(oc.ipiPerc) || 0) / 100;
  const icms = total * (Number(oc.icmsPerc) || 0) / 100;
  // DIFAL é o caso real da casa: compra de fora do estado em que a diferença
  // de alíquota é cobrada à parte. Quem compra sabe SE tem, e o valor vem na
  // nota — então é uma marcação e um valor, não uma conta de alíquota.
  const difal = oc.temDifal ? Math.abs(Number(oc.difalValor) || 0) : 0;
  const liquido = total + ipi + icms + difal +
    (Number(oc.frete) || 0) + (Number(oc.seguro) || 0) - Math.abs(Number(oc.desconto) || 0);
  return { total, ipi, icms, difal, totalLiquido: liquido };
}

/* ══════════════════════════════════════════════════════════════════════════
   SOLICITAÇÕES
   ══════════════════════════════════════════════════════════════════════════ */
function solicitacaoOperacional(s) {
  return s.origem !== 'planilha de compras';
}
function solicitacaoPendente(s){return solicitacaoOperacional(s) && !['atendida','recusada','cancelada'].includes(s.situacao);}
function acaoSolicitacao(s){return {nova:'Conferir e aprovar',aprovada:'Iniciar cotação ou compra',em_cotacao:'Acompanhar propostas',em_compra:'Acompanhar recebimento',atendida:'Consultar histórico',recusada:'Consultar motivo'}[s.situacao]||'Conferir solicitação';}
function prioridadeSolicitacao(s){if(!solicitacaoPendente(s))return 9;if(s.urgencia==='critica')return 0;if(diasAte(s.necessidadeEm)!=null&&diasAte(s.necessidadeEm)<0)return 1;if(s.urgencia==='urgente')return 2;return 3;}
TELAS.solicitacoes = function (el, args) {
  if(args[0])return telaSolicitacao(el,args[0]);
  const todas=lista('sc').filter(solicitacaoOperacional),filtro=S.filtroSC||{situacao:'',obra:'',busca:'',recorte:'pendentes'};S.filtroSC=filtro;if(!filtro.recorte)filtro.recorte='pendentes';
  const periodo=todas.filter(s=>noPeriodo(s)),pendentes=todas.filter(solicitacaoPendente),base=filtro.recorte==='pendentes'?pendentes:filtro.recorte==='todas'?todas:periodo;
  cabecalho('Solicitações de compra',pendentes.length+' pendentes · '+periodo.length+' em '+rotuloPeriodo(),seletorPeriodo()+'<button class="btn" data-acao="linkObra">🔗 Link da empresa</button><button class="btn primario" id="scNova">+ Nova solicitação</button>');
  el.innerHTML='<nav class="cot-etapas" aria-label="Período das solicitações">'+[['pendentes','Pendentes · todos os meses',pendentes.length],['periodo',rotuloPeriodo(),periodo.length],['todas','Histórico completo',todas.length]].map(([v,t,n])=>'<button class="cot-chip" data-recorte-sc="'+v+'" aria-pressed="'+(filtro.recorte===v)+'"><span>'+esc(t)+'</span><b>'+n+'</b></button>').join('')+'</nav><div class="filtros sc-filtros">'+campo('Material, pessoa, solicitação ou O.S.','<input type="search" id="fBusca" placeholder="Ex.: ACM, nome ou SC-0020" value="'+esc(filtro.busca)+'">')+campo('Situação','<select id="fSit"><option value="">Todas as situações</option>'+['nova','aprovada','em_cotacao','em_compra','atendida','recusada'].map(v=>'<option value="'+v+'"'+(filtro.situacao===v?' selected':'')+'>'+esc(SITUACOES[v].txt)+'</option>').join('')+'</select>')+campo('Destino','<select id="fObra"><option value="">Todos os destinos</option>'+obras().map(o=>'<option value="'+esc(o.id)+'"'+(filtro.obra===o.id?' selected':'')+'>'+esc(o.nome)+'</option>').join('')+'</select>')+'</div><p class="legenda" id="scConta" role="status"></p><section class="cartao" id="scLista"></section>';
  ligarRotulosRede(el);
  function desenhar(){const filtradas=base.filter(s=>(!filtro.situacao||s.situacao===filtro.situacao)&&(!filtro.obra||s.obraId===filtro.obra)&&chaveNome([s.codigo,s.os?.numero,s.os?.cliente,s.solicitante?.nome,s.setor,s.obra,...(s.itens||[]).map(i=>i.descricao)].join(' ')).includes(chaveNome(filtro.busca))).sort((a,b)=>prioridadeSolicitacao(a)-prioridadeSolicitacao(b)||String(a.necessidadeEm||'9999').localeCompare(String(b.necessidadeEm||'9999'))||String(a.codigo).localeCompare(String(b.codigo)));
    el.querySelector('#scConta').textContent=filtradas.length+' solicitação(ões) · '+(filtro.recorte==='pendentes'?'ordenadas por prioridade, incluindo meses anteriores':filtro.recorte==='periodo'?rotuloPeriodo():'todos os períodos');
    el.querySelector('#scLista').innerHTML=filtradas.length?filtradas.map(s=>{const ativa=solicitacaoPendente(s),d=diasAte(s.necessidadeEm),atraso=ativa&&d!=null&&d<0;return '<article class="sc-linha"><div><a class="cot-codigo" href="#/solicitacoes/'+esc(s.id)+'">'+esc(s.codigo||'Aguardando número')+' →</a>'+etiqueta(s.situacao)+(ativa?etiquetaUrgencia(s.urgencia):'')+(s._pendente?'<small>Enviando…</small>':'')+'</div><div><b>'+esc((s.itens||[]).map(i=>fmt.numero(i.qtd)+' '+(i.unid||'')+' '+i.descricao).join('; '))+'</b><small>'+esc(s.solicitante?.nome||'Solicitante não informado')+' · '+esc(s.obra||nomeObra(s.obraId))+' · '+esc(s.setor||'')+'</small><small>Pedido em '+fmt.data(dataDoRegistro(s))+'</small></div><div><span class="'+(atraso?'transp-atraso':'legenda')+'">'+(ativa?(d==null?'Prazo não informado':atraso?(-d)+' dia(s) após o prazo':d===0?'Precisa hoje':'Precisa até '+fmt.data(s.necessidadeEm)):'Finalizada')+'</span><a class="btn pequeno" href="#/solicitacoes/'+esc(s.id)+'">'+acaoSolicitacao(s)+'</a></div></article>';}).join(''):vazio('📋','Nenhuma solicitação neste filtro',filtro.recorte==='pendentes'?'As atendidas ficam no mês correspondente ou no Histórico completo.':'Ajuste a busca, a situação ou o período.');}
  desenhar();el.querySelector('#fBusca').oninput=e=>{filtro.busca=e.target.value;desenhar();};el.querySelector('#fSit').onchange=e=>{filtro.situacao=e.target.value;desenhar();};el.querySelector('#fObra').onchange=e=>{filtro.obra=e.target.value;desenhar();};
  el.querySelectorAll('[data-recorte-sc]').forEach(b=>b.onclick=()=>{filtro.recorte=b.dataset.recorteSc;filtro.situacao='';render();});document.getElementById('scNova').onclick=novaSolicitacaoInterna;document.querySelectorAll('[data-acao="linkObra"]').forEach(b=>b.onclick=mostrarLinkObra);ligarSeletorPeriodo();for(const id of ['perMes','perAno'])document.getElementById(id)?.addEventListener('change',()=>{filtro.recorte='periodo';filtro.situacao='';render();});
};

function opcoesProdutosSC() {
  return redeAtivos('mat').map(m => '<option value="' + esc(m.id) + '">' + esc(m.nome + ' · ' + m.unidade) + '</option>').join('');
}

function adicionarLinhaProdutoSC(caixa, itemOS, original) {
  const linha = document.createElement('div');
  linha.className = 'item-linha';
  linha.dataset.item = '';
  const referencia = itemOS && [itemOS.descricao, itemOS.medidas].filter(Boolean).join(' · ');
  linha.innerHTML = '<div class="campo descricao"><label>Produto cadastrado</label>' +
    '<select data-i="materialId" aria-label="Produto cadastrado"><option value="">Selecione um produto</option>' + opcoesProdutosSC() + '</select>' +
    (referencia ? '<small>Item da O.S.: ' + esc(referencia) + '</small>' : '') +
    (podeVer('materiais') ? '<button type="button" class="btn pequeno produto-montar-item" data-montar-produto>Montar produto por cor e medida</button>' : '') + '</div>' +
    '<div class="campo"><label>Unidade</label><input readonly data-i="unid" aria-label="Unidade" placeholder="—"></div>' +
    '<div class="campo"><label>Quantidade</label><input data-i="qtd" aria-label="Quantidade" inputmode="decimal" value="' + esc(itemOS?.qtde > 0 ? paraCampo(itemOS.qtde) : '') + '"></div>' +
    '<button type="button" class="lixeira" data-tirar title="Remover item" aria-label="Remover item">−</button>';
  caixa.appendChild(linha);
  const seletor = linha.querySelector('[data-i=materialId]');
  const unidade = linha.querySelector('[data-i=unid]');
  if (original) {
    linha.dataset.id = original.id;
    if (![...seletor.options].some(o => o.value === original.materialId)) {
      seletor.add(new Option(original.descricao + ' · registro do pedido',original.materialId));
    }
    seletor.value = original.materialId;
    unidade.value = original.unid;
    linha.querySelector('[data-i=qtd]').value = paraCampo(original.qtd);
  }
  seletor.addEventListener('change', () => { unidade.value = achar('mat', seletor.value)?.unidade || ''; });
  const montar = linha.querySelector('[data-montar-produto]');
  if (montar) montar.onclick = () => escolherModeloProduto(material => {
    seletor.innerHTML = '<option value="">Selecione um produto</option>' + opcoesProdutosSC();
    seletor.value = material.id;
    seletor.dispatchEvent(new Event('change', {bubbles:true}));
  });
  linha.querySelector('[data-tirar]').onclick = () => {
    linha.remove();
    caixa.parentElement.querySelector('#maisItemSC, #scMaisItem')?.focus();
  };
  ligarRotulosRede(linha);
  return linha;
}

function lerProdutosSC(caixa, originais = []) {
  const linhas = [...caixa.querySelectorAll('[data-item]')];
  if (!linhas.length) throw new Error('Adicione pelo menos um produto à solicitação.');
  return linhas.map((linha, indice) => {
    const produto = linha.querySelector('[data-i=materialId]');
    const original = originais.find(i => i.id === linha.dataset.id);
    const manter = original && produto.value === original.materialId;
    const material = manter ? {id:original.materialId, unidade:original.unid} : achar('mat', produto.value);
    if (!material || material.apagadoEm || material.ativo === false || !material.unidade) {
      produto.focus();
      throw new Error('Escolha um produto ativo do cadastro no item ' + (indice + 1) + '.');
    }
    const unidade = linha.querySelector('[data-i=unid]');
    if (unidade.value !== material.unidade) {
      unidade.value = material.unidade;
      produto.focus();
      throw new Error('A unidade do item ' + (indice + 1) + ' mudou. Confira a quantidade antes de salvar.');
    }
    const campoQtd = linha.querySelector('[data-i=qtd]');
    const texto = campoQtd.value.trim();
    const qtd = numeroBR(texto);
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$|^\d+\.\d+$/.test(texto) || !Number.isFinite(qtd) || qtd <= 0) {
      campoQtd.focus();
      throw new Error('Informe uma quantidade maior que zero no item ' + (indice + 1) + '.');
    }
    return { ...original, id: original?.id || crypto.randomUUID(), n: indice + 1, materialId: material.id,
      descricao: manter ? original.descricao : descricaoMaterialPadrao(material), unid: material.unidade, qtd };
  });
}

function novaSolicitacaoInterna() {
  const destinos = obras().filter(o => o.ativa !== false);
  let osConferida = null;
  const fundo = abrirModal({
    titulo: 'Nova solicitação',
    largo: true,
    corpo: '<div id="fSC">' +
      '<div class="linha" style="align-items:flex-end">' +
        campo('Nº da O.S. (opcional)', entrada('osNumero', '', { placeholder: 'Número da O.S.' })) +
        '<div class="campo"><button class="btn" id="scBuscarOS" type="button">Buscar O.S.</button></div>' +
      '</div><div id="scOsInfo" role="status"></div>' +
      '<div class="linha">' +
        campo('Destino', seletor('obraId', destinos[0]?.id, destinos.map(o => ({v:o.id, t:o.nome})))) +
        campo('Setor', seletor('setor', '', cfgLista('setores'))) +
        campo('Precisa até', entrada('necessidadeEm', hojeISO(), {tipo:'date'})) +
      '</div><div class="linha">' + campoSolicitanteRH() +
        campo('Urgência', seletor('urgencia', 'normal', [{v:'normal', t:'Normal'}, {v:'urgente', t:'Urgente'}, {v:'critica', t:'Parou a produção'}])) +
      '</div><h3>Itens solicitados</h3><div id="itensSC"></div>' +
      '<button class="btn pequeno" type="button" id="maisItemSC">+ Adicionar item</button>' +
      campo('Observação', areaTexto('justificativa', '')) + '</div>',
    acoes: [
      {texto:'Voltar', aoClicar:() => fecharModal()},
      {texto:'Criar solicitação', classe:'primario', aoClicar:fundo => {
        const form = fundo.querySelector('#fSC');
        const solicitante = solicitanteRHSelecionado(form);
        if (!solicitante) { toast('Consulte o ID do RH e confirme o solicitante.', 'ruim'); return; }
        const d = lerCampos(form);
        if (!obras().some(o => o.ativa !== false && o.id === d.obraId)) { toast('Escolha um destino ativo para esta solicitação.', 'ruim'); return; }
        const numero = String(d.osNumero || '').trim();
        if (numero && (!osConferida || numero !== String(osConferida.numero))) {
          form.querySelector('[data-campo=osNumero]').focus();
          toast('Confira a O.S. em Buscar O.S. ou limpe o número para solicitar sem vínculo.', 'ruim'); return;
        }
        delete d.osNumero;
        try {
          const itens = lerProdutosSC(form.querySelector('#itensSC'));
          const reg = {...d, versaoSolicitacao:2, solicitante, itens, obra:nomeObra(d.obraId), situacao:'nova', origem:'painel'};
          if (numero) {
            reg.os = osConferida;
            reg.obra = reg.obra || ('O.S. ' + numero + ' — ' + (osConferida.cliente || ''));
          }
          reg.historico = historiar(reg, 'Solicitação criada no painel');
          salvar('sc', reg);
        } catch (e) { toast(e.message, 'ruim'); return; }
        fecharEste(fundo); render(); toast('Solicitação guardada no aparelho para sincronização.', 'bom');
      }}
    ]
  });
  const form = fundo.querySelector('#fSC');
  const caixa = form.querySelector('#itensSC');
  ligarSolicitanteRH(form);
  adicionarLinhaProdutoSC(caixa);
  form.querySelector('#maisItemSC').onclick = () => adicionarLinhaProdutoSC(caixa).querySelector('select').focus();
  ligarBuscaOS(form, caixa, os => { osConferida = os; });
}

function ligarBuscaOS(form, caixaItens, atualizarVinculo) {
  const btn = form.querySelector('[data-buscar-os], #scBuscarOS');
  const numeroInput = form.querySelector('[data-campo=osNumero]');
  const info = form.querySelector('[data-resultado-os], #scOsInfo');
  let revisao = 0;
  numeroInput.addEventListener('input', () => {
    revisao++; atualizarVinculo(null); info.replaceChildren(); btn.disabled = false;
  });
  btn.addEventListener('click', async () => {
    const numero = numeroInput.value.trim();
    const versao = ++revisao;
    atualizarVinculo(null);
    if (!/^\d+$/.test(numero)) { info.textContent = 'Digite apenas o número da O.S.'; return; }
    info.textContent = 'Buscando O.S. ' + numero + '…'; btn.disabled = true;
    try {
      const r = await api('buscarOS', {numero});
      if (versao !== revisao || !form.isConnected) return;
      if (!r.ok) throw new Error(r.error || 'Falha ao buscar a O.S.');
      if (!r.os || String(r.os.numero) !== numero) { info.textContent = 'O.S. não encontrada no PCP.'; return; }
      atualizarVinculo(r.os);
      const itens = r.os.itens || [];
      info.innerHTML = '<div class="aviso bom" style="text-align:left"><strong>O.S. ' + esc(r.os.numero) + ' — ' + esc(r.os.cliente || 'sem cliente') + '</strong><br>' +
        '<small>Fonte: PCP · ' + (r.os.atualizadoPCPEm ? 'registro atualizado em ' + esc(fmt.dataHora(r.os.atualizadoPCPEm)) : 'data de atualização não informada') + '. Horário da importação do ERP não informado.</small><br>' +
        (r.os.servico ? esc(r.os.servico) + '<br>' : '') + (r.os.endereco ? '<small>' + esc(r.os.endereco) + '</small><br>' : '') +
        (itens.length && caixaItens ? '<small>' + itens.length + ' item(ns) na O.S.</small> <button class="btn pequeno" id="scUsarItens" type="button">Usar itens da O.S.</button>' : '') + '</div>';
      const usar = info.querySelector('#scUsarItens');
      if (usar) usar.onclick = () => {
        const unica = caixaItens.children.length === 1 && caixaItens.firstElementChild;
        if (unica && !unica.querySelector('[data-i=materialId]').value && !unica.querySelector('[data-i=qtd]').value) unica.remove();
        for (const item of itens) adicionarLinhaProdutoSC(caixaItens, item);
        usar.disabled = true; usar.textContent = 'Escolha o produto cadastrado para cada item';
      };
    } catch (e) {
      if (versao === revisao && form.isConnected) info.textContent = e.message || 'Falha ao buscar a O.S.';
    } finally { if (versao === revisao) btn.disabled = false; }
  });
}

// Itens da solicitação em modo LEITURA.
function htmlItensSC(s) {
  return '<table><thead><tr><th>#</th><th>Material</th><th class="num">Qtd</th></tr></thead><tbody>' +
    (s.itens || []).map((i, n) => '<tr><td>' + (n + 1) + '</td><td>' + esc(i.descricao) +
      (i.obs ? '<div style="font-size:.8rem;color:var(--texto-fraco)">' + esc(i.obs) + '</div>' : '') +
      (i.ajustadoDe ? '<div style="font-size:.8rem;color:var(--texto-fraco)">pedido original: ' +
        esc(i.ajustadoDe) + '</div>' : '') + '</td>' +
      '<td class="num">' + fmt.numero(i.qtd) + ' ' + esc(i.unid || '') + '</td></tr>').join('') +
    '</tbody></table>';
}

// Modo EDIÇÃO: as mesmas linhas do formulário de pedido, reaproveitadas.
function editarItensSC(s) {
  const caixa = document.getElementById('itensSC');
  if (!caixa) return;
  const catalogo = s.versaoSolicitacao === 2;
  caixa.innerHTML =
    '<div id="linhasSC">' + (catalogo ? '' : (s.itens || []).map((i) => linhaItem(i)).join('')) + '</div>' +
    '<div class="barra-acoes" style="margin-top:8px">' +
      '<button class="btn pequeno" id="scMaisItem" type="button">+ Item</button>' +
      '<button class="btn primario pequeno" id="scSalvarItens" type="button">Salvar ajuste</button>' +
      '<button class="btn fantasma pequeno" id="scCancelarItens" type="button">Cancelar</button>' +
    '</div>' +
    '<p class="legenda">O pedido original de quem solicitou fica registrado no histórico.</p>';

  const linhas = document.getElementById('linhasSC');
  // ligarItens já liga as linhas que existem e devolve o ligador das novas.
  const ligar = catalogo ? null : ligarItens(linhas, false);
  if (catalogo) for (const i of s.itens || []) adicionarLinhaProdutoSC(linhas,null,i);
  document.getElementById('scMaisItem').addEventListener('click', () => {
    if (catalogo) { adicionarLinhaProdutoSC(linhas).querySelector('select').focus(); return; }
    linhas.insertAdjacentHTML('beforeend', linhaItem());
    ligar(linhas.lastElementChild);
    linhas.lastElementChild.querySelector('input').focus();
  });
  document.getElementById('scCancelarItens').addEventListener('click', () => { caixa.innerHTML = htmlItensSC(s); });
  document.getElementById('scSalvarItens').addEventListener('click', () => {
    let novos;
    try { novos = catalogo ? lerProdutosSC(linhas, s.itens) : lerItens(linhas, false); }
    catch (e) { toast(e.message, 'ruim'); return; }
    if (!novos.length) { toast('Deixe pelo menos um item', 'ruim'); return; }
    const antes = (s.itens || []).map((i) => fmt.numero(i.qtd) + ' ' + (i.unid || '') + ' ' + i.descricao);
    const depois = novos.map((i) => fmt.numero(i.qtd) + ' ' + (i.unid || '') + ' ' + i.descricao);
    const mesmosIds = (s.itens || []).every((item, i) => item.id === novos[i]?.id && (item.materialId || '') === (novos[i]?.materialId || ''));
    if (mesmosIds && antes.join('|') === depois.join('|')) { caixa.innerHTML = htmlItensSC(s); return; }

    // Guarda no item o texto original de quem pediu -- só na primeira vez, para
    // um segundo ajuste não apagar o pedido de verdade.
    const porId = new Map((s.itens || []).map((i) => [i.id, i]));
    for (const i of novos) {
      const orig = porId.get(i.id);
      if (orig && !i.ajustadoDe && orig.descricao !== i.descricao) {
        i.ajustadoDe = fmt.numero(orig.qtd) + ' ' + (orig.unid || '') + ' ' + orig.descricao;
      } else if (orig && orig.ajustadoDe) i.ajustadoDe = orig.ajustadoDe;
    }

    const novo = Object.assign({}, s, { itens: novos });
    novo.historico = historiar(s, 'Itens ajustados por quem compra. Antes: ' + antes.join('; '));
    salvar('sc', novo);
    toast('Itens ajustados', 'bom');
    render();
  });
}

function telaSolicitacao(el, id) {
  const s = achar('sc', id);
  if (!s) { el.innerHTML = vazio('🤔', 'Solicitação não encontrada'); cabecalho('Solicitação', ''); return; }

  if (!solicitacaoOperacional(s)) {
    S.acompanhamentoAberto ||= new Set();
    S.acompanhamentoAberto.add(String(s.id));
    S.filtroAcompanhamento = { busca: s.codigo || '', setor: '', status: '', recentes: false, mes: '', area: s.arquivadoAcompanhamento ? 'arquivados' : 'ativos' };
    irPara('acompanhamento');
    return;
  }
  const podeAprovar = s.situacao === 'nova';
  const saldoCompra = itensPendentesSC(s);
  const compraParcial = saldoCompra.length > 0 && saldoScPorItem(s).some(x => x.comprado > 0);
  const decide = typeof podeVer !== 'function' || podeVer('cotacoes');
  const veCompras = typeof podeVer !== 'function' || podeVer('compras');
  cabecalho(s.codigo || 'Solicitação', (s.obra || '') + ' · ' + (s.setor || ''),
    '<a class="btn" href="#/solicitacoes">← Voltar</a>');

  el.innerHTML =
    '<div class="grade g2">' +
      '<div>' +
        '<div class="cartao">' +
          '<div class="barra-acoes" style="justify-content:space-between;margin-bottom:8px">' +
            '<h3 style="margin:0">Itens pedidos</h3>' + etiqueta(s.situacao) + ' ' + etiquetaUrgencia(s.urgencia) +
          '</div>' +
          // Quem compra PRECISA poder ajustar o que veio do pedido: o pessoal
          // da produção pede "3 chapas", e na hora de comprar é 3 chapas de
          // 1,22x2,44 ou a caixa fechada com 5. Antes o texto do solicitante
          // era intocável e a correção ia parar num WhatsApp -- fora do
          // sistema, onde ninguém mais lê.
          //
          // Toda alteração fica no histórico da solicitação, com quem mudou e
          // o que era antes: ajustar não é apagar o que a pessoa pediu.
          '<div id="itensSC">' + htmlItensSC(s) + '</div>' +
          (['em_compra', 'em_cotacao'].includes(s.situacao) ? '<div class="aviso info">' + (saldoCompra.length ? 'Ainda falta comprar: ' + esc(saldoCompra.map(i => fmt.numero(i.qtd) + ' ' + i.unid + ' ' + i.descricao).join('; ')) : 'Todos os itens já estão comprometidos em ordens de compra. Acompanhe o recebimento abaixo.') + '</div>' : '') +
          (s.justificativa ? '<p style="margin-top:12px"><b>Observação:</b> ' + esc(s.justificativa) + '</p>' : '') +
          (s.motivoRecusa ? '<div class="aviso ruim" style="margin-top:12px"><b>Recusada:</b> ' + esc(s.motivoRecusa) + '</div>' : '') +
          '<div class="barra-acoes" style="margin-top:14px">' +
            // Quem é da empresa pede material, mas não decide a compra — nem na
            // tela nem no servidor.
            (decide && !['atendida', 'recusada'].includes(s.situacao)
              ? '<button class="btn" id="editarItens">✏️ Ajustar itens</button>' : '') +
            (decide && podeAprovar ? '<button class="btn verde" id="aprovar">✓ Aprovar</button>' +
              '<button class="btn perigo" id="recusar">✕ Recusar</button>' : '') +
            (decide && ['nova', 'aprovada', 'em_cotacao', 'em_compra'].includes(s.situacao)
              ? '<button class="btn primario" id="pedirCot"' + (!saldoCompra.length ? ' disabled' : '') + '>💵 ' + (compraParcial ? 'Cotar saldo' : 'Pedir cotação (3 preços)') + '</button>' +
                '<button class="btn" id="gerarOC"' + (!saldoCompra.length ? ' disabled' : '') + '>🧾 ' + (compraParcial ? 'Comprar saldo' : 'Comprar direto') + '</button>' : '') +
            ((s.solicitante || {}).telefone ? '<button class="btn zap" id="zapSolic">Falar com quem pediu</button>' : '') +
            (decide ? '<button class="btn fantasma" id="apagarSC">Apagar</button>' : '') +
          '</div>' +
          (decide ? '' : '<p class="legenda" style="margin-top:10px">Quem aprova e compra é o escritório. ' +
            'Você acompanha por aqui.</p>') +
        '</div>' +
        // Quem recebe a solicitação não precisa lembrar de cabeça quem vende
        // telha: o sistema procura no cadastro e no histórico de compras.
        (function () {
          // Só para quem decide. O solicitante via o cartão e o botão "Pedir
          // preço", que o servidor recusa de qualquer jeito — ele apertava e
          // levava um "sem permissão" por uma porta que nem devia enxergar.
          if (!decide) return '';
          if (!['nova', 'aprovada', 'em_cotacao'].includes(s.situacao)) return '';
          const sug = sugerirFornecedores(s.itens);
          if (!sug.length) {
            return '<div class="cartao"><h3>🔎 Quem pode fornecer isso</h3>' +
              '<p class="legenda">Nenhum fornecedor do cadastro casa com esses materiais ainda. ' +
              'A cada compra o sistema aprende quem vende o quê e passa a sugerir sozinho — ' +
              'você também pode preencher "o que fornece" na ficha de cada um.</p></div>';
          }
          return '<div class="cartao"><h3>🔎 Quem pode fornecer isso</h3>' +
            '<p class="legenda">Achei no cadastro e no histórico de compras. ' +
            'Marque quem você quer que dê preço — os três primeiros já vêm marcados.</p>' +
            sug.map((x, n) => {
              const f = x.forn;
              return '<label class="arquivo-solto" style="cursor:pointer;align-items:flex-start">' +
                '<input type="checkbox" data-sug="' + esc(f.id) + '"' + (n < 3 ? ' checked' : '') +
                  ' style="width:18px;height:18px;margin-top:3px;flex:none">' +
                '<div style="flex:1;min-width:0">' +
                  '<div class="nome">' + esc(f.nome) + '</div>' +
                  '<div class="meta">' + x.motivos.join(' · ') + '</div>' +
                '</div>' +
                '<div class="acoes">' +
                  selo(x.nota, { provisorio: x.provisorio }) +
                  (x.vendas ? '<span class="etiqueta et-valido">' + x.vendas + ' compra(s)</span>' : '') +
                  (f.telefone ? '' : '<span class="etiqueta et-vencendo">sem WhatsApp</span>') +
                '</div></label>';
            }).join('') +
            '<div class="barra-acoes" style="margin-top:12px">' +
              '<button class="btn primario" id="cotarSug">💵 Pedir preço aos marcados</button>' +
            '</div></div>';
        })() +
        (s.cotIds && s.cotIds.length ? '<div class="cartao"><h3>Cotações</h3>' +
          s.cotIds.map((cid) => { const c = achar('cot', cid); return c ?
            '<div class="arquivo-solto"><span class="ic">💵</span><div><div class="nome">' + esc(c.codigo || '—') + '</div>' +
            '<div class="meta">' + (c.fornecedores || []).filter((f) => f.respondidoEm).length + ' de ' +
            (c.fornecedores || []).length + ' responderam</div></div>' +
            '<div class="acoes">' + etiqueta(c.situacao) +
            '<button class="btn pequeno" data-vercot="' + esc(c.id) + '">Abrir</button></div></div>' : ''; }).join('') +
          '</div>' : '') +
        (s.ocIds && s.ocIds.length ? '<div class="cartao"><h3>Compras geradas</h3>' +
          s.ocIds.map((oid) => { const o = achar('oc', oid); return o ?
            '<div class="arquivo-solto"><span class="ic">🧾</span><div><div class="nome">' + esc(o.codigo) + '</div>' +
            '<div class="meta">' + esc((o.fornecedor || {}).nome || 'sem fornecedor') + (veCompras && Number.isFinite(o.totalLiquido) ? ' · ' + fmt.brl(o.totalLiquido) : '') + '</div></div>' +
            '<div class="acoes">' + etiqueta(o.situacao) + (veCompras ? '<button class="btn pequeno" data-veroc="' + esc(o.id) + '">Abrir</button>' : '') + '</div></div>' : ''; }).join('') +
          '</div>' : '') +
      '</div>' +
      '<div>' +
        '<div class="cartao">' +
          '<h3>Quem pediu</h3>' +
          '<p><b>' + esc((s.solicitante || {}).nome || '—') + '</b><br>' +
            esc((s.solicitante || {}).funcao || '') + '<br>' +
            esc(fmt.telefone((s.solicitante || {}).telefone)) + '</p>' +
          '<p class="legenda">Pedido em ' + fmt.dataHora(s.criadoEm) +
            (s.necessidadeEm ? ' · precisa até ' + fmt.data(s.necessidadeEm) : '') +
            ' · ' + esc(s.origem || '') + '</p>' +
        '</div>' +
        '<section class="cartao"><h3>Ordem de serviço</h3><div data-vinculo-os></div></section>' +
        '<div class="cartao"><h3>Andamento</h3>' + linhaTempo(s.historico) + '</div>' +
      '</div>' +
    '</div>';

  montarVinculoOS(el.querySelector('[data-vinculo-os]'), 'sc', s);

  const marcar = (situacao, texto, extra = {}) => {
    const novo = Object.assign({}, s, extra, { situacao });
    novo.historico = historiar(s, texto);
    salvar('sc', novo);
    render();
  };

  if (decide && podeAprovar) {
    document.getElementById('aprovar').addEventListener('click', () => marcar('aprovada', 'Aprovada por ' + (S.quem || '—')));
    document.getElementById('recusar').addEventListener('click', async () => {
      const m = await perguntar('Por que está sendo recusada?', { titulo: 'Recusar solicitação', multi: true, obrigatorio: true, ok: 'Recusar' });
      if (m) marcar('recusada', 'Recusada: ' + m, { motivoRecusa: m });
    });
  }
  const bei = document.getElementById('editarItens');
  if (bei) bei.addEventListener('click', () => editarItensSC(s));
  const bpc = document.getElementById('pedirCot');
  if (bpc) bpc.addEventListener('click', () => abrirNovaCotacao(s));
  const bcs = document.getElementById('cotarSug');
  if (bcs) bcs.addEventListener('click', () => {
    const ids = Array.from(el.querySelectorAll('[data-sug]:checked')).map((x) => x.dataset.sug);
    if (!ids.length) { toast('Marque pelo menos um fornecedor', 'ruim'); return; }
    abrirNovaCotacao(s, ids.map((id) => achar('forn', id)).filter(Boolean));
  });
  const bg = document.getElementById('gerarOC');
  // "Comprar direto" existe de propósito: exigir 3 preços para uma caixa de
  // parafuso urgente só atrasa a obra. Cotação é o caminho padrão, não o único.
  if (bg) bg.addEventListener('click', () => irPara('compras/nova/' + s.id));
  const bz = document.getElementById('zapSolic');
  if (bz) bz.addEventListener('click', () => {
    window.open(linkWhats((s.solicitante || {}).telefone,
      'Olá ' + ((s.solicitante || {}).nome || '') + ', sobre sua solicitação ' + (s.codigo || '') + ':'), '_blank');
  });
  const bap = document.getElementById('apagarSC');
  if (bap) bap.addEventListener('click', async () => {
    if (await confirmar('Apagar esta solicitação? Ela vai para a lixeira.', { perigo: true, ok: 'Apagar' })) {
      try { await api('apagar', { colecao: 'sc', id: s.id }); } catch (e) { toast('Não consegui apagar: ' + e.message, 'ruim'); return; }
      await puxar(); irPara('solicitacoes');
    }
  });
  el.querySelectorAll('[data-veroc]').forEach((b) => b.addEventListener('click', () => irPara('compras/' + b.dataset.veroc)));
  el.querySelectorAll('[data-vercot]').forEach((b) => b.addEventListener('click', () => irPara('cotacoes/' + b.dataset.vercot)));
}

// Reconciliação por identidade de item, sem adivinhar pelo texto do material.
function unidadesCompativeisSaldo(a, b) {
  const esquerda = String(a || '').trim().toLowerCase(), direita = String(b || '').trim().toLowerCase();
  return !esquerda || !direita || esquerda === direita;
}
function vinculaItemOC(sc, item, oc, linha) {
  if (sc.id == null || item.id == null) return false;
  if (linha.origemScId || linha.origemScItemId) return String(linha.origemScId) === String(sc.id) && String(linha.origemScItemId) === String(item.id);
  if (linha.id == null || String(linha.id) !== String(item.id)) return false;
  if (oc.scIds?.length) return oc.scIds.some(id => String(id) === String(sc.id));
  return (sc.ocIds || []).some(id => String(id) === String(oc.id));
}
function ordemDaSolicitacao(sc, oc) {
  const linhas = oc.itens || [];
  if (linhas.some(i => i.origemScId === sc.id)) return true;
  if (linhas.length && linhas.every(i => i.origemScId || i.origemScItemId)) return false;
  if (oc.scIds?.length) return oc.scIds.includes(sc.id);
  return (sc.ocIds || []).includes(oc.id) && linhas.some(linha => (sc.itens || []).some(item => vinculaItemOC(sc,item,oc,linha)));
}
function totalRecebidoSemOrdem(sc, itemId) {
  const eventos = Array.isArray(sc?.recebimentosSemOrdem) ? sc.recebimentosSemOrdem : [];
  for (let i = eventos.length - 1; i >= 0; i--) if (eventos[i]?.itemId === itemId) {
    const valor = Number(eventos[i].qtd);
    return Number.isFinite(valor) && valor > 0 ? valor : 0;
  }
  return 0;
}
function saldoScPorItem(sc, ordens = lista('oc').filter(o => !o.apagadoEm && o.situacao !== 'cancelada')) {
  return (sc.itens || []).map(item => {
    const pedido = Math.max(0, Number(item.qtd) || 0);
    let comprado = totalRecebidoSemOrdem(sc,item.id), recebido = comprado;
    for (const o of ordens) {
      for (const i of (o.itens || [])) {
        if (!vinculaItemOC(sc, item, o, i)) continue;
        if (!unidadesCompativeisSaldo(i.unid, item.unid)) continue;
        const entregue = Math.min(Math.max(0, Number(i.qtd) || 0), Math.max(0, jaRecebido(o, i.id)));
        recebido += entregue;
        // Uma entrega encerrada com falta não promete mais o saldo restante.
        comprado += o.situacao === 'entregue' ? entregue : Math.max(0, Number(i.qtd) || 0);
      }
    }
    return { item, pedido, comprado, recebido, faltaComprar: Math.max(0, pedido - comprado), faltaReceber: Math.max(0, pedido - recebido) };
  });
}
function itensPendentesSC(sc) {
  if (!solicitacaoOperacional(sc)) return [];
  return saldoScPorItem(sc).filter(s => s.faltaComprar > 0.001).map(s => ({ ...s.item, qtd: s.faltaComprar, origemScId: sc.id, origemScItemId: s.item.id }));
}

/* A situação da solicitação é CONSEQUÊNCIA do que existe ligado a ela — não um
   campo que alguém esqueceu de mexer. Sem isto, cancelar a cotação deixava a
   solicitação presa em "Em cotação" para sempre, e apagar a ordem de compra
   deixava em "Em compra" sem nenhuma compra. */
function recalcularSC(scId, motivo) {
  const sc = achar('sc', scId);
  if (!sc || !solicitacaoOperacional(sc) || sc.apagadoEm || ['recusada', 'cancelada'].includes(sc.situacao)) return;

  const ocs = lista('oc').filter(o => !o.apagadoEm && o.situacao !== 'cancelada' && ordemDaSolicitacao(sc,o));
  // 'aprovada' entra na lista dos que NÃO seguram: a cotação aprovada já virou
  // ordem, seu papel acabou. Sem isso, cancelar a compra devolvia a solicitação
  // para "Em cotação" — e lá ela sumia da fila de quem decide, esperando uma
  // resposta de fornecedor que já tinha chegado.
  const cots = (sc.cotIds || []).map((id) => achar('cot', id))
    .filter((c) => c && !c.apagadoEm && !['cancelada', 'recusada', 'aprovada'].includes(c.situacao));

  let nova;
  const saldos = saldoScPorItem(sc);
  if (saldos.length && saldos.every(s => s.faltaReceber <= 0.001)) nova = 'atendida';
  else if (ocs.length) nova = 'em_compra';
  else if (cots.length) nova = 'em_cotacao';
  else nova = sc.aprovadaEm || ['aprovada', 'em_cotacao', 'em_compra', 'atendida'].includes(sc.situacao) ? 'aprovada' : 'nova';

  if (nova === sc.situacao) return;
  const n = Object.assign({}, sc, { situacao: nova });
  n.historico = historiar(sc, (motivo ? motivo + '. ' : '') + 'Voltou para: ' + ((SITUACOES[nova] || {}).txt || nova));
  salvar('sc', n);
}

function linhaTempo(historico) {
  const h = (historico || []).slice().sort((a, b) => String(b.em).localeCompare(String(a.em)));
  if (!h.length) return '<p class="legenda">Sem registros ainda.</p>';
  return '<ul class="tempo">' + h.map((x) =>
    '<li><div class="quando">' + fmt.dataHora(x.em) + ' · ' + esc(x.por || '—') + '</div>' + esc(x.o_que) + '</li>').join('') + '</ul>';
}

/* ══════════════════════════════════════════════════════════════════════════
   ORDENS DE COMPRA
   ══════════════════════════════════════════════════════════════════════════ */
// Um pedido pode reunir várias solicitações. Só os IDs gravados no fluxo
// ligam os documentos; o texto da planilha serve de referência para consulta.
function idsSolicitacoesVinculoOS(tipo, registro) {
  const ids = new Set();
  const incluir = doc => {
    for (const id of [...(doc.scIds || []), ...(doc.itens || []).map(i => i.origemScId)]) {
      if (id) ids.add(String(id));
    }
  };
  incluir(registro);
  const cotIds = new Set();
  const pendentes = tipo === 'cot' ? [registro.id] : [registro.cotacaoId];
  if (tipo === 'oc' && registro.id) {
    for (const c of lista('cot')) if (c.ocId === registro.id) pendentes.push(c.id);
  }
  while (pendentes.length) {
    const id = pendentes.pop();
    if (!id || cotIds.has(id)) continue;
    cotIds.add(id);
    const c = tipo === 'cot' && registro.id === id ? registro : achar('cot', id);
    if (c && !c.apagadoEm) { incluir(c); pendentes.push(c.cotacaoOrigemId); }
  }
  for (const sc of lista('sc')) {
    if ((tipo === 'oc' && registro.id && sc.ocIds?.includes(registro.id)) ||
        sc.cotIds?.some(id => cotIds.has(id))) ids.add(String(sc.id));
  }
  return [...ids];
}

function referenciasOSDaCompra(o) {
  return referenciasOrdem(o, lista('cot'), lista('sc', true));
}

function osParaDocumentoDerivado(cot) {
  if (!cot) return null;
  const ids = idsSolicitacoesVinculoOS('cot', cot);
  if (!ids.length) return cot.os || null;
  const origens = ids.map(id => achar('sc', id));
  if (!origens.some(sc => sc?.vinculoOSAcompanhamento)) return cot.os || null;
  const primeira = origens[0]?.os;
  return primeira?.numero && origens.every(sc => sc && !sc.apagadoEm && String(sc.os?.numero) === String(primeira.numero)) ? primeira : null;
}

function termosOSDasSolicitacoes(tipo, registro) {
  return idsSolicitacoesVinculoOS(tipo, registro).flatMap(id => {
    const sc = achar('sc', id);
    return sc && !sc.apagadoEm ? [sc.os?.numero, sc.os?.cliente, sc.planilhaCompras?.osTexto] : [];
  });
}

function montarVinculosDocumentoOS(caixa, tipo, registro) {
  const origens = idsSolicitacoesVinculoOS(tipo, registro);
  if (!origens.length) {
    montarVinculoOS(caixa, tipo, registro);
    return;
  }
  if (registro.os?.numero) {
    const anterior = document.createElement('p');
    anterior.className = 'legenda';
    anterior.textContent = (tipo === 'cot' ? 'O.S. registrada na cotação · ' : 'O.S. registrada na ordem · ') + registro.os.numero;
    caixa.append(anterior);
  }
  for (const id of origens) {
    const sc = achar('sc', id);
    const rotulo = document.createElement('p');
    if (!sc || sc.apagadoEm) {
      rotulo.textContent = 'Solicitação de origem indisponível.';
      caixa.append(rotulo);
      continue;
    }
    rotulo.textContent = 'Solicitação de origem · ' + (sc.codigo || 'Aguardando número');
    const campo = document.createElement('div');
    caixa.append(rotulo, campo);
    montarVinculoOS(campo, 'sc', sc);
  }
}

function correspondeBuscaOC(o, busca) {
  const termo = chaveNome(busca);
  if (!termo) return true;
  const osSolicitacoes = termosOSDasSolicitacoes('oc', o);
  const campos = [o.codigo, o.fornecedor?.nome, o.fornecedor?.cnpj, o.obra || nomeObra(o.obraId), o.os?.numero,
    o.os?.cliente, ...osSolicitacoes, ...(o.itens || []).map(i => i.descricao)];
  return chaveNome(campos.filter(Boolean).join(' ')).includes(termo);
}

TELAS.compras = function (el, args) {
  if (args[0] === 'nova') return editorOC(el, null, args[1], args[2]);
  if (args[0] && args[1] === 'editar') return editorOC(el, args[0]);
  if (args[0]) return telaOC(el, args[0]);

  const todas = lista('oc');
  const filtro = S.filtroOC || { situacao: '', busca: '' };
  S.filtroOC = filtro;
  const filtradas = todas.filter((o) =>
    (!filtro.periodo || noPeriodo(o, filtro.periodo)) &&
    (!filtro.somenteCompradas || !['rascunho', 'cancelada'].includes(o.situacao)) &&
    (!filtro.situacao || o.situacao === filtro.situacao) &&
    correspondeBuscaOC(o, filtro.busca));
  const somaAberta = todas.filter((o) => ['emitida', 'enviada', 'confirmada', 'transito', 'parcial'].includes(o.situacao))
    .reduce((s, o) => s + (Number(o.totalLiquido) || 0), 0);

  cabecalho('Ordens de compra', fmt.brl(somaAberta) + ' · valor integral das ordens abertas, em todos os períodos',
    '<a class="btn primario" href="#/compras/nova">+ Nova ordem de compra</a>');

  el.innerHTML =
    (filtro.periodo ? '<div class="aviso info">Ordens de ' + esc(rotuloPeriodo(filtro.periodo)) + (filtro.somenteCompradas ? ' · compradas' : '') + ' <button class="btn" id="limparPeriodoOC">Ver todos os períodos</button></div>' : '') +
    '<div class="filtros">' +
      campo('Buscar ordem, fornecedor, material ou O.S.', '<input type="search" id="oBusca" placeholder="Ex.: OC-0046, Matão, ACM…" value="' + esc(filtro.busca) + '">') +
      campo('Situação da ordem', '<select id="oSit"><option value="">Todas as situações</option>' +
        ['rascunho', 'emitida', 'enviada', 'confirmada', 'transito', 'parcial', 'entregue', 'cancelada'].map((s) =>
          '<option value="' + s + '"' + (filtro.situacao === s ? ' selected' : '') + '>' + esc(SITUACOES[s].txt) + '</option>').join('') +
      '</select>') +
      '<button class="btn" id="limparFiltrosOC">Limpar filtros</button>' +
    '</div>' +
    '<p class="legenda" role="status">' + filtradas.length + ' de ' + todas.length + ' ordem(ns)' + (filtro.periodo ? ' · período selecionado' : ' · todos os períodos') + '</p>' +
    '<div class="cartao">' +
      (filtradas.length ?
        '<div class="tabela-rolagem"><table><thead><tr><th>Nº</th><th>Fornecedor</th><th>Destino</th>' +
        '<th class="num">Valor</th><th>Situação</th><th>Entrega</th></tr></thead><tbody>' +
        filtradas.map((o) => {
          const d = o.entregaPrevista ? diasAte(o.entregaPrevista) : null;
          const atraso = d != null && d < 0 && !['entregue', 'cancelada'].includes(o.situacao);
          return '<tr class="clicavel" data-id="' + esc(o.id) + '">' +
            '<td><a class="cot-codigo" href="#/compras/' + esc(o.id) + '">' + esc(o.codigo || 'Abrir ordem') + '</a>' + (o._pendente ? ' <span class="pendente">enviando…</span>' : '') + '</td>' +
            '<td>' + esc((o.fornecedor || {}).nome || '—') + '</td>' +
            '<td>' + esc(o.obra || nomeObra(o.obraId)) + '</td>' +
            '<td class="num">' + fmt.brl(o.totalLiquido) + '</td>' +
            '<td>' + etiqueta(o.situacao) + '</td>' +
            '<td>' + (o.entregaPrevista ? fmt.data(o.entregaPrevista) +
              (atraso ? ' <span class="etiqueta et-vencido">atrasada</span>' : '') : '—') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : vazio('🧾', todas.length ? 'Nenhuma ordem neste filtro' : 'Nenhuma ordem de compra', todas.length ? 'Ajuste a busca ou use Limpar filtros para ver todas.' : 'Crie a primeira a partir de uma solicitação aprovada.')) +
    '</div>';

  ligarRotulosRede(el);
  el.querySelectorAll('tr[data-id]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a')) irPara('compras/' + tr.dataset.id); }));
  el.querySelector('#limparFiltrosOC').onclick = () => { S.filtroOC = { situacao: '', busca: '' }; render(); };
  document.getElementById('oSit').addEventListener('change', (e) => { filtro.situacao = e.target.value; delete filtro.somenteCompradas; render(); });
  let t;
  document.getElementById('oBusca').addEventListener('input', (e) => {
    clearTimeout(t); const v = e.target.value;
    t = setTimeout(() => {
      filtro.busca = v; render();
      const c = document.getElementById('oBusca'); if (c) c.focus();
    }, 400);
  });
  const limparPeriodo = el.querySelector('#limparPeriodoOC');
  if (limparPeriodo) limparPeriodo.addEventListener('click', () => { delete S.filtroOC.periodo; delete S.filtroOC.somenteCompradas; render(); });
};

function fornecedorMubiAtivo(f){return !!f&&String(f.origemMubi||'').trim()!==''&&f.ativo!==false&&f.ativoNoErp!==false&&!f.apagadoEm;}
function fornecedoresMubiCadastrados(){return fornecedoresAtivos().filter(fornecedorMubiAtivo);}
function dadosFornecedorOC(f){return Object.fromEntries(['nome','cnpj','ie','endereco','contato','telefone','email','origemMubi'].map(k=>[k,f?.[k]||'']));}
function correspondenciaFornecedorMubi(f,atuais){
  const id=String(f.idMubi||''),doc=String(f.cnpj||'').replace(/\D/g,'');
  const matches=atuais.filter(x=>id&&String(x.origemMubi||'')===id||doc&&String(x.cnpj||'').replace(/\D/g,'')===doc);
  if(matches.length>1)throw new Error('Há mais de um cadastro com esse ID ou documento. Revise os vínculos em Fornecedores antes de selecionar.');
  const a=matches[0];if(a&&a.origemMubi&&String(a.origemMubi)!==id)throw new Error('O documento já está ligado a outro ID do Mubisys. Revise o cadastro antes de substituir.');
  if(a&&a.cnpj&&doc&&String(a.cnpj).replace(/\D/g,'')!==doc)throw new Error('O documento do cadastro difere do Mubisys. Revise a identidade antes de atualizar.');
  return a||null;
}
function buscarFornecedorMubiOC(aoSelecionar){
  const fundo=abrirModal({titulo:'Selecionar fornecedor do Mubisys',largo:true,corpo:'<p class="legenda">Consulta ao cadastro do ERP. Selecionar importa ou atualiza somente este fornecedor, preservando seus vínculos e catálogos.</p><div class="linha">'+campo('Buscar nos fornecedores carregados','<input type="search" id="ocBuscaMubi" placeholder="Nome ou CNPJ…">')+'</div><p id="ocMubiEstado" role="status"></p><div id="ocMubiLista"></div><button class="btn" id="ocMubiMais">Carregar fornecedores</button>',acoes:[{texto:'Fechar',aoClicar:f=>fecharEste(f)}]});
  ligarRotulosRede(fundo);let pagina=0,temMais=true,carregando=false,todos=[];
  const busca=fundo.querySelector('#ocBuscaMubi'),mais=fundo.querySelector('#ocMubiMais'),estado=fundo.querySelector('#ocMubiEstado');
  function desenhar(){const q=chaveNome(busca.value),visiveis=todos.filter(f=>f.ativoNoErp&&chaveNome([f.nome,f.fantasia,f.cnpj].join(' ')).includes(q)).sort((a,b)=>a.nome.localeCompare(b.nome,'pt-BR'));fundo.querySelector('#ocMubiLista').innerHTML=visiveis.map(f=>'<article class="produto-salvo"><div><b>'+esc(f.nome)+'</b><small>'+esc(fmt.doc(f.cnpj)||'Documento não informado')+' · ID Mubi '+esc(f.idMubi)+'</small><small>'+esc([f.contato,f.telefone].filter(Boolean).join(' · '))+'</small></div><button class="btn pequeno" data-selecionar-mubi="'+esc(f.idMubi)+'">Selecionar</button></article>').join('')||'<p class="legenda">Nenhum fornecedor ativo encontrado nas páginas carregadas.</p>';fundo.querySelectorAll('[data-selecionar-mubi]').forEach(b=>b.onclick=()=>{const f=todos.find(x=>String(x.idMubi)===b.dataset.selecionarMubi);if(!f?.idMubi||!f.ativoNoErp)return;try{const antigo=correspondenciaFornecedorMubi(f,lista('forn')),salvo=salvar('forn',{...antigo,...dadosFornecedorOC(f),nome:f.nome,origemMubi:String(f.idMubi),categorias:antigo?.categorias||f.categorias||'',ativoNoErp:true,ativo:true,mubiConsultadoEm:new Date().toISOString()});fecharEste(fundo);aoSelecionar(salvo);}catch(e){toast(e.message,'ruim');}});}
  async function carregar(){if(carregando||!temMais)return;carregando=true;mais.disabled=true;estado.textContent='Consultando página '+(pagina+1)+' no Mubisys…';try{const r=await api('fornecedoresMubi',{pagina:pagina+1});if(!fundo.isConnected)return;if(!r.ok||!Array.isArray(r.fornecedores))throw new Error(r.error||'Resposta do Mubisys indisponível.');pagina++;const porId=new Map(todos.map(f=>[String(f.idMubi),f]));for(const f of r.fornecedores)if(f.idMubi)porId.set(String(f.idMubi),f);todos=[...porId.values()];temMais=!!r.temMais;estado.textContent=todos.length+' cadastros carregados · página '+pagina+(temMais?' · carregue mais para ampliar a busca.':' · consulta completa.');mais.textContent='Carregar mais fornecedores';mais.hidden=!temMais||pagina>=40;desenhar();}catch(e){estado.textContent='Não foi possível consultar: '+e.message;mais.textContent='Tentar novamente';}finally{carregando=false;mais.disabled=false;}}
  busca.oninput=desenhar;mais.onclick=carregar;carregar();
}

// Os dois campos editam a mesma previsão. Datas HTML usam dias civis em UTC.
function ligarPrazoEmDiasOC(raiz) {
  const emissao = raiz.querySelector('[data-campo="dataEmissao"]');
  const previsao = raiz.querySelector('[data-campo="entregaPrevista"]');
  const dias = raiz.querySelector('#ocPrazoDias');
  const milissegundosDia = 86400000;
  function lerPrazo() {
    const intervalo = (previsao.valueAsNumber - emissao.valueAsNumber) / milissegundosDia;
    dias.value = Number.isInteger(intervalo) && intervalo >= 0 ? String(intervalo) : '';
  }
  function calcularData() {
    if (!dias.value) { previsao.value = ''; return; }
    if (!dias.validity.valid || !Number.isFinite(emissao.valueAsNumber)) return;
    previsao.valueAsNumber = emissao.valueAsNumber + dias.valueAsNumber * milissegundosDia;
  }
  dias.addEventListener('input', calcularData);
  previsao.addEventListener('input', lerPrazo);
  emissao.addEventListener('input', () => dias.value ? calcularData() : lerPrazo());
  lerPrazo();
}

/* ── Editor da OC ──────────────────────────────────────────────────────────── */
function editorOC(el, id, scId, itemScId) {
  S.formAberto = true;
  S.scPuxadas = [];
  const existente = id ? achar('oc', id) : null;
  const sc = scId ? achar('sc', scId) : null;
  const pendentes = sc ? itensPendentesSC(sc) : [];
  const selecionados = itemScId ? pendentes.filter(i => String(i.origemScItemId) === itemScId) : pendentes;
  if (itemScId && (!sc || ['recusada', 'cancelada', 'atendida'].includes(sc.situacao) || !selecionados.length)) {
    S.formAberto = false;
    cabecalho('Item indisponível para compra', '');
    el.innerHTML = '<p class="aviso info">Este item já foi coberto ou a solicitação foi encerrada.</p><a class="btn" href="#/acompanhamento">Voltar ao acompanhamento</a>';
    return;
  }
  const oc = existente || {
    obraId: (sc && sc.obraId) || (obras()[0] || {}).id,
    dataEmissao: hojeISO(),
    modalidade: 'CIF',
    notaFiscalObrigatoria: true,
    situacao: 'rascunho',
    itens: selecionados.map(i => ({ ...i, preco: 0 })),
    scIds: sc ? [sc.id] : [],
    os: sc?.os ? { ...sc.os } : undefined,
    frete: 0, seguro: 0, desconto: 0, temDifal: false, difalValor: 0
  };
  if (!existente && sc && !oc.itens.length) {
    S.formAberto = false; cabecalho('Itens já comprados', 'Solicitação ' + (sc.codigo || ''), '<a class="btn" href="#/solicitacoes/' + esc(sc.id) + '">Ver solicitação</a>');
    el.innerHTML = '<div class="aviso info">Todos os itens desta solicitação já estão em compras válidas. Acompanhe as entregas ou revise as compras existentes antes de comprar novamente.</div>'; return;
  }
  if (!oc.itens.length) oc.itens = [{}, {}];
  const osPeloDetalhe = existente && (existente.vinculoOSAcompanhamento || idsSolicitacoesVinculoOS('oc', existente).length > 0);
  S.ocEditando = oc;

  // Fornecedor já preenchido quando dá para saber quem é: a mesma conta que a
  // tela da solicitação usa para sugerir (cadastro + histórico de quem já
  // vendeu aquilo). Somente cadastros com origem confirmada no Mubisys.
  let sugerido = null;
  if (!existente && !oc.fornecedorId) {
    const cand = sugerirFornecedores((oc.itens || []).filter((i) => i && i.descricao), 1)[0];
    if (cand && fornecedorMubiAtivo(cand.forn)) {
      sugerido = cand;
      const x = cand.forn;
      oc.fornecedorId = x.id;
      oc.fornecedor = {
        nome: x.nome, cnpj: x.cnpj, ie: x.ie, endereco: x.endereco,
        contato: x.contato, telefone: x.telefone, email: x.email,
      };
      if (!oc.dadosBancarios && x.banco) oc.dadosBancarios = x.banco;
      if (!oc.condicaoPagamento && x.condicao) oc.condicaoPagamento = x.condicao;
    }
  }

  // `f` só depois do preenchimento automático: capturado antes, o formulário
  // saía com o select do cadastro marcado e os campos do fornecedor VAZIOS.
  const f = oc.fornecedor || {};
  const fornecedorOriginal=existente?JSON.parse(JSON.stringify(f)):null;

  cabecalho(existente ? 'Editar ' + (oc.codigo || 'ordem de compra') : 'Nova ordem de compra',
    sc ? 'a partir da solicitação ' + sc.codigo : '',
    '<button class="btn" id="cancelarOC">Cancelar</button><button class="btn primario" id="salvarOC">Salvar</button>');

  el.innerHTML =
    '<div id="fOC"><div id="ocErro" class="aviso ruim" role="alert" tabindex="-1" hidden></div>' +
      '<div class="cartao">' +
        '<div class="rede-titulo"><h3>🏢 Fornecedor do Mubisys</h3>'+(ehDirecao()?'<button class="btn" id="ocFornecedorMubi" type="button">Buscar no Mubisys</button>':'')+'</div><p class="legenda">Selecione um fornecedor trazido do ERP. Cadastro e correções cadastrais são feitos no Mubisys.</p>' +
        (sugerido
          ? '<div class="aviso info" style="text-align:left">Já preenchi com <b>' + esc(sugerido.forn.nome) +
            '</b> — ' + esc(sugerido.motivos.join(' · ').replace(/<[^>]+>/g, '')) + '. Troque se não for esse.</div>'
          : '') +
        '<div class="linha">' +
          campo('Buscar fornecedor por nome ou CNPJ', '<input id="ocBuscaFornecedor" type="search" placeholder="Digite o nome ou parte do CNPJ">') +
          campo('Fornecedor importado do Mubisys', '<select id="selForn"><option value="">Selecione um fornecedor do Mubisys</option>'+(existente?'<option value="__historico__" selected>Manter fornecedor desta ordem · '+esc(f.nome||'registro original')+'</option>':'')+
            fornecedoresMubiCadastrados().map((x) => '<option value="' + esc(x.id) + '"' + (!existente&&oc.fornecedorId === x.id ? ' selected' : '') + '>' +
              esc(x.nome + ' · ' + (fmt.doc(x.cnpj) || 'CNPJ não informado')) + '</option>').join('') + '</select>') +
        '</div><p id="ocFornecedorConta" class="legenda" role="status"></p><div id="ocFornecedorResumo" class="aviso info"></div>' +
        '<details class="oc-cadastro-fornecedor"><summary>Ver cadastro do fornecedor</summary><div class="linha">' +
          campo('Nome / razão social', entrada('fornecedor.nome', f.nome,{somenteLeitura:true})) +
          campo('CNPJ', entrada('fornecedor.cnpj', f.cnpj, { inputmode: 'numeric',somenteLeitura:true })) +
        '</div>' +
        '<div class="linha">' +
          campo('Contato / representante', entrada('fornecedor.contato', f.contato,{somenteLeitura:true})) +
          campo('WhatsApp', entrada('fornecedor.telefone', f.telefone, { tipo: 'tel',somenteLeitura:true })) +
          campo('E-mail', entrada('fornecedor.email', f.email, { tipo: 'email', somenteLeitura:true })) +
        '</div>' +
        '<div class="linha">' +
          campo('Endereço', entrada('fornecedor.endereco', f.endereco,{somenteLeitura:true})) +
          campo('Inscrição estadual', entrada('fornecedor.ie', f.ie,{somenteLeitura:true})) +
        '</div></details>' +
      '</div>' +

      '<div class="cartao">' +
        '<h3>📦 Condições</h3>' +
        '<div class="linha">' +
          campo('Destino', seletor('obraId', oc.obraId, obras().map((o) => ({ v: o.id, t: o.nome })))) +
          campo('Data de emissão', entrada('dataEmissao', oc.dataEmissao, { tipo: 'date' })) +
          campo('Transportadora prevista', seletor('transportadoraId', oc.transportadoraId, opcoesRede('transp'), 'Ainda não definida')) +
          campo('Prazo em dias corridos', '<input id="ocPrazoDias" type="number" min="0" max="99999" step="1" inputmode="numeric" aria-label="Prazo em dias corridos">') +
          campo('Entrega prevista', entrada('entregaPrevista', oc.entregaPrevista, { tipo: 'date' })) +
        '</div>' +
        // Vincular a O.S. é OPCIONAL — compra de estoque não tem O.S. nenhuma.
        // Quando tem, o pedido passa a saber para qual trabalho do cliente foi
        // aquele material: é o que responde "quanto custou essa fachada".
        '<div class="linha">' +
          campo('Nº da O.S. (opcional)', entrada('osNumero', (oc.os || {}).numero || '',
            { placeholder: 'Número da O.S.', inputmode: 'numeric', somenteLeitura: !!osPeloDetalhe }),
            osPeloDetalhe ? 'Para alterar o vínculo, salve a edição e abra Ordem de serviço na ficha da compra.' : 'Liga a compra ao trabalho do cliente. Deixe vazio se for compra de estoque.') +
          (osPeloDetalhe ? '' : '<div class="campo"><button class="btn" id="ocBuscarOS" type="button">🔎 Buscar O.S.</button></div>') +
        '</div>' +
        '<div id="ocOsInfo">' + (oc.os && oc.os.numero
          ? '<div class="aviso bom" style="text-align:left"><strong>O.S. ' + esc(oc.os.numero) + ' — ' +
            esc(oc.os.cliente || 'sem cliente') + '</strong>' +
            (oc.os.servico ? '<br>' + esc(oc.os.servico) : '') + '</div>'
          : '') + '</div>' +
        // As duas condições que mudam em TODA compra ficam à vista. O resto
        // (modalidade, validade da proposta, garantia, dados bancários) é
        // preenchido uma vez e repetido — fica dobrado, a um clique. Antes eram
        // quatro linhas de campos e a pessoa rolava a tela para achar o preço.
        '<div class="linha">' +
          campo('Condição de pagamento', entrada('condicaoPagamento', oc.condicaoPagamento, { placeholder: 'Ex.: 28 dias' })) +
          campo('Forma de pagamento', seletor('formaPagamento', oc.formaPagamento, ['Boleto', 'PIX/TED', 'Cheque', 'Cartão', 'Outro'], '—')) +
          campo('Prazo de entrega', entrada('prazoEntrega', oc.prazoEntrega, { placeholder: 'Ex.: 10 dias úteis' })) +
        '</div>' +
        '<details class="mais-condicoes"' + (oc.localEntrega || oc.garantia || oc.dadosBancarios || oc.validadeProposta ? ' open' : '') + '>' +
          '<summary>Mais condições (entrega, garantia, banco)</summary>' +
          '<div class="linha">' +
            campo('Local de entrega', entrada('localEntrega', oc.localEntrega, { placeholder: 'Ex.: fábrica — Rua X, 100' })) +
            campo('Modalidade', seletor('modalidade', oc.modalidade, ['CIF', 'FOB'])) +
            campo('Validade da proposta', entrada('validadeProposta', oc.validadeProposta, { placeholder: 'Ex.: 15 dias' })) +
          '</div>' +
          '<div class="linha">' +
            campo('Dados bancários', entrada('dadosBancarios', oc.dadosBancarios)) +
            campo('Garantia', entrada('garantia', oc.garantia, { placeholder: 'Ex.: 12 meses' })) +
          '</div>' +
        '</details>' +
      '</div>' +

      '<div class="cartao">' +
        '<h3>📋 Itens</h3>' +
        (itemScId ? '<p class="legenda">Informe a quantidade desta compra. O restante continua disponível na solicitação.</p>' : '') +
        '<div id="itensOC" data-recalcula="1">' + oc.itens.map((i) => linhaItem(i, true)).join('') + '</div>' +
        '<div class="barra-acoes">' +
          '<button class="btn pequeno" id="maisItem">+ Item</button>' +
          '<button class="btn pequeno" id="puxarSC">Puxar de solicitações em aberto</button>' +
        '</div>' +
      '</div>' +

      '<div class="cartao">' +
        '<h3>💰 Valores</h3>' +
        // Alíquota de IPI/ICMS saiu: ninguém aqui digita porcentagem de imposto,
        // e o campo em branco só somava zero. O que a casa realmente encontra é
        // o DIFAL da compra de fora do estado — e disso quem compra sabe SE tem;
        // o valor vem escrito na nota.
        '<div class="linha estreita">' +
          campo('Frete (R$)', entrada('frete', oc.frete, { inputmode: 'decimal' })) +
          campo('Seguro (R$)', entrada('seguro', oc.seguro, { inputmode: 'decimal' })) +
          campo('Desconto (R$)', entrada('desconto', oc.desconto, { inputmode: 'decimal' })) +
        '</div>' +
        '<label class="arquivo-solto" style="cursor:pointer;margin-top:4px">' +
          '<input type="checkbox" id="ocDifal" data-campo="temDifal"' + (oc.temDifal ? ' checked' : '') +
            ' style="width:18px;height:18px;flex:none">' +
          '<div style="flex:1;min-width:0">' +
            '<div class="nome">Tem DIFAL</div>' +
            '<div class="meta">Compra de fora do estado com diferencial de alíquota cobrado à parte.</div>' +
          '</div>' +
        '</label>' +
        '<div id="caixaDifal" class="linha estreita"' + (oc.temDifal ? '' : ' hidden') + '>' +
          campo('Valor do DIFAL (R$)', entrada('difalValor', oc.difalValor, { inputmode: 'decimal' }),
            'O valor que veio na nota. Entra no total da ordem.') +
        '</div>' +
        (oc.ipiPerc || oc.icmsPerc
          ? '<p class="legenda">Esta ordem foi criada com IPI ' + fmt.numero(oc.ipiPerc || 0) + '% e ICMS/ST ' +
            fmt.numero(oc.icmsPerc || 0) + '%, que continuam somando no total.</p>'
          : '') +
        '<div class="grade g2" style="margin-top:6px">' +
          '<div class="indicador"><div class="rotulo">Soma dos itens</div><div class="valor" id="vTotal">R$ 0,00</div></div>' +
          '<div class="indicador ok"><div class="rotulo">Valor líquido final</div><div class="valor" id="vLiquido">R$ 0,00</div></div>' +
        '</div>' +
        campo('Observações / condições gerais', areaTexto('observacoes', oc.observacoes)) +
      '</div>' +
    '</div>';

  ligarPrazoEmDiasOC(el);
  const caixa = document.getElementById('itensOC');
  const ligar = ligarItens(caixa, true);
  document.getElementById('maisItem').addEventListener('click', () => {
    caixa.insertAdjacentHTML('beforeend', linhaItem({}, true));
    ligar(caixa.lastElementChild);
    caixa.lastElementChild.querySelector('input').focus();
  });
  el.querySelectorAll('[data-campo=frete],[data-campo=seguro],[data-campo=desconto],[data-campo=difalValor]')
    .forEach((i) => i.addEventListener('input', recalcularOC));
  const chkDifal = document.getElementById('ocDifal');
  if (chkDifal) chkDifal.addEventListener('change', () => {
    const cx = document.getElementById('caixaDifal');
    if (cx) cx.hidden = !chkDifal.checked;
    recalcularOC();
  });
  const seletorFornecedor = document.getElementById('selForn');
  const buscaFornecedor = el.querySelector('#ocBuscaFornecedor');
  function resumoFornecedorOC() {
    const selecionado = seletorFornecedor.value;
    const x = selecionado === '__historico__' ? fornecedorOriginal : achar('forn', selecionado);
    el.querySelector('#ocFornecedorResumo').textContent = x
      ? [x.nome, fmt.doc(x.cnpj) || 'CNPJ não informado', 'Dados de cadastro somente leitura'].join(' · ')
      : 'Escolha um fornecedor para esta compra.';
  }
  function filtrarFornecedoresOC() {
    const valor = seletorFornecedor.value;
    const todos = fornecedoresMubiCadastrados();
    const termo = chaveNome(buscaFornecedor.value), digitos = buscaFornecedor.value.replace(/\D/g, '');
    const filtrados = todos.filter(x => chaveNome(x.nome).includes(termo) || (digitos && /^[-.\/\s\d]+$/.test(buscaFornecedor.value) && String(x.cnpj || '').replace(/\D/g, '').includes(digitos)));
    // A pesquisa não troca o fornecedor que o operador já escolheu.
    const selecionado = todos.find(x => x.id === valor);
    const opcoes = selecionado && !filtrados.includes(selecionado) ? [selecionado, ...filtrados] : filtrados;
    seletorFornecedor.innerHTML = '<option value="">Selecione um fornecedor do Mubisys</option>' +
      (existente ? '<option value="__historico__">Manter fornecedor desta ordem · ' + esc(fornecedorOriginal.nome || 'registro original') + '</option>' : '') +
      opcoes.map(x => '<option value="' + esc(x.id) + '">' + esc(x.nome + ' · ' + (fmt.doc(x.cnpj) || 'CNPJ não informado')) + '</option>').join('');
    seletorFornecedor.value = valor;
    el.querySelector('#ocFornecedorConta').textContent = filtrados.length + ' fornecedor(es) encontrado(s).' + (!filtrados.length
      ? (ehDirecao() ? ' Use Buscar no Mubisys para consultar outros cadastros.' : ' Peça à direção para importar o cadastro do Mubisys.') : '');
  }
  function preencherFornecedorOC() {
    const valor = seletorFornecedor.value, x = valor === '__historico__' ? fornecedorOriginal : achar('forn', valor);
    const set = (n, v) => { const c = el.querySelector('[data-campo="fornecedor.' + n + '"]'); if (c) c.value = v || ''; };
    ['nome','cnpj','ie','endereco','contato','telefone','email'].forEach(n => set(n, x?.[n]));
    // Nunca herdar PIX/conta do fornecedor anterior ao trocar o cadastro.
    const banco = el.querySelector('[data-campo=dadosBancarios]');
    if (banco) banco.value = valor === '__historico__' ? (oc.dadosBancarios || '') : (x?.banco || '');
    resumoFornecedorOC();
  }
  seletorFornecedor.addEventListener('change', preencherFornecedorOC);
  buscaFornecedor.addEventListener('input', filtrarFornecedoresOC);
  filtrarFornecedoresOC(); resumoFornecedorOC();
  const buscarForn = el.querySelector('#ocFornecedorMubi');
  if (buscarForn) buscarForn.onclick = () => buscarFornecedorMubiOC(x => {
    buscaFornecedor.value = ''; filtrarFornecedoresOC(); seletorFornecedor.value = x.id;
    preencherFornecedorOC();
    document.getElementById('fOC')?.dispatchEvent(new Event('change', { bubbles: true }));
  });
  ligarRotulosRede(el);
  document.getElementById('puxarSC').addEventListener('click', () => puxarDeSolicitacoes(caixa, ligar));
  recalcularOC();

  document.getElementById('cancelarOC').addEventListener('click', () => {
    irPara(existente ? 'compras/' + existente.id : 'compras');
  });

  // Buscar a O.S. aqui dentro. Guarda em _osOC e só entra no registro quando a
  // pessoa salva — abrir a busca e desistir não pode mudar a ordem.
  let _osOC = (oc.os && oc.os.numero) ? oc.os : null;
  const bOS = document.getElementById('ocBuscarOS');
  if (bOS) bOS.addEventListener('click', async () => {
    const campoNum = document.querySelector('#fOC [data-campo="osNumero"]');
    const info = document.getElementById('ocOsInfo');
    const numero = String((campoNum && campoNum.value) || '').replace(/\D/g, '');
    if (!numero) { info.innerHTML = '<div class="aviso ruim">Digite o número da O.S.</div>'; return; }
    info.innerHTML = '<div class="aviso info">Buscando O.S. ' + esc(numero) + '…</div>';
    bOS.disabled = true;
    try {
      const r = await api('buscarOS', { numero });
      bOS.disabled = false;
      if (!r.os) {
        _osOC = null;
        info.innerHTML = '<div class="aviso ruim">O.S. ' + esc(numero) +
          ' não encontrada (o PCP importa do Mubisys de hora em hora).</div>';
        return;
      }
      _osOC = r.os;
      info.innerHTML = '<div class="aviso bom" style="text-align:left">' +
        '<strong>O.S. ' + esc(r.os.numero) + ' — ' + esc(r.os.cliente || 'sem cliente') + '</strong>' +
        (r.os.servico ? '<br>' + esc(r.os.servico) : '') +
        (r.os.previsaoEntrega ? '<br><small>entrega prevista ' + esc(fmt.data(r.os.previsaoEntrega)) + '</small>' : '') +
        '</div>';
    } catch (e) {
      bOS.disabled = false;
      info.innerHTML = '<div class="aviso ruim">' + esc(e.message) + '</div>';
    }
  });

  const campoNumeroOS = el.querySelector('[data-campo="osNumero"]');
  campoNumeroOS.addEventListener('input', () => {
    const n = campoNumeroOS.value.replace(/\D/g, '');
    document.getElementById('ocOsInfo').innerHTML = n && String(_osOC?.numero || '') !== n
      ? '<div class="aviso info">O.S. ainda não vinculada. Use Buscar O.S. para conferir antes de salvar.</div>' : '';
  });
  const erroOC = (mensagem, campo) => {
    const aviso = el.querySelector('#ocErro'); aviso.textContent = mensagem; aviso.hidden = false;
    (campo || aviso).focus();
  };
  document.getElementById('salvarOC').addEventListener('click', async () => {
    const botaoSalvar = document.getElementById('salvarOC');
    if (botaoSalvar.disabled) return;
    botaoSalvar.disabled = true;
    try {
    el.querySelector('#ocErro').hidden = true;
    const prazoDias = el.querySelector('#ocPrazoDias');
    if (!prazoDias.validity.valid) { erroOC('Informe um prazo válido em dias inteiros.', prazoDias); return; }
    if (prazoDias.value && !el.querySelector('[data-campo="dataEmissao"]').value) {
      erroOC('Informe a data de emissão para calcular a previsão de entrega.', el.querySelector('[data-campo="dataEmissao"]')); return;
    }
    const d = lerCampos(document.getElementById('fOC'));
    const itens = lerItens(caixa, true);
    if (!itens.length) { erroOC('Inclua pelo menos um item com descrição.', caixa.querySelector('[data-i=descricao]')); return; }
    const invalido = itens.find(i => !Number.isFinite(i.qtd) || i.qtd <= 0 || !Number.isFinite(i.preco) || i.preco < 0);
    if (invalido) { erroOC('Confira quantidade e preço de ' + invalido.descricao + ': a quantidade deve ser maior que zero e o preço não pode ser negativo.'); return; }
    if (itemScId && !oc.id) {
      const atual = achar('sc', scId);
      const saldo = atual && !['cancelada','recusada','atendida'].includes(atual.situacao) && itensPendentesSC(atual).find(i => String(i.origemScItemId) === itemScId);
      const vinculados = itens.filter(i => String(i.origemScId) === String(scId) && String(i.origemScItemId) === itemScId);
      if (!saldo || !vinculados.length || vinculados.some(i => !unidadesCompativeisSaldo(i.unid,saldo.unid)) || vinculados.reduce((n,i) => n+i.qtd,0) > saldo.qtd + 0.001) {
        erroOC('Confira o item e a quantidade disponível na solicitação antes de salvar.'); return;
      }
    }
    const baseRecebida = existente && (achar('oc', existente.id) || existente);
    const unidadeAlterada = baseRecebida && itens.find(i => {
      const antes = (baseRecebida.itens || []).find(x => x.id === i.id);
      return antes && jaRecebido(baseRecebida, i.id) > 0 && !unidadesCompativeisSaldo(antes.unid, i.unid);
    });
    if (unidadeAlterada) { erroOC('Preserve a unidade de ' + unidadeAlterada.descricao + ': este item já teve recebimento.'); return; }
    const fornecedorIdSelecionado=document.getElementById('selForn').value,manterHistorico=!!existente&&fornecedorIdSelecionado==='__historico__',fornecedorAtual=achar('forn',fornecedorIdSelecionado);
    if(!manterHistorico&&!fornecedorMubiAtivo(fornecedorAtual)){erroOC('Selecione um fornecedor do Mubisys. ' + (ehDirecao() ? 'Use Buscar no Mubisys se ainda não estiver na lista.' : 'Peça à direção para importar o cadastro se não estiver na lista.'), seletorFornecedor);return;}
    d.fornecedor=manterHistorico?fornecedorOriginal:dadosFornecedorOC(fornecedorAtual);

    const novo = Object.assign({}, oc, d, {
      itens,
      obra: nomeObra(d.obraId),
      // A edição preserva o retrato original até o usuário escolher outro cadastro.
      fornecedorId: manterHistorico?(oc.fornecedorId||''):fornecedorAtual.id,
      // ipiPerc/icmsPerc NÃO são lidos do formulário (saíram da tela): ficam
      // com o valor já gravado, senão editar uma ordem antiga zeraria imposto
      // que está no total dela e o número mudaria sozinho.
      temDifal: !!(document.getElementById('ocDifal') || {}).checked,
      difalValor: numeroBR(d.difalValor),
      frete: numeroBR(d.frete), seguro: numeroBR(d.seguro), desconto: numeroBR(d.desconto)
    });
    // A base é a versão aberta no editor, não a versão que chegou enquanto ele
    // ficou preenchido. O servidor pede revisão em vez de sobrescrever outra edição.
    if (existente) novo._versaoBase = existente.versao || 0;
    delete novo._operacao;
    // Vínculo com a O.S.: só vale o que foi CONFERIDO na busca. Número digitado
    // e não encontrado não vira vínculo — meia ligação é pior que nenhuma,
    // porque a compra apareceria no custo de um trabalho que não é dela.
    const numDigitado = String(d.osNumero || '').replace(/\D/g, '');
    delete novo.osNumero;
    let osNaoConferida = false;
    if (!numDigitado) delete novo.os;
    else if (_osOC && String(_osOC.numero) === numDigitado) novo.os = _osOC;
    else if (oc.os && String(oc.os.numero) === numDigitado) novo.os = oc.os;
    else {
      if (!await confirmar('A O.S. ' + numDigitado + ' ainda não foi conferida. Você pode voltar para buscar a O.S. ou salvar esta compra sem vínculo com ela.', { titulo: 'O.S. ainda não vinculada', cancelar: 'Voltar e conferir O.S.', ok: 'Salvar sem vínculo' })) {
        campoNumeroOS.focus(); return;
      }
      delete novo.os; osNaoConferida = true;
    }
    const t = totaisOC(novo);
    novo.total = t.total;
    novo.totalLiquido = t.totalLiquido;
    if (!existente) {
      novo.historico = historiar(novo, 'Ordem de compra criada');
    } else {
      const antes = totaisOC(existente).totalLiquido;
      const depois = t.totalLiquido;
      const mudouValor = Math.abs(antes - depois) > 0.005;
      const assinatura = (x) => JSON.stringify((x.itens || []).map((i) => [i.descricao, i.unid, i.qtd, i.preco]));
      const mudouItens = assinatura(existente) !== assinatura(novo);
      const fornAntes = (existente.fornecedor || {}).nome || '';
      const mudouForn = fornAntes !== (novo.fornecedor || {}).nome;
      const cond = (x) => [x.prazoEntrega, x.entregaPrevista, x.condicaoPagamento, x.formaPagamento, x.localEntrega].join('|');
      const mudouCond = cond(existente) !== cond(novo);
      if (mudouValor || mudouItens || mudouForn || mudouCond) {
        const partes = [];
        if (mudouValor) partes.push('valor de ' + fmt.brl(antes) + ' para ' + fmt.brl(depois));
        if (mudouItens) partes.push('itens alterados (' + itens.length + ')');
        if (mudouForn) partes.push('fornecedor: ' + (fornAntes || '—') + ' → ' + ((novo.fornecedor || {}).nome || '—'));
        if (mudouCond) partes.push('condições alteradas');
        novo.historico = historiar(existente, 'Ordem editada: ' + partes.join('; '));
      }
    }

    // Solicitações ligadas: a de origem mais as que tiveram itens puxados.
    const ligadas = Array.from(new Set([...(oc.scIds || []), ...(sc ? [sc.id] : []), ...(S.scPuxadas || []), ...itens.map(i => i.origemScId).filter(Boolean)]));
    novo.scIds = ligadas;

    const salvo = salvar('oc', novo);
    // Se atualizar uma solicitação vinculada falhar depois, a nova tentativa
    // edita esta mesma OC já persistida em vez de criar uma segunda compra.
    oc.id = salvo.id;
    if (salvo.codigo) oc.codigo = salvo.codigo;

    for (const sid of ligadas) {
      const s = achar('sc', sid);
      if (!s || s.apagadoEm || ['recusada','cancelada'].includes(s.situacao)) continue;
      const ocIds = Array.from(new Set([...(s.ocIds || []), salvo.id]));
      // "Em compra" e não "atendida": o material ainda não chegou, e pode ter
      // sobrado item da solicitação para uma segunda ordem. 'atendida' só no
      // recebimento completo.
      const nsc = Object.assign({}, s, { ocIds, situacao: 'em_compra' });
      // Aprovação implícita: gerar a OC de uma solicitação ainda 'nova' fazia
      // os botões de aprovar/recusar sumirem sem ninguém ter aprovado nada.
      if (s.situacao === 'nova') nsc.historico = historiar(s, 'Aprovada ao gerar a ordem de compra');
      nsc.historico = historiar(nsc, 'Entrou na ordem de compra ' + (salvo.codigo || '(aguardando número)'));
      salvar('sc', nsc);
    }
    S.scPuxadas = [];
    if (typeof limparRascunhoEdicao === 'function') limparRascunhoEdicao();
    S.formAberto = false;
    irPara('compras/' + salvo.id);
    // O número digitado e não conferido não vira vínculo — mas some em
    // silêncio se ninguém avisar, e a compra ficaria fora do custo daquele
    // trabalho sem nenhum sinal na tela.
    if (osNaoConferida) {
      toast((salvo._pendente ? 'Ordem guardada; aguardando sincronização. ' : 'Ordem salva. ') + 'Sem vínculo com a O.S., conforme sua escolha.', salvo._pendente ? 'info' : 'bom');
    } else {
      toast(salvo._pendente ? 'Ordem guardada neste aparelho; aguardando sincronização.' : 'Ordem de compra salva', salvo._pendente ? 'info' : 'bom');
    }
    } catch (e) { erroOC(e.message || 'Não foi possível salvar. Seu formulário foi preservado.'); }
    finally { botaoSalvar.disabled = false; }
  });
}

function recalcularOC() {
  const caixa = document.getElementById('itensOC');
  if (!caixa) return;
  const raiz = document.getElementById('fOC');
  const g = (n) => numeroBR((raiz.querySelector('[data-campo=' + n + ']') || {}).value || 0);
  // As alíquotas antigas não estão mais na tela, mas continuam no registro --
  // sem lê-las de S.ocEditando o total ao vivo ficaria MENOR que o salvo.
  const anterior = S.ocEditando || {};
  const oc = {
    itens: lerItens(caixa, true),
    ipiPerc: Number(anterior.ipiPerc) || 0,
    icmsPerc: Number(anterior.icmsPerc) || 0,
    temDifal: !!(document.getElementById('ocDifal') || {}).checked,
    difalValor: g('difalValor'),
    frete: g('frete'), seguro: g('seguro'), desconto: g('desconto')
  };
  const t = totaisOC(oc);
  const a = document.getElementById('vTotal');
  const b = document.getElementById('vLiquido');
  if (a) a.textContent = fmt.brl(t.total);
  if (b) b.textContent = fmt.brl(t.totalLiquido);
}

function puxarDeSolicitacoes(caixa, ligar) {
  const aprovadas = lista('sc').filter((s) => ['nova', 'aprovada', 'em_cotacao', 'em_compra'].includes(s.situacao) && itensPendentesSC(s).length);
  if (!aprovadas.length) { toast('Nenhuma solicitação em aberto', 'ruim'); return; }
  abrirModal({
    titulo: 'Puxar itens de solicitações',
    largo: true,
    corpo: aprovadas.map((s) =>
      '<div class="cartao" style="box-shadow:none;margin-bottom:10px">' +
        '<b>' + esc(s.codigo) + '</b> · ' + esc((s.solicitante || {}).nome || '') + ' · ' + esc(s.setor || '') + ' ' + etiqueta(s.situacao) +
        itensPendentesSC(s).map((i, n) => {
          // Já entrou em alguma ordem viva? Marca, senão o mesmo material é
          // comprado duas vezes por quem não lembra o que já pediu.
          const jaEm = (s.ocIds || []).map((oid) => achar('oc', oid))
            .filter((oc) => oc && oc.situacao !== 'cancelada' &&
              (oc.itens || []).some((x) => x.descricao === i.descricao))
            .map((oc) => oc.codigo || '(sem número)');
          return '<label class="arquivo-solto" style="cursor:pointer' + (jaEm.length ? ';opacity:.6' : '') + '">' +
            '<input type="checkbox" data-sc="' + esc(s.id) + '" data-scitem="' + esc(i.id) + '" style="width:auto;min-height:auto">' +
            '<div><div class="nome">' + esc(i.descricao) +
              (jaEm.length ? ' <span class="etiqueta et-comprado">já em ' + esc(jaEm.join(', ')) + '</span>' : '') + '</div>' +
            '<div class="meta">' + fmt.numero(i.qtd) + ' ' + esc(i.unid || '') + '</div></div></label>';
        }).join('') +
      '</div>').join(''),
    acoes: [
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Trazer marcados', classe: 'primario', aoClicar: (fundo) => {
        const marcados = Array.from(fundo.querySelectorAll('input[type=checkbox]:checked'));
        if (!marcados.length) { toast('Marque pelo menos um item', 'ruim'); return; }
        const origensInseridas = [];
        for (const c of marcados) {
          const s = achar('sc', c.dataset.sc);
          const it = s && itensPendentesSC(s).find(i => String(i.id) === c.dataset.scitem);
          if (!it) continue;
          if (Array.from(caixa.querySelectorAll('[data-item]')).some(l => l.dataset.origemScId === String(s.id) && l.dataset.origemScItemId === String(it.id))) continue;
          caixa.insertAdjacentHTML('beforeend', linhaItem({ origemScId:s.id, origemScItemId:it.id, materialId:it.materialId||'', descricao: it.descricao, unid: it.unid, qtd: it.qtd }, true));
          ligar(caixa.lastElementChild);
          origensInseridas.push(s.id);
        }
        if (!origensInseridas.length) { toast('Nenhum item novo disponível para incluir.', 'info'); return; }
        // Guarda a ligação para marcar as solicitações como atendidas ao salvar.
        S.scPuxadas = Array.from(new Set([...(S.scPuxadas || []), ...origensInseridas]));
        fecharEste(fundo);
        recalcularOC();
        document.getElementById('fOC')?.dispatchEvent(new Event('change', { bubbles: true }));
        const ignorados = marcados.length - origensInseridas.length;
        toast(origensInseridas.length + ' item(ns) incluído(s)' + (ignorados ? ' · ' + ignorados + ' já presente(s) ou indisponível(is)' : ''), 'bom');
      } }
    ]
  });
}

/* ── Detalhe da OC ─────────────────────────────────────────────────────────── */
function telaOC(el, id) {
  const o = achar('oc', id);
  if (!o) { cabecalho('Ordem de compra', ''); el.innerHTML = vazio('🤔', 'Não encontrada'); return; }
  const t = totaisOC(o);
  const podeEditar = ['rascunho', 'emitida'].includes(o.situacao);
  const linkPublico = location.origin + location.pathname + '#/ver/oc/' + o.id + '/' + (o.tokenPublico || '');

  // codigo e tokenPublico nascem no SERVIDOR: enquanto não voltarem, mandar o
  // link para o fornecedor entregaria um endereço quebrado.
  const pronta = !!(o.codigo && o.tokenPublico);
  cabecalho(o.codigo || 'Ordem de compra (sincronizando…)', (o.fornecedor || {}).nome || '',
    '<a class="btn" href="#/compras">← Voltar</a>' +
    (podeEditar ? '<a class="btn" href="#/compras/' + esc(o.id) + '/editar">Editar</a>' : '') +
    '<button class="btn" id="ocPdf">📄 PDF</button>' +
    '<button class="btn zap" id="ocZap"' + (pronta ? '' : ' disabled title="aguardando o número do servidor"') +
    '>Preparar WhatsApp</button>');

  el.innerHTML =
    (podeVer('config') ? avisoCadastroEmpresa(S.cfg.empresa) : '') +
    '<div class="grade g2">' +
      '<div>' +
        '<div class="cartao">' +
          '<div class="barra-acoes" style="justify-content:space-between;margin-bottom:10px">' +
            '<h3 style="margin:0">Itens</h3>' + etiqueta(o.situacao) +
          '</div>' +
          '<div class="tabela-rolagem"><table><thead><tr><th>#</th><th>Descrição</th><th class="num">Qtd</th>' +
          '<th class="num">Unit.</th><th class="num">Total</th></tr></thead><tbody>' +
          (o.itens || []).map((i, n) => '<tr><td>' + (n + 1) + '</td><td>' + esc(i.descricao) +
            (i.marca ? '<div style="font-size:.8rem;color:var(--texto-fraco)">' + esc(i.marca) + '</div>' : '') + '</td>' +
            '<td class="num">' + fmt.numero(i.qtd) + ' ' + esc(i.unid || '') + '</td>' +
            '<td class="num">' + fmt.brl(i.preco) + '</td>' +
            '<td class="num">' + fmt.brl((Number(i.qtd) || 0) * (Number(i.preco) || 0)) + '</td></tr>').join('') +
          '</tbody><tfoot>' +
            '<tr><td colspan="4">Soma dos itens</td><td class="num">' + fmt.brl(t.total) + '</td></tr>' +
            (o.ipiPerc ? '<tr><td colspan="4">IPI ' + fmt.numero(o.ipiPerc) + '%</td><td class="num">' + fmt.brl(t.ipi) + '</td></tr>' : '') +
            (o.icmsPerc ? '<tr><td colspan="4">ICMS/ST ' + fmt.numero(o.icmsPerc) + '%</td><td class="num">' + fmt.brl(t.icms) + '</td></tr>' : '') +
            (t.difal ? '<tr><td colspan="4">DIFAL</td><td class="num">' + fmt.brl(t.difal) + '</td></tr>' : '') +
            (o.frete ? '<tr><td colspan="4">Frete</td><td class="num">' + fmt.brl(o.frete) + '</td></tr>' : '') +
            (o.seguro ? '<tr><td colspan="4">Seguro</td><td class="num">' + fmt.brl(o.seguro) + '</td></tr>' : '') +
            (o.desconto ? '<tr><td colspan="4">Desconto</td><td class="num">-' + fmt.brl(Math.abs(o.desconto)) + '</td></tr>' : '') +
            '<tr><td colspan="4"><b>Valor líquido</b></td><td class="num"><b>' + fmt.brl(t.totalLiquido) + '</b></td></tr>' +
          '</tfoot></table></div>' +
          (o.observacoes ? '<p style="margin-top:12px"><b>Observações:</b> ' + esc(o.observacoes) + '</p>' : '') +
        '</div>' +

        '<div class="cartao"><h3>💵 Cotações</h3>' +
          '<p class="legenda">Guarde os preços que você pesquisou. Fica registrado por que este fornecedor foi escolhido.</p>' +
          ((o.cotacoes || []).length ?
            '<table><thead><tr><th>Fornecedor</th><th class="num">Valor</th><th>Prazo</th><th></th></tr></thead><tbody>' +
            o.cotacoes.map((c) => '<tr><td>' + esc(c.fornecedor) + (c.escolhido ? ' <span class="etiqueta et-entregue">escolhido</span>' : '') +
              (c.motivo ? '<div style="font-size:.8rem;color:var(--texto-fraco)">' + esc(c.motivo) + '</div>' : '') + '</td>' +
              '<td class="num">' + fmt.brl(c.valor) + '</td><td>' + esc(c.prazo || '—') + '</td>' +
              '<td class="num">' + (c.escolhido ? '' : '<button class="btn pequeno" data-escolher="' + esc(c.id) + '">Escolher</button>') + '</td></tr>').join('') +
            '</tbody></table>' +
            (o.cotacoes.length > 1 ? (() => {
              const vals = o.cotacoes.map((c) => Number(c.valor) || 0).filter((v) => v > 0);
              const menor = Math.min(...vals), maior = Math.max(...vals);
              return menor < maior ? '<div class="aviso bom" style="margin-top:10px">Diferença entre a maior e a menor cotação: <b>' +
                fmt.brl(maior - menor) + '</b> (' + fmt.numero(((maior - menor) / maior) * 100, 1) + '%).</div>' : '';
            })() : '')
            : '<p class="legenda">Nenhuma cotação registrada.</p>') +
          '<button class="btn pequeno" id="novaCotacao">+ Registrar cotação</button>' +
        '</div>' +

        ((o.recebimentos || []).length ? '<div class="cartao"><h3>📦 Recebimentos</h3>' +
          o.recebimentos.map((r) =>
            '<div class="arquivo-solto"><span class="ic">' + (r.fotosPendentes ? '📷' : '✅') + '</span>' +
            '<div style="flex:1;min-width:0">' +
              '<div class="nome">' + fmt.dataHora(r.em) + ' · ' + esc(r.por || '—') + '</div>' +
              '<div class="meta">' + (r.itens || []).map((i) => esc(i.descricao) + ': ' + fmt.numero(i.qtd)).join(' · ') +
              (r.nf ? ' · NF ' + esc(r.nf) : '') + (r.obs ? ' · ' + esc(r.obs) : '') + '</div>' +
              (r.transportadora || r.rastreio ?
                '<div class="meta">🚚 ' + (r.transportadora ? 'Veio pela <b>' + esc(r.transportadora) + '</b>' : '') +
                (r.rastreio ? (r.transportadora ? ' · ' : '') + (/^https?:/i.test(r.rastreio)
                  ? '<a href="' + esc(r.rastreio) + '" target="_blank" rel="noopener">rastreio ↗</a>'
                  : 'rastreio ' + esc(r.rastreio)) : '') + '</div>' : '') +
              (r.fotosPendentes
                ? '<div class="meta" style="color:var(--vermelho)">' + r.fotosPendentes +
                  ' foto(s) não subiram na empresa — anexe aqui</div>' : '') + '</div>' +
            '<div class="acoes"><button class="btn pequeno" data-anexarfoto="' + esc(r.id) + '">' +
              (r.fotosPendentes ? '📷 Anexar foto' : 'Anexar foto') + '</button></div></div>' +
            ((r.fotos || []).length ? '<div class="miniaturas" data-fotos="' + esc(r.id) + '"></div>' : '')).join('') +
          '</div>' : '') +
      '</div>' +

      '<div>' +
        '<div class="cartao">' +
          '<h3>Andamento da compra</h3>' +
          '<div class="barra-acoes" style="flex-direction:column;align-items:stretch">' + botoesFluxoOC(o) + '</div>' +
        '</div>' +
        '<div class="cartao">' +
          '<h3>Dados</h3>' +
          '<p>' +
            '<b>Destino:</b> ' + esc(o.obra || nomeObra(o.obraId)) + '<br>' +
            '<b>Emissão:</b> ' + fmt.data(o.dataEmissao) + '<br>' +
            '<b>Entrega prevista:</b> ' + (o.entregaPrevista ? fmt.data(o.entregaPrevista) : '—') + '<br>' +
            '<b>Prazo:</b> ' + esc(o.prazoEntrega || '—') + '<br>' +
            '<b>Pagamento:</b> ' + esc(o.condicaoPagamento || '—') + ' ' + esc(o.formaPagamento || '') + '<br>' +
            '<b>Modalidade:</b> ' + esc(o.modalidade || '—') + '<br>' +
            '<b>Contato:</b> ' + esc((o.fornecedor || {}).contato || '—') + ' ' + esc(fmt.telefone((o.fornecedor || {}).telefone)) +
            (function () {
              const f = achar('forn', o.fornecedorId);
              if (!f) return '';
              const q = notaFornecedor(f);
              return '<br><b>Qualificação:</b> ' + selo(q.nota, { txt: true, provisorio: q.provisorio }) +
                ' <a href="#/fornecedores/' + esc(f.id) + '">ver ficha</a>';
            })() +
            (o.cotacaoId ? '<br><b>Veio da cotação:</b> ' + esc((achar('cot', o.cotacaoId) || {}).codigo || '—') : '') +
          '</p>' +
          (pronta
            ? '<div class="campo"><label>Link para o fornecedor (não pede senha)</label>' +
              '<input type="text" value="' + esc(linkPublico) + '" readonly id="linkOC"></div>' +
              '<button class="btn pequeno" id="copiarLinkOC">Copiar link</button>'
            : '<div class="aviso atencao">Aguardando o número da ordem chegar do servidor. ' +
              'O link do fornecedor e o WhatsApp liberam assim que sincronizar.</div>') +
        '</div>' +
        '<section class="cartao"><h3>Ordem de serviço</h3><div data-vinculo-os></div></section>' +
        htmlReferenciasERP(o) +
        '<div class="cartao"><h3>Histórico</h3>' + linhaTempo(o.historico) + '</div>' +
        '<div class="cartao"><button class="btn perigo" id="apagarOC" style="width:100%">Apagar ordem de compra</button></div>' +
      '</div>' +
    '</div>';

  montarVinculosDocumentoOS(el.querySelector('[data-vinculo-os]'), 'oc', o);
  ligarReferenciasERP(el, o);
  // Ações de fluxo
  el.querySelectorAll('[data-fluxo]').forEach((b) => b.addEventListener('click', () => avancarOC(o, b.dataset.fluxo)));

  document.getElementById('ocPdf').addEventListener('click', () => pdfOC(o, S.cfg));
  document.getElementById('ocZap').addEventListener('click', () => enviarOCWhats(o, linkPublico));
  const btnCopiar = document.getElementById('copiarLinkOC');
  if (btnCopiar) btnCopiar.addEventListener('click', () => {
    navigator.clipboard.writeText(linkPublico).then(() => toast('Link copiado', 'bom'));
  });
  document.getElementById('novaCotacao').addEventListener('click', () => registrarCotacao(o));
  el.querySelectorAll('[data-escolher]').forEach((b) => b.addEventListener('click', () => escolherCotacao(o, b.dataset.escolher)));
  document.getElementById('apagarOC').addEventListener('click', async () => {
    if (await confirmar('Apagar esta ordem de compra? Vai para a lixeira.', { perigo: true, ok: 'Apagar' })) {
      try { await api('apagar', { colecao: 'oc', id: o.id }); } catch (e) { toast('Não consegui apagar: ' + e.message, 'ruim'); return; }
      await puxar();
      // A solicitação não pode ficar "em compra" sem compra nenhuma.
      for (const sid of (o.scIds || [])) recalcularSC(sid, 'Ordem ' + (o.codigo || '') + ' apagada');
      irPara('compras');
    }
  });
  // Anexar foto depois: a obra registra o recebimento sem sinal e as fotos
  // ficam devendo. Aqui elas entram no MESMO recebimento, sem refazer nada.
  el.querySelectorAll('[data-anexarfoto]').forEach((b) => b.addEventListener('click', () =>
    anexarFotoRecebimento(o.id, b.dataset.anexarfoto)));

  // Miniaturas das fotos de recebimento. O endereço de cada foto fica guardado
  // em CACHE: telaOC roda inteira a cada sincronização, e sem isso as fotos eram
  // baixadas de novo (parte por parte) e vazavam um objectURL por redesenho.
  (o.recebimentos || []).forEach((r) => {
    const caixa = Array.from(el.querySelectorAll('[data-fotos]')).find(c => c.dataset.fotos === String(r.id));
    if (!caixa) return;
    (r.fotos || []).forEach(async (fid, indice) => {
      try {
        let url = CACHE_FOTOS.get(fid);
        if (!url) {
          const { blob } = await baixarArquivo(fid);
          url = URL.createObjectURL(blob);
          CACHE_FOTOS.set(fid, url);
        }
        if (!caixa.isConnected) return;   // a tela já mudou enquanto baixava
        const img = document.createElement('img');
        img.src = url;
        img.alt = 'Foto ' + (indice + 1) + ' do recebimento de ' + (o.codigo || 'ordem de compra');
        const link = document.createElement('a');
        link.href = url; link.target = '_blank'; link.rel = 'noopener';
        link.title = 'Abrir foto em nova aba'; link.appendChild(img);
        caixa.appendChild(link);
      } catch { /* foto ainda subindo */ }
    });
  });
}

function botoesFluxoOC(o) {
  const b = (fluxo, texto, classe) => '<button class="btn ' + (classe || '') + '" data-fluxo="' + fluxo + '">' + texto + '</button>';
  const passos = [];
  if (o.situacao === 'rascunho') passos.push(b('emitida', '1. Emitir ordem de compra', 'primario'));
  if (o.situacao === 'emitida') passos.push(b('enviada', '2. Marcar como enviada ao fornecedor', 'primario'));
  if (['emitida', 'enviada'].includes(o.situacao)) passos.push(b('confirmada', '3. Fornecedor confirmou (comprado)', 'verde'));
  if (['confirmada', 'enviada'].includes(o.situacao)) passos.push(b('transito', '4. Saiu para entrega (a caminho)', ''));
  if (['confirmada', 'transito', 'parcial', 'enviada'].includes(o.situacao)) passos.push(b('receber', '5. Registrar recebimento', 'verde'));
  // Fornecedor entregou 118 de 120 e avisou que o resto não vem: sem esta saída
  // a ordem ficava presa em "recebida em parte" para sempre.
  if (!['cancelada', 'entregue'].includes(o.situacao) && (o.recebimentos || []).length) passos.push(b('encerrar', 'Encerrar saldo restante com falta', ''));
  // Chegou (inteiro ou em parte) e o pedido veio de alguém com WhatsApp na
  // solicitação/O.S.: um toque avisa "seu material chegou, veio pela X".
  if (['parcial', 'entregue'].includes(o.situacao) && (o.recebimentos || []).length) {
    passos.push(b('avisarChegada', '📲 Avisar quem pediu que chegou', 'zap'));
  }
  // Prazo vencido sem recebimento = cobrança pronta para o fornecedor.
  if (['enviada', 'confirmada', 'transito'].includes(o.situacao) && o.entregaPrevista &&
      o.entregaPrevista < hojeISO() && !(o.recebimentos || []).length) {
    passos.push(b('cobrarAtraso', '⏰ Cobrar o fornecedor (atrasado)', 'perigo'));
  }
  if (!['cancelada', 'entregue'].includes(o.situacao) && !(o.recebimentos || []).length) passos.push(b('cancelada', 'Cancelar ordem', 'perigo'));
  if (o.situacao === 'entregue') {
    passos.push('<div class="aviso bom">Compra concluída e recebida na empresa.</div>');
    // A avaliação vale para a PRÓXIMA cotação: é ela que diz se chama de novo.
    passos.push(o.avaliacao
      ? '<div class="aviso info">Fornecedor avaliado: <b>' + fmt.numero(o.avaliacao.media, 1) + ' de 5</b>' +
        (o.avaliacao.obs ? ' — ' + esc(o.avaliacao.obs) : '') + '</div>'
      : '<button class="btn primario" data-fluxo="avaliar">⭐ Avaliar o fornecedor</button>');
  }
  return passos.join('');
}

/* A mesma agenda, agora como tela: dá para cadastrar antes de precisar, em vez
   de só no susto do "chegou o material e ninguém sabe o número". */
function htmlEquipe(eq) {
  if (!eq.length) {
    return '<div class="cartao">' + vazio('👤', 'Ninguém cadastrado ainda',
      'Cadastre quem pede material toda semana. Aí, quando a compra chegar, avisar é um toque — ' +
      'sem procurar número na agenda do celular.') + '</div>';
  }
  return '<div class="cartao"><div class="tabela-rolagem"><table><thead><tr>' +
    '<th>Nome</th><th>Onde trabalha</th><th>WhatsApp</th><th>Último aviso</th><th></th>' +
    '</tr></thead><tbody>' +
    eq.map((p) =>
      '<tr><td><b>' + esc(p.nome || '—') + '</b></td>' +
      '<td>' + esc(p.funcao || '—') + '</td>' +
      '<td>' + esc(fmt.telefone(p.telefone)) + '</td>' +
      '<td>' + (p.ultimoAvisoEm ? fmt.quando(p.ultimoAvisoEm) : '—') + '</td>' +
      '<td class="num">' +
        '<button class="btn pequeno" data-peditar="' + esc(p.id) + '">Editar</button> ' +
        '<button class="btn pequeno" data-ptirar="' + esc(p.id) + '">Tirar</button>' +
      '</td></tr>').join('') +
    '</tbody></table></div></div>';
}

function ligarEquipe(el) {
  el.querySelectorAll('[data-peditar]').forEach((b) =>
    b.addEventListener('click', () => editarPessoaEquipe(b.dataset.peditar)));
  el.querySelectorAll('[data-ptirar]').forEach((b) => b.addEventListener('click', async () => {
    const p = achar('equipe', b.dataset.ptirar);
    if (!p) { toast('Esta pessoa não está mais na lista — atualize a tela', 'ruim'); return; }
    if (!await confirmar('Tirar ' + (p.nome || 'esta pessoa') + ' da lista de quem pede material?',
      { perigo: true, ok: 'Tirar' })) return;
    salvar('equipe', Object.assign({}, p, { ativo: false }));
    render();
    toast('Tirada da lista', 'bom');
  }));
}

function editarPessoaEquipe(id) {
  const p = id ? achar('equipe', id) : null;
  if (id && !p) { toast('Esta pessoa não está mais na lista — atualize a tela', 'ruim'); return; }
  abrirModal({
    titulo: p ? 'Editar pessoa' : 'Nova pessoa',
    corpo: '<div id="fPessoa">' +
      campo('Nome', entrada('nome', p && p.nome, { placeholder: 'Quem pede material' })) +
      '<div class="linha">' +
        campo('Onde trabalha', entrada('funcao', p && p.funcao, { placeholder: 'Ex.: Impressão digital' })) +
        campo('WhatsApp', entrada('telefone', p && fmt.telefone(p.telefone),
          { tipo: 'tel', inputmode: 'numeric', placeholder: '(38) 9 9999-9999' })) +
      '</div>' +
      '</div>',
    acoes: [
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Salvar', classe: 'primario', aoClicar: (fundo) => {
        const d = lerCampos(fundo.querySelector('#fPessoa'));
        const tel = soDigitos(d.telefone);
        if (!String(d.nome || '').trim()) { toast('Dê um nome à pessoa', 'ruim'); return; }
        if (tel.length < 10) { toast('Digite o WhatsApp com DDD', 'ruim'); return; }
        // Cadastro manual não pode criar uma segunda linha de quem já existe.
        const jaTem = acharNaEquipe(tel);
        if (jaTem && (!p || jaTem.id !== p.id)) {
          toast('Este número já é de ' + (jaTem.nome || 'alguém na lista'), 'ruim');
          return;
        }
        salvar('equipe', Object.assign({}, p || {}, {
          nome: String(d.nome).trim(),
          funcao: String(d.funcao || '').trim(),
          telefone: chaveTelefone(tel),
          ativo: true
        }));
        fecharEste(fundo); render();
        toast(p ? 'Pessoa atualizada' : 'Pessoa cadastrada', 'bom');
      } }
    ]
  });
}

/* ── Trazer os fornecedores do Mubisys ──────────────────────────────────────
   O ERP tem 1299 cadastros em /fornecedor. Importar todos de uma vez encheria
   a agenda de quem nunca vendeu nada para a Impresilk — e depois ninguém acha
   ninguém. Então: vem tudo para a tela, mas a pessoa ESCOLHE.

   Duas ajudas para não escolher no escuro: já vem marcado só quem está Ativo no
   ERP, e quem já está no cadastro daqui aparece separado, sem caixa de marcar
   (casando por CNPJ, não por nome — nome tem grafia, CNPJ não).

   Página por página, de propósito: o Mubisys leva 25-40s por requisição. */
let _mubiCache = null;   // vale enquanto o modal está aberto

async function trazerFornecedoresDoMubi() {
  const jaTenho = fornecedoresAtivos();

  const fundo = abrirModal({
    titulo: 'Trazer fornecedores do Mubisys',
    largo: true,
    corpo: '<div id="mubiCorpo"><div class="aviso info">Falando com o Mubisys… ' +
      'O ERP é lento (25 a 40 segundos por página) — pode deixar aberto.</div></div>',
    acoes: [{ texto: 'Fechar', aoClicar: () => fecharModal() }]
  });
  const corpo = fundo.querySelector('#mubiCorpo');

  const buscar = async (pagina) => {
    const r = await api('fornecedoresMubi', { pagina });
    if (!r.ok) throw new Error(r.error || 'O Mubisys não respondeu');
    return r;
  };

  let todos = [], paginas = 1, total = 0;
  try {
    if (_mubiCache) { todos = _mubiCache.todos; paginas = _mubiCache.paginas; total = _mubiCache.total; }
    else {
      let p = 1;
      for (;;) {
        corpo.innerHTML = '<div class="aviso info">Trazendo do Mubisys — página ' + p +
          (paginas > 1 ? ' de ' + paginas : '') + '…</div>';
        const r = await buscar(p);
        todos = todos.concat(r.fornecedores);
        paginas = r.paginas; total = r.total;
        if (!r.temMais) break;
        if (!fundo.isConnected) return;
        if (p >= 40) throw new Error('Importação excede 40 páginas. Nenhum fornecedor foi importado.');
        p += 1;
      }
      _mubiCache = { todos, paginas, total };
    }
  } catch (e) {
    corpo.innerHTML = '<div class="aviso ruim">' + esc(e.message) + '</div>';
    return;
  }

  const novos = todos.filter((f) => !duplicidadeFornecedor(f, jaTenho));
  const repetidos = todos.length - novos.length;

  const desenhar = () => {
    const busca = (document.getElementById('mubiBusca') || {}).value || '';
    const soAtivos = (document.getElementById('mubiSoAtivos') || {}).checked !== false;
    const chave = busca.trim().toLowerCase();
    const vendo = novos.filter((f) =>
      (!soAtivos || f.ativoNoErp) &&
      (!chave || (f.nome + ' ' + f.fantasia + ' ' + f.cnpj + ' ' + f.categorias).toLowerCase().includes(chave)));

    document.getElementById('mubiLista').innerHTML = vendo.length
      ? '<div class="tabela-rolagem" style="max-height:46vh"><table><thead><tr>' +
        '<th style="width:34px"></th><th>Fornecedor</th><th>CNPJ/CPF</th><th>Contato</th><th>Situação</th>' +
        '</tr></thead><tbody>' +
        vendo.map((f) =>
          '<tr><td><input type="checkbox" data-mubi="' + esc(f.idMubi) + '"' +
            '' + '></td>' +
          '<td><b>' + esc(f.nome) + '</b>' +
            (f.fantasia && f.fantasia !== f.nome ? '<div class="meta">' + esc(f.fantasia) + '</div>' : '') + '</td>' +
          '<td>' + esc(fmt.doc(f.cnpj) || '—') + '</td>' +
          '<td>' + esc(f.contato || '—') +
            (f.telefone ? '<div class="meta">' + esc(fmt.telefone(f.telefone)) + '</div>' : '') + '</td>' +
          '<td>' + (f.ativoNoErp ? '<span class="etiqueta et-valido">ativo</span>'
                                 : '<span class="etiqueta">inativo no ERP</span>') + '</td></tr>').join('') +
        '</tbody></table></div>'
      : '<p class="legenda">Nada com esse filtro.</p>';
    document.getElementById('mubiConta').textContent = vendo.length + ' na lista';
  };

  corpo.innerHTML =
    '<p class="legenda">' + total + ' cadastro(s) no Mubisys' +
      (repetidos ? ' · ' + repetidos + ' já está(ão) aqui (conferido por ID do ERP ou CNPJ)' : '') + '</p>' +
    '<div class="linha">' +
      '<div class="campo"><label>Procurar</label>' +
        '<input type="text" id="mubiBusca" placeholder="nome, CNPJ ou atividade"></div>' +
      '<div class="campo"><label>&nbsp;</label><label class="opcao">' +
        '<input type="checkbox" id="mubiSoAtivos" checked> Só os ativos no ERP</label></div>' +
    '</div>' +
    '<div class="barra-acoes" style="margin:6px 0">' +
      '<button class="btn pequeno" id="mubiTodos">Marcar os da lista</button>' +
      '<button class="btn pequeno" id="mubiNenhum">Desmarcar</button>' +
      '<span class="legenda" id="mubiConta" style="margin-left:auto"></span>' +
    '</div>' +
    '<div id="mubiLista"></div>' +
    '<div class="barra-acoes" style="margin-top:12px">' +
      '<button class="btn primario" id="mubiImportar">Trazer os marcados</button>' +
    '</div>';

  desenhar();
  document.getElementById('mubiBusca').addEventListener('input', desenhar);
  document.getElementById('mubiSoAtivos').addEventListener('change', desenhar);
  document.getElementById('mubiTodos').addEventListener('click', () =>
    corpo.querySelectorAll('[data-mubi]').forEach((x) => { x.checked = true; }));
  document.getElementById('mubiNenhum').addEventListener('click', () =>
    corpo.querySelectorAll('[data-mubi]').forEach((x) => { x.checked = false; }));

  document.getElementById('mubiImportar').addEventListener('click', () => {
    const ids = new Set(Array.from(corpo.querySelectorAll('[data-mubi]:checked')).map((x) => x.dataset.mubi));
    const escolhidos = novos.filter((f) => ids.has(f.idMubi) && !duplicidadeFornecedor(f, fornecedoresAtivos()));
    if (!escolhidos.length) { toast('Marque pelo menos um', 'ruim'); return; }
    const importados = new Set();
    for (const f of escolhidos) {
      const chave = f.cnpj || f.idMubi;
      if (!chave || importados.has(chave) || duplicidadeFornecedor(f, fornecedoresAtivos())) continue;
      importados.add(chave);
      salvar('forn', {
        nome: f.nome, cnpj: f.cnpj, ie: f.ie, contato: f.contato,
        telefone: f.telefone, email: f.email, endereco: f.endereco,
        categorias: f.categorias, ativo: true,
        // De onde veio, para não importar duas vezes o mesmo e para dar
        // caminho de volta ao ERP quando alguém desconfiar de um dado.
        origemMubi: f.idMubi
      });
    }
    fecharEste(fundo); render();
    toast(importados.size + ' fornecedor(es) trazido(s) do Mubisys', 'bom');
  });
}

/* ── Agenda de quem pede material ───────────────────────────────────────────
   As mesmas pessoas pedem material toda semana. Antes, avisar que o material
   chegou dependia de alguém lembrar (ou digitar) o número de novo a cada
   pedido — e quando a solicitação vinha sem telefone, o WhatsApp abria SEM
   destinatário e o aviso simplesmente não saía.

   Agora quem já pediu uma vez fica gravado: a próxima vez é um toque. Número
   digitado na hora funciona igual, e o app pergunta DEPOIS de enviar se quer
   guardar — perguntar antes atrasaria o aviso, que é o que importa. */
const equipe = () => lista('equipe')
  .filter((p) => p.ativo !== false)
  .sort((a, b) => String(a.nome || '').localeCompare(String(b.nome || '')));

const soDigitos = (t) => String(t || '').replace(/\D/g, '');

// O mesmo número escrito de duas formas (com e sem o DDI 55, com e sem máscara)
// não pode virar dois cadastros da mesma pessoa. Tira o 55 só quando o que
// sobra é um número brasileiro de 10 ou 11 dígitos — assim um número de fora,
// que também começa com dígitos quaisquer, nunca é picotado por engano.
const chaveTelefone = (t) => {
  const d = soDigitos(t);
  if (d.length > 11 && d.slice(0, 2) === '55') {
    const sem55 = d.slice(2);
    if (sem55.length === 10 || sem55.length === 11) return sem55;
  }
  return d;
};

const acharNaEquipe = (tel) => {
  const k = chaveTelefone(tel);
  return k ? equipe().find((p) => chaveTelefone(p.telefone) === k) || null : null;
};

// Guarda quem acabou de ser avisado. Se o número já está na agenda, só atualiza
// o nome e a data — nunca cria uma segunda linha da mesma pessoa.
function gravarNaEquipe(nome, telefone, funcao) {
  const jaTem = acharNaEquipe(telefone);
  salvar('equipe', Object.assign({}, jaTem || {}, {
    nome: String(nome || '').trim() || (jaTem && jaTem.nome) || 'Sem nome',
    telefone: chaveTelefone(telefone),
    funcao: String(funcao || '').trim() || (jaTem && jaTem.funcao) || '',
    ativo: true,
    ultimoAvisoEm: new Date().toISOString()
  }));
  return !jaTem;   // true = pessoa nova
}

/* Escolhe para quem vai o aviso, ABRE o WhatsApp e devolve o que foi escolhido
   ({ telefone, nome, digitado }) ou null se a pessoa fechar sem escolher.

   O window.open mora DENTRO do clique de propósito: depois de um `await` o
   navegador já não reconhece o gesto da pessoa e o bloqueador de pop-up come a
   janela do WhatsApp — o aviso simplesmente não sairia, sem erro nenhum.
   `sugestao` é o que o pedido já sabe: telefone e nome de quem solicitou. */
function escolherQuemAvisar(sugestao = {}, texto = '') {
  return new Promise((resolve) => {
    const telSug = soDigitos(sugestao.telefone);
    const daAgenda = equipe();
    const jaGravado = acharNaEquipe(telSug);

    const linhaPessoa = (p, marca) =>
      '<div class="arquivo-solto"><span class="ic">' + marca + '</span>' +
      '<div style="flex:1;min-width:0">' +
        '<div class="nome">' + esc(p.nome || 'Sem nome') + '</div>' +
        '<div class="meta">' + esc(fmt.telefone(p.telefone)) +
          (p.funcao ? ' · ' + esc(p.funcao) : '') + '</div>' +
      '</div>' +
      '<div class="acoes">' +
        '<button class="btn pequeno zap" data-avisar="' + esc(p.telefone) + '" ' +
          'data-nome="' + esc(p.nome || '') + '">Avisar</button>' +
        (p.id ? '<button class="btn pequeno" data-tirar="' + esc(p.id) + '" title="Tirar da lista">✕</button>' : '') +
      '</div></div>';

    const fundo = abrirModal({
      titulo: 'Avisar que o material chegou',
      aoFechar: () => resolve(null),
      corpo:
        (telSug && !jaGravado
          ? '<p class="legenda">Quem pediu:</p>' +
            linhaPessoa({ nome: sugestao.nome || 'Quem fez o pedido', telefone: telSug, funcao: sugestao.funcao }, '📋')
          : '') +
        (daAgenda.length
          ? '<p class="legenda" style="margin-top:12px">Quem pede material:</p>' +
            daAgenda.map((p) => linhaPessoa(p, chaveTelefone(p.telefone) === chaveTelefone(telSug) ? '📋' : '👤')).join('')
          : '<p class="legenda" style="margin-top:12px">Ninguém gravado ainda — o primeiro número que você usar aqui já pode ficar salvo.</p>') +

        '<div class="cartao" style="margin-top:14px"><h3>Outro número</h3>' +
          '<div class="linha">' +
            campo('Nome', entrada('nome', '', { placeholder: 'Quem vai receber o aviso' })) +
            campo('WhatsApp', entrada('telefone', '', { tipo: 'tel', inputmode: 'numeric', placeholder: '(38) 9 9999-9999' })) +
          '</div>' +
          '<div class="barra-acoes"><button class="btn zap" id="avisarNovo">Avisar este número</button></div>' +
        '</div>',
      acoes: [{ texto: 'Fechar', aoClicar: () => fecharModal() }]
    });

    // fecharSilencioso, NUNCA fecharEste: fecharEste dispara o aoFechar acima,
    // que resolveria a promessa com '' antes da escolha — e promessa só resolve
    // uma vez, então o clique da pessoa seria engolido em silêncio.
    fundo.querySelectorAll('[data-avisar]').forEach((b) => b.addEventListener('click', () => {
      window.open(linkWhats(b.dataset.avisar, texto), '_blank');
      fecharSilencioso(fundo);
      resolve({ telefone: b.dataset.avisar, nome: b.dataset.nome || '', digitado: false });
    }));

    fundo.querySelectorAll('[data-tirar]').forEach((b) => b.addEventListener('click', async () => {
      if (!await confirmar('Tirar esta pessoa da lista de quem pede material?', { perigo: true, ok: 'Tirar' })) return;
      const p = achar('equipe', b.dataset.tirar);
      if (p) salvar('equipe', Object.assign({}, p, { ativo: false }));
      fecharSilencioso(fundo);
      resolve(await escolherQuemAvisar(sugestao, texto));   // reabre já sem a pessoa tirada
    }));

    const bn = fundo.querySelector('#avisarNovo');
    if (bn) bn.addEventListener('click', () => {
      const d = lerCampos(fundo.querySelector('.corpo'));
      const tel = soDigitos(d.telefone);
      if (tel.length < 10) { toast('Digite o WhatsApp com DDD', 'ruim'); return; }
      window.open(linkWhats(tel, texto), '_blank');
      fecharSilencioso(fundo);
      resolve({ telefone: tel, nome: (d.nome || '').trim(), digitado: true });
    });
  });
}

// WhatsApp de chegada: pergunta para quem vai (agenda + o telefone que o pedido
// já conhece), manda, e só então oferece guardar o número novo.
async function avisarChegadaZap(o) {
  // A ordem guarda scIds (plural) — uma compra pode atender mais de uma
  // solicitação. Pega a primeira que ainda existe: é de quem veio o pedido.
  const sc = (o.scIds || []).map((x) => achar('sc', x)).find(Boolean) || null;
  const ultimo = (o.recebimentos || [])[Math.max(0, (o.recebimentos || []).length - 1)] || {};
  const sugestao = {
    telefone: (sc && sc.solicitante && sc.solicitante.telefone) || (sc && sc.os && sc.os.whatsapp) || (o.os && o.os.whatsapp) || '',
    nome: (sc && sc.solicitante && sc.solicitante.nome) || '',
    funcao: (sc && sc.solicitante && sc.solicitante.funcao) || ''
  };

  const texto = 'Olá! Material do pedido *' + (o.codigo || '') + '* chegou' +
    (o.situacao === 'parcial' ? ' (em parte)' : '') + '.\n' +
    ((ultimo.itens || []).length ? '📦 ' + ultimo.itens.map((i) => i.descricao + ': ' + fmt.numero(i.qtd)).join(', ') + '\n' : '') +
    (ultimo.transportadora ? '🚚 Veio pela *' + ultimo.transportadora + '*\n' : '') +
    (ultimo.nf ? '📄 NF ' + ultimo.nf + '\n' : '') +
    '\n_' + (((S.cfg || {}).empresa || {}).nomeCurto || 'Impresilk') + ' — Compras_';

  const escolha = await escolherQuemAvisar(sugestao, texto);
  if (!escolha) return;                    // fechou sem escolher: nada foi enviado

  // O aviso já saiu (o seletor abriu o WhatsApp no clique). Agora sim: guardar?
  if (escolha.digitado && !acharNaEquipe(escolha.telefone)) {
    const quem = escolha.nome || fmt.telefone(escolha.telefone);
    if (await confirmar('Gravar ' + quem + ' na lista de quem pede material? Da próxima vez é só um toque.',
        { titulo: 'Guardar o número', ok: 'Gravar' })) {
      gravarNaEquipe(escolha.nome, escolha.telefone, sugestao.funcao);
      render();
      toast('Guardado na lista de quem pede', 'bom');
    }
    return;
  }

  // Quem já estava na lista só tem a data do último aviso atualizada.
  const p = acharNaEquipe(escolha.telefone);
  if (p) salvar('equipe', Object.assign({}, p, { ultimoAvisoEm: new Date().toISOString() }));
}

// Cobrança de atraso: vai para o WhatsApp do fornecedor com o resumo do pedido
// e a data combinada — o texto já sai educado e completo.
async function cobrarAtrasoZap(o) {
  const tel = String(((o.fornecedor || {}).whatsapp) || ((o.fornecedor || {}).telefone) || '').replace(/\D/g, '');
  const dias = Math.max(1, Math.round((Date.now() - new Date(o.entregaPrevista + 'T12:00:00').getTime()) / 86400000));
  const texto = 'Olá! Sobre a ordem de compra *' + (o.codigo || '') + '* da ' +
    (((S.cfg || {}).empresa || {}).nomeCurto || 'Impresilk') + ':\n\n' +
    'A entrega estava combinada para *' + fmt.data(o.entregaPrevista) + '* e estamos há ' + dias + ' dia(s) sem receber.\n' +
    'Pode nos passar a previsão atualizada e a transportadora?\n\n' +
    ((o.itens || []).slice(0, 5).map((i) => '• ' + i.descricao + ' — ' + fmt.numero(i.qtd) + ' ' + (i.unid || '')).join('\n')) +
    ((o.itens || []).length > 5 ? '\n… e mais ' + ((o.itens || []).length - 5) + ' item(ns)' : '') +
    '\n\nObrigado!';
  const base = tel ? 'https://wa.me/' + (tel.length <= 11 ? '55' + tel : tel) : 'https://wa.me/';
  if (!await confirmarEnvioWhats(base + '?text=' + encodeURIComponent(texto))) return;
  const atual = achar('oc', o.id) || o;
  const n = Object.assign({}, atual);
  n.historico = historiar(atual, 'Envio da cobrança confirmado pelo operador (' + dias + ' dia(s) além do combinado)');
  salvar('oc', n);
}

async function avancarOC(o, destino) {
  o = achar('oc', o.id) || o;
  // Uma entrega física não desaparece ao cancelar o que falta entregar.
  if (destino === 'cancelada' && (o.recebimentos || []).length) destino = 'encerrar';
  if (destino === 'receber') return telaReceberOC(o);
  if (destino === 'avaliar') return avaliarFornecedor(o);
  if (destino === 'avisarChegada') return avisarChegadaZap(o);
  if (destino === 'cobrarAtraso') return cobrarAtrasoZap(o);
  if (destino === 'encerrar') {
    const m = await perguntar('O que ficou faltando e por quê?', {
      titulo: 'Encerrar saldo restante', multi: true, obrigatorio: true, ok: 'Manter o recebido e encerrar saldo'
    });
    if (!m) return;
    // Sem recebidoEm, a nota de pontualidade do fornecedor passava a ser medida
    // pela data da última mexida na ordem — que pode ser meses depois.
    const n = Object.assign({}, o, { _versaoBase: o.versao || 0, situacao: 'entregue', encerradaComFalta: m,
      recebidoEm: o.recebidoEm || new Date().toISOString() });
    delete n._operacao;
    n.historico = historiar(o, 'Encerrada mesmo com falta: ' + m);
    salvar('oc', n);
    // Só fecha a solicitação quando TODAS as ordens dela chegaram: um pedido
    // dividido em duas compras virava "atendida" na primeira entrega e o resto
    // do material sumia do radar.
    for (const sid of (o.scIds || [])) recalcularSC(sid, 'Compra ' + (o.codigo || '') + ' encerrada');
    render();
    return;
  }
  if (destino === 'cancelada') {
    const m = await perguntar('Por que está cancelando?', { titulo: 'Cancelar ordem', multi: true, obrigatorio: true, ok: 'Cancelar ordem' });
    if (!m) return;
    const n = Object.assign({}, o, { _versaoBase: o.versao || 0, situacao: 'cancelada', motivoCancelamento: m });
    delete n._operacao;
    n.historico = historiar(o, 'Cancelada: ' + m);
    salvar('oc', n);
    // Solicitação ligada volta para a fila — senão ficava presa em "em compra"
    // para sempre, com o material que parou a obra sem ninguém ver.
    for (const sid of (o.scIds || [])) recalcularSC(sid, 'Ordem ' + (o.codigo || '') + ' cancelada');
    render(); return;
  }
  const textos = {
    emitida: 'Ordem emitida',
    enviada: 'Enviada ao fornecedor',
    confirmada: 'Fornecedor confirmou o pedido (comprado)',
    transito: 'Material saiu para entrega'
  };
  const extra = {};
  if (destino === 'confirmada' && !o.entregaPrevista) {
    const d = await perguntarData('Data prevista de entrega', { titulo: 'Entrega prevista', pular: 'Confirmar sem previsão' });
    if (d === null) return;
    if (d) extra.entregaPrevista = d;
  }
  if (destino === 'transito') {
    const nf = await perguntar('Número da nota fiscal (opcional; deixe vazio se ainda não tiver)', { titulo: 'Confirmar saída para entrega', ok: 'Confirmar saída' });
    if (nf === null) return;
    if (nf) extra.nf = nf;
  }
  const n = Object.assign({}, o, extra, { _versaoBase: o.versao || 0, situacao: destino });
  delete n._operacao;
  n.historico = historiar(o, textos[destino] || destino);
  const salvo = salvar('oc', n);
  render();
  toast(salvo._pendente ? 'Alteração guardada; aguardando sincronização.' : (textos[destino] || 'Atualizado'), salvo._pendente ? 'info' : 'bom');
}

function normalizarData(s) {
  const t = String(s || '').trim();
  const br = t.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return br[3] + '-' + br[2] + '-' + br[1];
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  return '';
}

// Abrir o aplicativo apenas prepara a mensagem. O envio real depende do operador.
async function confirmarEnvioWhats(url) {
  const janela = window.open(url, '_blank');
  if (!janela) {
    toast('O navegador bloqueou o WhatsApp. Permita a abertura e tente novamente; nenhum envio foi registrado.', 'ruim');
    return false;
  }
  try { janela.opener = null; } catch { /* outro aplicativo pode assumir a janela */ }
  return confirmar('A mensagem foi preparada no WhatsApp. Envie por lá e confirme aqui somente depois de enviar. Abrir a janela não confirma o envio.', { titulo: 'Você enviou a mensagem?', ok: 'Confirmei o envio', cancelar: 'Ainda não enviei' });
}

async function enviarOCWhats(o, link) {
  const linhas = [
    '*' + ((S.cfg.empresa || {}).nomeCurto || 'Impresilk') + '* — Ordem de Compra *' + (o.codigo || '') + '*',
    'Destino: ' + (o.obra || ''),
    '',
    ...(o.itens || []).map((i, n) => (n + 1) + '. ' + i.descricao + ' — ' + fmt.numero(i.qtd) + ' ' + (i.unid || '')),
    '',
    'Valor total: ' + fmt.brl(o.totalLiquido),
    o.prazoEntrega ? 'Prazo de entrega: ' + o.prazoEntrega : '',
    o.condicaoPagamento ? 'Pagamento: ' + o.condicaoPagamento : '',
    o.localEntrega ? 'Entregar em: ' + o.localEntrega : '',
    '',
    'Pedido completo (PDF): ' + link,
    '',
    'Favor confirmar o recebimento deste pedido.'
  ].filter((x) => x !== '');
  if (!await confirmarEnvioWhats(linkWhats((o.fornecedor || {}).telefone, linhas.join('\n')))) return;
  const atual = achar('oc', o.id) || o;
  if (atual.situacao === 'emitida' || atual.situacao === 'rascunho') {
    const n = Object.assign({}, atual, { situacao: 'enviada' });
    n.historico = atual.situacao === 'rascunho'
      ? historiar(Object.assign({}, atual, { historico: historiar(atual, 'Ordem emitida') }), 'Envio pelo WhatsApp confirmado pelo operador')
      : historiar(atual, 'Envio pelo WhatsApp confirmado pelo operador');
    salvar('oc', n);
    render();
  }
}

function registrarCotacao(o) {
  abrirModal({
    titulo: 'Registrar cotação',
    corpo: '<div id="fCot">' +
      '<div class="linha">' +
        campo('Fornecedor', entrada('fornecedor', '')) +
        campo('Valor total (R$)', entrada('valor', '', { inputmode: 'decimal' })) +
      '</div>' +
      '<div class="linha">' +
        campo('Prazo de entrega', entrada('prazo', '')) +
        campo('Condição de pagamento', entrada('condicao', '')) +
      '</div>' +
      campo('Observação', entrada('motivo', '')) +
    '</div>',
    acoes: [
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Salvar cotação', classe: 'primario', aoClicar: (fundo) => {
        const d = lerCampos(fundo.querySelector('#fCot'));
        if (!d.fornecedor.trim()) { toast('Informe o fornecedor', 'ruim'); return; }
        const c = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          fornecedor: d.fornecedor.trim(), valor: numeroBR(d.valor), prazo: d.prazo,
          condicao: d.condicao, motivo: d.motivo, em: new Date().toISOString(), por: S.quem
        };
        const n = Object.assign({}, o, { cotacoes: [...(o.cotacoes || []), c] });
        n.historico = historiar(o, 'Cotação registrada: ' + c.fornecedor + ' — ' + fmt.brl(c.valor));
        salvar('oc', n); fecharEste(fundo); render();
      } }
    ]
  });
}

async function escolherCotacao(o, cid) {
  const c = (o.cotacoes || []).find((x) => x.id === cid);
  if (!c) return;
  const motivo = await perguntar('Por que escolher ' + c.fornecedor + '?', {
    titulo: 'Escolher cotação', valor: 'Melhor preço', ok: 'Escolher'
  });
  if (motivo === null) return;
  const cotacoes = (o.cotacoes || []).map((x) => Object.assign({}, x, { escolhido: x.id === cid, motivo: x.id === cid ? motivo : x.motivo }));
  const n = Object.assign({}, o, { cotacoes });
  n.historico = historiar(o, 'Cotação escolhida: ' + c.fornecedor + ' (' + motivo + ')');
  salvar('oc', n);
  render();
}

/* ══════════════════════════════════════════════════════════════════════════
   RECEBIMENTO NA OBRA
   ══════════════════════════════════════════════════════════════════════════ */
TELAS.recebimento = function (el) {
  const esperando = lista('oc').filter((o) => SIT_ESPERANDO.includes(o.situacao));
  const filtroRecebimento = S.filtroRecebimento || { busca: '', prazo: '' }; S.filtroRecebimento = filtroRecebimento;
  cabecalho('Recebimento na empresa', esperando.length + ' compra(s) para chegar', '');

  el.innerHTML =
    '<div class="aviso info">Confira o material com o caminhão ainda na empresa. Tire foto da nota e da carga: ' +
    'é a sua prova se faltar peça ou vier errado.</div>' +
    '<div class="filtros">' + campo('Buscar recebimento por ordem, fornecedor ou material', '<input id="recBusca" type="search" placeholder="Ex.: OC-0046, fornecedor, material" value="' + esc(filtroRecebimento.busca) + '">') + campo('Prazo de entrega', '<select id="recPrazo">' + [['','Todas as entregas'],['atrasadas','Atrasadas'],['hoje','Hoje'],['sem_previsao','Sem previsão']].map(([v,t]) => '<option value="' + v + '"' + (filtroRecebimento.prazo === v ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>') + '<button id="recLimparBusca" class="btn">Limpar filtros</button></div><p class="legenda" id="recContagem" role="status"></p>' +
    (esperando.length ? esperando.map((o) => {
      const d = o.entregaPrevista ? diasAte(o.entregaPrevista) : null;
      return '<div class="cartao" data-recebimento-oc="' + esc(o.id) + '">' +
        '<div class="barra-acoes" style="justify-content:space-between">' +
          '<div><h3 style="margin:0">' + esc(o.codigo || '—') + ' · ' + esc((o.fornecedor || {}).nome || '') + '</h3>' +
          '<div class="legenda">' + esc(o.obra || nomeObra(o.obraId)) + ' · ' + fmt.brl(o.totalLiquido) + '</div></div>' +
          '<div>' + etiqueta(o.situacao) +
            (d != null ? ' <span class="etiqueta ' + (d < 0 ? 'et-vencido' : d === 0 ? 'et-vencendo' : '') + '">' +
              (d < 0 ? (-d) + ' dia(s) de atraso' : d === 0 ? 'chega hoje' : 'em ' + d + ' dia(s)') + '</span>' : '') +
          '</div>' +
        '</div>' +
        // O que vem no caminhão, na cara do conferente: ele bate a carga sem
        // precisar abrir a ordem.
        '<table style="margin-top:8px"><tbody>' +
          (o.itens || []).map((i) => {
            const ja = jaRecebido(o, i.id);
            const falta = Math.max(0, (Number(i.qtd) || 0) - ja);
            return '<tr><td>' + esc(i.descricao) + '</td>' +
              '<td class="num"><b>' + fmt.numero(falta) + ' ' + esc(i.unid || '') + '</b>' +
              (ja ? '<div style="font-size:.78rem;color:var(--texto-fraco)">' + fmt.numero(ja) + ' já recebido</div>' : '') +
              '</td></tr>';
          }).join('') +
        '</tbody></table>' +
        '<div class="barra-acoes" style="margin-top:10px">' +
          '<button class="btn verde" data-receber="' + esc(o.id) + '">📦 Registrar recebimento</button>' +
          (podeVer('compras') ? '<button class="btn" data-abrir="' + esc(o.id) + '">Ver ordem</button>' : '') +
          ((o.fornecedor || {}).telefone ? '<button class="btn zap" data-cobrar="' + esc(o.id) + '">Cobrar entrega</button>' : '') +
        '</div>' +
      '</div>';
    }).join('')
      : '<div class="cartao">' + vazio('📭', 'Nada para receber', 'Quando uma compra for confirmada ela aparece aqui.') + '</div>');

  function filtrarRecebimento() {
    let quantidade = 0;
    el.querySelectorAll('[data-recebimento-oc]').forEach(c => {
      const o = esperando.find(x => x.id === c.dataset.recebimentoOc);
      const dias = o.entregaPrevista ? diasAte(o.entregaPrevista) : null;
      const noPrazo = !filtroRecebimento.prazo || (filtroRecebimento.prazo === 'hoje' && dias === 0) || (filtroRecebimento.prazo === 'atrasadas' && dias != null && dias < 0) || (filtroRecebimento.prazo === 'sem_previsao' && dias == null);
      c.hidden = !correspondeBuscaOC(o, filtroRecebimento.busca) || !noPrazo;
      if (!c.hidden) quantidade++;
    });
    el.querySelector('#recContagem').textContent = quantidade + ' de ' + esperando.length + ' recebimento(s)' + (!quantidade && esperando.length ? '. Ajuste ou limpe a busca.' : '.');
  }
  el.querySelector('#recBusca').oninput = e => { filtroRecebimento.busca = e.target.value; filtrarRecebimento(); };
  el.querySelector('#recPrazo').onchange = e => { filtroRecebimento.prazo = e.target.value; filtrarRecebimento(); };
  el.querySelector('#recLimparBusca').onclick = () => { filtroRecebimento.busca = ''; filtroRecebimento.prazo = ''; el.querySelector('#recBusca').value = ''; el.querySelector('#recPrazo').value = ''; filtrarRecebimento(); };
  filtrarRecebimento(); ligarRotulosRede(el);
  el.querySelectorAll('[data-receber]').forEach((b) => b.addEventListener('click', () => {
    const oc = achar('oc', b.dataset.receber);
    if (!oc) { toast('Esta ordem não existe mais — atualize a tela', 'ruim'); return; }
    telaReceberOC(oc);
  }));
  el.querySelectorAll('[data-abrir]').forEach((b) => b.addEventListener('click', () => irPara('compras/' + b.dataset.abrir)));
  el.querySelectorAll('[data-cobrar]').forEach((b) => b.addEventListener('click', () => {
    const o = achar('oc', b.dataset.cobrar);
    if (!o) { toast('Esta ordem não existe mais — atualize a tela', 'ruim'); return; }
    window.open(linkWhats((o.fornecedor || {}).telefone,
      'Olá! Sobre a ordem de compra ' + (o.codigo || '') + ' da ' + ((S.cfg.empresa || {}).nomeCurto || 'Impresilk') +
      ': poderia confirmar a data de entrega? Obrigado.'), '_blank');
  }));
};

// Quanto de cada item já foi recebido em entregas anteriores.
function jaRecebido(o, itemId) {
  return (o.recebimentos || []).reduce((s, r) => {
    const achado = (r.itens || []).find((i) => i.itemId === itemId);
    return s + ((achado && Number(achado.qtd)) || 0);
  }, 0);
}

function htmlItensRecebimento(o, apenasItemId) {
  return '<div class="recebimento-itens">' + (o.itens || []).map((i, indice) => {
    const ja = jaRecebido(o, i.id), falta = Math.max(0, (Number(i.qtd) || 0) - ja);
    if (apenasItemId != null && String(i.id) !== String(apenasItemId)) return '';
    const campoId = 'recQuantidade' + indice;
    return '<article class="recebimento-item"><div class="recebimento-descricao"><strong>' + esc(i.descricao) + '</strong>' +
      '<dl class="recebimento-saldos"><div><dt>Pedido</dt><dd>' + fmt.numero(i.qtd) + ' ' + esc(i.unid || '') + '</dd></div>' +
      '<div><dt>Já recebido</dt><dd>' + fmt.numero(ja) + '</dd></div>' +
      '<div><dt>Saldo</dt><dd>' + fmt.numero(falta) + ' ' + esc(i.unid || '') + '</dd></div></dl></div>' +
      '<div class="campo recebimento-quantidade"><label for="' + campoId + '">Chegou agora · ' + esc(i.unid || 'un') + '</label>' +
      '<input id="' + campoId + '" type="text" inputmode="decimal" data-rec="' + esc(i.id) + '" data-saldo="' + falta + '" value="" placeholder="0" aria-label="Chegou agora: ' + esc(i.descricao) + '"></div></article>';
  }).join('') + '</div>';
}

function telaReceberOC(o, apenasItemId) {
  if (!o) return;
  const fotos = [];
  let registrandoRecebimento = false;
  // Fotos que não subiram (obra sem sinal). Ficam marcadas na tela e o
  // recebimento avisa quantas faltam anexar.
  const fotosPendentes = [];
  // Quantas fotos ainda estão subindo. Confirmar no meio do upload gravava o
  // recebimento sem foto nenhuma — justamente a prova de que o material chegou.
  const enviandoFotos = { qtd: 0, get tem() { return this.qtd > 0; } };
  abrirModal({
    titulo: 'Recebimento — ' + (o.codigo || ''),
    largo: true,
    corpo:
      '<p class="legenda">Confira item por item. Se veio só uma parte, escreva o que chegou de verdade — o resto continua pendente.</p>' +
      '<div id="fRec">' +
        '<button type="button" class="btn" id="recPreencherSaldo">Preencher todo o saldo conferido</button>' +
        '<p class="legenda" id="recResumo" role="status">Nenhum item preenchido. Informe somente o que chegou.</p>' +
        htmlItensRecebimento(o, apenasItemId) +
        '<div id="recErro" class="aviso ruim" role="alert" hidden></div>' +
        '<div class="linha" style="margin-top:12px">' +
          campo('Nota fiscal nº', entrada('nf', o.nf || '')) +
          campo('Quem recebeu', entrada('por', S.quem)) +
          campo('Transportadora que entregou', seletor('transportadoraId', o.transportadoraId, opcoesRede('transp'), 'Ainda não informada')) +
        '</div>' +
        campo('Observação (avaria, falta, item trocado…)', areaTexto('obs', '')) +
        '<div class="campo"><label>Fotos da nota e da carga</label>' +
          '<input type="file" id="recFotos" accept="image/*" capture="environment" multiple>' +
          '<div class="miniaturas" id="recMini" style="margin-top:8px"></div>' +
          '<div class="progresso" id="recProg" style="display:none;margin-top:8px"><i></i></div></div>' +
      '</div>',
    acoes: [
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Confirmar recebimento', classe: 'verde', aoClicar: async (fundo) => {
        if (registrandoRecebimento) return;
        registrandoRecebimento = true;
        try {
        const d = lerCampos(fundo.querySelector('#fRec'));
        const recebidos = Array.from(fundo.querySelectorAll('[data-rec]')).map((inp) => {
          const item = (o.itens || []).find((x) => x.id === inp.dataset.rec) || {};
          return { itemId: inp.dataset.rec, descricao: item.descricao, unid: item.unid, qtd: numeroBR(inp.value) };
        }).filter((x) => x.qtd > 0);
        const invalidos = Array.from(fundo.querySelectorAll('[data-rec]')).filter(inp => inp.value.trim() && (!Number.isFinite(numeroBR(inp.value)) || numeroBR(inp.value) < 0));
        const erro = fundo.querySelector('#recErro');
        erro.hidden = true;
        if (invalidos.length) { erro.textContent = 'As quantidades não podem ser negativas ou inválidas.'; erro.hidden = false; invalidos[0].focus(); return; }
        if (!recebidos.length) { erro.textContent = 'Informe ao menos uma quantidade que chegou. Nenhum recebimento foi registrado.'; erro.hidden = false; fundo.querySelector('[data-rec]')?.focus(); return; }

        const base = achar('oc', o.id) || o;
        const excesso = [];
        for (const r of recebidos) {
          const item = (base.itens || []).find(i => i.id === r.itemId);
          if (!item || item.unid !== r.unid) {
            erro.textContent = 'O item mudou. Reabra a ordem antes de confirmar o recebimento.';
            erro.hidden = false; return;
          }
          const recebidoAntes = jaRecebido(base, r.itemId);
          if (recebidoAntes + r.qtd > item.qtd + 0.001) {
            r.excedenteConfirmado = { pedido: item.qtd, recebidoAntes };
            excesso.push(r.descricao + ': ' + fmt.numero(recebidoAntes + r.qtd) + ' de ' + fmt.numero(item.qtd));
          }
        }
        if (excesso.length && !await confirmar(excesso.join(' · ') +
          '. Chegou mais do que foi pedido. Confirma assim mesmo?', { titulo: 'Confere a quantidade', ok: 'Confirmar' })) return;

        if (enviandoFotos.tem) { toast('Espere as fotos terminarem de subir', 'ruim'); return; }

        const reg = {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          em: new Date().toISOString(), por: d.por || S.quem,
          itens: recebidos, transportadoraId: d.transportadoraId, nf: d.nf, obs: d.obs, fotos: fotos.slice(),
          // Foto que não subiu fica anotada aqui para ser anexada depois.
          fotosPendentes: fotosPendentes.length
        };
        const recebimentos = [...(base.recebimentos || []), reg];
        // Completo quando todo item bateu a quantidade pedida.
        const completo = (base.itens || []).every((i) => {
          const total = recebimentos.reduce((s, r) => s + (((r.itens || []).find((x) => x.itemId === i.id) || {}).qtd || 0), 0);
          return total + 0.001 >= (Number(i.qtd) || 0);
        });
        const cancelada = base.situacao === 'cancelada';
        const n = Object.assign({}, base, {
          _operacao: 'recebimento', recebimentos,
          // Compra cancelada enquanto o modal estava aberto continua cancelada:
          // a entrega fica registrada, mas quem decide o rumo é o escritório.
          situacao: cancelada ? 'cancelada' : (completo ? 'entregue' : 'parcial'),
          nf: d.nf || base.nf,
          recebidoEm: (completo && !cancelada) ? new Date().toISOString() : base.recebidoEm
        });
        n.historico = historiar(base, (completo ? 'Recebimento completo' : 'Recebimento parcial') +
          ' — ' + recebidos.map((r) => r.descricao + ': ' + fmt.numero(r.qtd)).join(', ') + (d.obs ? ' (' + d.obs + ')' : '') +
          (fotosPendentes.length ? ' · ' + fotosPendentes.length + ' foto(s) ainda não subiram' : ''));
        const salvo = salvar('oc', n);
        // Quem fecha a solicitação é o SERVIDOR (nucleo.mjs, ao juntar os
        // recebimentos dos dois aparelhos). Fazer isso aqui também era
        // redundante E era o que fazia o servidor recusar o pacote inteiro do
        // pessoal da empresa, levando o recebimento junto.
        fecharEste(fundo); render();
        const estadoGravacao = salvo._pendente ? 'Recebimento guardado; aguardando sincronização.' : (completo ? 'Recebimento completo registrado.' : 'Recebimento parcial registrado.');
        if (cancelada) toast('Atenção: esta compra foi CANCELADA no escritório. ' + estadoGravacao, 'ruim');
        else if (fotosPendentes.length) toast(estadoGravacao + ' ' + fotosPendentes.length +
          ' foto(s) não subiram — anexe quando a internet voltar', 'ruim');
        else toast(estadoGravacao, salvo._pendente ? 'info' : 'bom');
        } catch (e) {
          const erro = fundo.querySelector('#recErro'); erro.textContent = e.message || 'Não foi possível registrar. Os dados preenchidos foram preservados.'; erro.hidden = false;
        } finally { registrandoRecebimento = false; }
      } }
    ]
  });

  const raizRecebimento = document.getElementById('fRec');
  ligarRotulosRede(raizRecebimento);
  function resumirRecebimento() {
    const campos = Array.from(raizRecebimento.querySelectorAll('[data-rec]'));
    const preenchidos = campos.filter(c => numeroBR(c.value) > 0);
    const pendentes = campos.filter(c => numeroBR(c.value) < Number(c.dataset.saldo));
    document.getElementById('recResumo').textContent = preenchidos.length
      ? preenchidos.length + ' item(ns) informados agora · ' + pendentes.length + ' item(ns) ainda terão saldo. Confira antes de confirmar.'
      : 'Nenhum item preenchido. Informe somente o que chegou.';
  }
  raizRecebimento.querySelectorAll('[data-rec]').forEach(c => c.addEventListener('input', resumirRecebimento));
  document.getElementById('recPreencherSaldo').onclick = () => {
    raizRecebimento.querySelectorAll('[data-rec]').forEach(c => { c.value = String(Math.round(Number(c.dataset.saldo) * 1000) / 1000).replace('.', ','); });
    resumirRecebimento();
    raizRecebimento.querySelector('[data-rec]')?.focus();
  };

  // Fotos: sobem na hora, em partes, com barra de progresso.
  const campoFotos = document.getElementById('recFotos');
  const mini = document.getElementById('recMini');
  const prog = document.getElementById('recProg');
  campoFotos.addEventListener('change', async () => {
    for (const file of Array.from(campoFotos.files || [])) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(file);
      img.alt = 'Anexo: ' + (file.name || 'foto do recebimento');
      img.style.opacity = '.45';
      mini.appendChild(img);
      prog.style.display = '';
      enviandoFotos.qtd++;
      try {
        const menor = await encolherFoto(file);
        const meta = await enviarArquivo(menor, (p) => { prog.querySelector('i').style.width = (p * 100) + '%'; });
        fotos.push(meta.id);
        img.style.opacity = '1';
      } catch (e) {
        // Sem sinal a foto sumia da tela e o recebimento ia sem prova nenhuma.
        // Agora ela fica marcada e pode ser anexada depois, pela própria tela
        // de recebimento.
        fotosPendentes.push(file);
        img.style.opacity = '.35';
        img.style.outline = '2px solid var(--vermelho)';
        img.title = 'Não subiu — anexe de novo quando a internet voltar';
        toast('A foto não subiu (sem internet). Ela fica marcada para você anexar depois.', 'ruim');
      } finally {
        enviandoFotos.qtd--;
      }
    }
    prog.style.display = 'none';
    campoFotos.value = '';
  });
}

function anexarFotoRecebimento(ocId, recId) {
  const enviando = { qtd: 0 };
  const novas = [];
  abrirModal({
    titulo: 'Anexar foto ao recebimento',
    corpo: '<p class="legenda">Use quando a foto não subiu na empresa por falta de sinal. ' +
      'Ela entra neste mesmo recebimento — não precisa lançar a entrega de novo.</p>' +
      '<div class="campo"><label>Foto da nota ou da carga</label>' +
      '<input type="file" id="anexFoto" accept="image/*" multiple></div>' +
      '<div class="progresso" id="anexProg" style="display:none"><i></i></div>' +
      '<div class="miniaturas" id="anexMini"></div>',
    acoes: [
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Salvar', classe: 'primario', aoClicar: (fundo) => {
        if (enviando.qtd) { toast('Espere a foto terminar de subir', 'ruim'); return; }
        if (!novas.length) { toast('Escolha pelo menos uma foto', 'ruim'); return; }
        const base = achar('oc', ocId);
        if (!base) { toast('Ordem não encontrada', 'ruim'); return; }
        const recebimentos = (base.recebimentos || []).map((r) => {
          if (r.id !== recId) return r;
          const faltavam = Number(r.fotosPendentes) || 0;
          return Object.assign({}, r, {
            fotos: [...(r.fotos || []), ...novas],
            fotosPendentes: Math.max(0, faltavam - novas.length)
          });
        });
        const n = Object.assign({}, base, { _operacao: 'recebimento', recebimentos });
        n.historico = historiar(base, novas.length + ' foto(s) anexada(s) ao recebimento');
        salvar('oc', n);
        fecharEste(fundo); render();
        toast('Foto anexada', 'bom');
      } }
    ]
  });
  const campo = document.getElementById('anexFoto');
  const mini = document.getElementById('anexMini');
  const prog = document.getElementById('anexProg');
  campo.addEventListener('change', async () => {
    for (const file of Array.from(campo.files || [])) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(file);
      img.style.opacity = '.45';
      mini.appendChild(img);
      prog.style.display = '';
      enviando.qtd++;
      try {
        const menor = await encolherFoto(file);
        const meta = await enviarArquivo(menor, (p) => { prog.querySelector('i').style.width = (p * 100) + '%'; });
        novas.push(meta.id);
        img.style.opacity = '1';
      } catch (e) {
        img.remove();
        toast('Ainda sem internet para subir a foto: ' + e.message, 'ruim');
      } finally { enviando.qtd--; }
    }
    prog.style.display = 'none';
    campo.value = '';
  });
}

// Foto de celular vem com 5MB; 1600px de largura já dá pra ler nota fiscal.
function encolherFoto(file, maxLado = 1600, qualidade = 0.82) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(file.type)) return resolve(file);
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, maxLado / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * escala);
      c.height = Math.round(img.height * escala);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => {
        URL.revokeObjectURL(img.src);
        if (!b) return reject(new Error('falha ao processar'));
        b.name = (file.name || 'foto').replace(/\.\w+$/, '') + '.jpg';
        resolve(new File([b], b.name, { type: 'image/jpeg' }));
      }, 'image/jpeg', qualidade);
    };
    img.onerror = () => reject(new Error('imagem inválida'));
    img.src = URL.createObjectURL(file);
  });
}
/* ══════════════════════════════════════════════════════════════════════════
   FORNECEDORES
   ══════════════════════════════════════════════════════════════════════════ */
/* A agenda de quem vende para a Impresilk. A aba de mão de obra saiu com os
   módulos de construção — aqui todo mundo é fornecedor de material. */
let _abaForn = 'mat';

TELAS.fornecedores = function (el, args) {
  if (args[0]) return fichaFornecedor(el, args[0]);

  const fs = fornecedoresAtivos();
  const eq = equipe();
  const diretorio = _abaForn === 'mat' ? prepararDiretorioFornecedores(fs) : null;

  cabecalho(_abaForn === 'mat' ? 'Fornecedores' : 'Equipe solicitante',
    _abaForn === 'mat' ? 'Encontre quem fornece o material que você precisa.' : 'Contatos de quem pede material para a empresa.',
    _abaForn === 'mat'
      ? '<button class="btn primario" id="novoForn">+ Novo fornecedor</button>'
      : '<button class="btn primario" id="novaPessoa">+ Nova pessoa</button>');

  const ferramentas = '<details class="forn-ferramentas"><summary class="btn">Ferramentas <span aria-hidden="true">⌄</span></summary><div>' +
    (ehDirecao() ? '<button class="btn" id="trazerMubi">Importar fornecedores do Mubisys</button>' : '') +
    '<button class="btn" id="trazerProdutos">Atualizar matérias-primas do Mubisys</button>' +
    '</div></details>';
  el.innerHTML = navRede('fornecedores') +
    '<div class="forn-apoio">' +
      (_abaForn === 'mat' ? '<span class="forn-ordem">A–Z <span>Ordem alfabética</span></span><div>' +
        '<button class="btn" data-abaf="eq">Equipe solicitante (' + eq.length + ')</button>' + ferramentas + '</div>'
        : '<button class="btn" data-abaf="mat">← Voltar aos fornecedores</button>') +
    '</div>' +
    (_abaForn === 'mat' ? htmlDiretorioFornecedores(fs, diretorio) +
      (fs.length ? '<details class="cartao forn-desempenho"><summary>Desempenho e contatos · todos os fornecedores de A a Z</summary></details>' : '') : htmlEquipe(eq));
  ligarBuscaRede(el, diretorio);

  el.querySelectorAll('[data-abaf]').forEach((b) => b.addEventListener('click', () => {
    _abaForn = b.dataset.abaf;
    render();
  }));

  if (_abaForn === 'eq') {
    document.getElementById('novaPessoa').addEventListener('click', () => editarPessoaEquipe(null));
    ligarEquipe(el);
    return;
  }

  document.getElementById('novoForn').addEventListener('click', () => editarFornecedor(null));
  const bm = document.getElementById('trazerMubi');
  if (bm) bm.addEventListener('click', trazerFornecedoresDoMubi);
  const bp = document.getElementById('trazerProdutos');
  if (bp) bp.addEventListener('click', trazerProdutosDoMubi);
  const painel = el.querySelector('.forn-desempenho');
  if (painel) painel.addEventListener('toggle', () => {
    if (!painel.open || painel.querySelector('.forn-notas')) return;
    const notas = notasDeFornecedores(fs);
    painel.insertAdjacentHTML('beforeend', controlesFornecedores('Páginas do desempenho') +
      '<div class="forn-notas"></div>' + controlesFornecedores('Continuar pelo desempenho'));
    const tabela = painel.querySelector('.forn-notas');
    const mostrar = pagina => {
      tabela.innerHTML = htmlFornecedores(fs, notas, pagina);
      ligarDesempenhoFornecedores(tabela);
    };
    paginarFornecedores(painel, notas, mostrar);
    mostrar(notas.slice(0, FORNECEDORES_POR_PAGINA));
  });
};

function ligarDesempenhoFornecedores(el) {
  el.querySelectorAll('tr[data-ficha]').forEach((tr) => tr.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;   // Zap e Editar continuam valendo
    irPara('fornecedores/' + tr.dataset.ficha);
  }));
  el.querySelectorAll('[data-editar]').forEach((b) => b.addEventListener('click', () => editarFornecedor(b.dataset.editar)));
  el.querySelectorAll('[data-zap]').forEach((b) => b.addEventListener('click', () => {
    const f = achar('forn', b.dataset.zap);
    if (!f) { toast('Este fornecedor não existe mais — atualize a tela', 'ruim'); return; }
    window.open(linkWhats(f.telefone, 'Olá ' + (f.contato || '') + ', aqui é da ' +
      ((S.cfg.empresa || {}).nomeCurto || 'Impresilk') + '.'), '_blank');
  }));
}

function htmlFornecedores(todos, comNota = ordenarFornecedores(todos).map(f => ({f, ...notaFornecedor(f)})), pagina = comNota) {
  // Os totais são sempre globais. Apenas as linhas visíveis são montadas.
  const bons = comNota.filter((x) => !x.provisorio && x.nota != null && x.nota >= 8.5).length;
  const ruins = comNota.filter((x) => !x.provisorio && x.nota != null && x.nota < 5).length;

  return (comNota.some((x) => x.nota != null)
    ? '<div class="aviso info"><b>' + bons + ' preferencial(is)</b> e <b>' + ruins + ' para evitar</b>. ' +
      'Notas provisórias não entram nessas classificações. Quando há as duas fontes, a nota é 60% do que o sistema mediu (prazo de entrega, entrega completa, resposta a cotação) ' +
      'e 40% das estrelas que a equipe deu. Clique no fornecedor para ver de onde saiu cada ponto.</div>'
    : '<div class="aviso info">A nota aparece sozinha conforme as compras acontecem — ' +
      'e melhora quando a equipe avalia cada entrega.</div>') +
    '<div class="cartao">' +
    (comNota.length ?
      '<div class="tabela-rolagem"><table><thead><tr><th>Nome</th><th>Nota</th><th>Contato</th>' +
      '<th>Fornece</th><th class="num">Compras</th><th>No prazo</th><th></th></tr></thead><tbody>' +
      pagina.map(({ f, nota, desempenho, estrelas, provisorio }) =>
        '<tr class="clicavel" data-ficha="' + esc(f.id) + '"><td><b>' + esc(f.nome) + '</b>' +
          '<div style="font-size:.8rem;color:var(--texto-fraco)">' + esc(fmt.cnpj(f.cnpj)) + '</div></td>' +
          '<td>' + selo(nota, { provisorio }) +
            (estrelas != null ? '<div style="font-size:.8rem;color:var(--dourado)">' + estrelasDe(estrelas) + '</div>' : '') + '</td>' +
          '<td>' + esc(f.contato || '') + '<div style="font-size:.8rem;color:var(--texto-fraco)">' + esc(fmt.telefone(f.telefone)) + '</div></td>' +
          '<td>' + esc(f.categorias || '—') + '</td>' +
          '<td class="num">' + desempenho.compras +
            '<div style="font-size:.8rem;color:var(--texto-fraco)">' + fmt.brl(desempenho.totalComprado) + '</div></td>' +
          '<td>' + (desempenho.pontualidade == null ? '—'
            : fmt.numero(desempenho.pontualidade * 100, 0) + '%' +
              (desempenho.atrasoMedio ? '<div style="font-size:.78rem;color:var(--vermelho)">+' +
                fmt.numero(desempenho.atrasoMedio, 1) + 'd</div>' : '')) + '</td>' +
          '<td class="num">' + (f.telefone ? '<button class="btn pequeno zap" data-zap="' + esc(f.id) + '">Zap</button> ' : '') +
          '<button class="btn pequeno" data-editar="' + esc(f.id) + '">Editar</button></td></tr>').join('') +
      '</tbody></table></div>'
      : vazio('🏢', 'Nenhum fornecedor', 'Eles também entram sozinhos quando você cria uma ordem de compra.')) +
    '</div>';
}

function editarFornecedor(id) {
  const f = id ? achar('forn', id) : {};
  abrirModal({
    titulo: id ? 'Editar fornecedor' : 'Novo fornecedor',
    largo: true,
    corpo: '<div id="fForn">' +
      '<div class="linha">' +
        campo('Nome / razão social', entrada('nome', f.nome)) +
        campo('CNPJ', entrada('cnpj', f.cnpj, { inputmode: 'numeric' })) +
        campo('Inscrição estadual', entrada('ie', f.ie)) +
      '</div>' +
      '<div class="linha">' +
        campo('Contato', entrada('contato', f.contato)) +
        campo('WhatsApp', entrada('telefone', f.telefone, { tipo: 'tel' })) +
        campo('E-mail', entrada('email', f.email, { tipo: 'email' })) +
      '</div>' +
      '<div class="linha">' +
        campo('Endereço', entrada('endereco', f.endereco)) +
        campo('O que fornece', entrada('categorias', f.categorias, { placeholder: 'Ex.: vinil, lona, ACM, perfil de alumínio' })) +
      '</div>' +
      '<div class="linha">' +
        campo('Dados bancários', entrada('banco', f.banco)) +
        campo('Condição de pagamento habitual', entrada('condicao', f.condicao)) +
      '</div>' +
      campo('Observações', areaTexto('obs', f.obs)) +
    '</div>',
    acoes: [
      (id ? { texto: 'Apagar', classe: 'perigo', aoClicar: async () => {
        if (await confirmar('Apagar este fornecedor?', { perigo: true, ok: 'Apagar' })) {
          try { await api('apagar', { colecao: 'forn', id }); } catch (e) { toast('Não consegui apagar: ' + e.message, 'ruim'); return; }
          await puxar(); fecharModal(); render();
        }
      } } : null),
      { texto: 'Voltar', aoClicar: () => fecharModal() },
      { texto: 'Salvar', classe: 'primario', aoClicar: (fundo) => {
        const d = lerCampos(fundo.querySelector('#fForn'));
        if (!d.nome.trim()) { toast('Informe o nome', 'ruim'); return; }
        salvar('forn', Object.assign({}, f, d));
        fecharEste(fundo); render(); toast('Fornecedor salvo', 'bom');
      } }
    ].filter(Boolean)
  });
}
