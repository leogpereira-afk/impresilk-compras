/* O acompanhamento projeta as solicitações e os movimentos de Compras. */
const colunasAcompanhamento = ['Carimbo de data/hora', 'O.S.', 'Solicitante', 'Descritivo do Material e Quantidade', 'Setor', 'STATUS'];
const statusPlanilhaCompras = ['ORÇANDO', 'COMPRADO', 'PARCIALMENTE RECEBIDO', 'RECEBIDO', 'CANCELADO'];
const horaAcompanhamento = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
const quantidadeAcompanhamento = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 12 });

function dataAcompanhamento(valor) {
  if (!valor) return '';
  const data = new Date(valor);
  return Number.isFinite(data.getTime()) ? horaAcompanhamento.format(data).replace(',', '') : '';
}

function descritivoAcompanhamento(item) {
  const quantidade = item.qtd !== undefined && item.qtd !== null && String(item.qtd).trim() !== '' && Number.isFinite(Number(item.qtd))
    ? quantidadeAcompanhamento.format(Number(item.qtd)) : '';
  return [[quantidade, item.unid].filter(Boolean).join(' '), item.descricao].filter(Boolean).join(' · ');
}

function movimentosAcompanhamento() {
  const ordensPorSolicitacao = new Map(), ordensPorId = new Map();
  for (const ordem of lista('oc')) {
    if (ordem.situacao === 'cancelada') continue;
    ordensPorId.set(String(ordem.id),ordem);
    const solicitacoes = new Set([...(ordem.scIds || []), ...(ordem.itens || []).map(item => item.origemScId)].filter(Boolean).map(String));
    for (const id of solicitacoes) {
      if (!ordensPorSolicitacao.has(id)) ordensPorSolicitacao.set(id, []);
      ordensPorSolicitacao.get(id).push(ordem);
    }
  }
  const emCotacao = new Set(), cotacoesAbertas = new Set();
  for (const cotacao of lista('cot')) {
    if (cotacao.situacao !== 'aberta') continue;
    cotacoesAbertas.add(String(cotacao.id));
    for (const id of [...(cotacao.scIds || []), ...(cotacao.itens || []).map(item => item.origemScId)]) {
      if (id) emCotacao.add(String(id));
    }
  }
  return { ordensPorSolicitacao, ordensPorId, emCotacao, cotacoesAbertas };
}

function situacaoAcompanhamento(sc, movimentos) {
  if (sc.situacao === 'cancelada') return { status: 'CANCELADO' };
  if (sc.situacao === 'recusada') return { status: '', aviso: 'Solicitação recusada' };
  const ordens = new Set(movimentos.ordensPorSolicitacao.get(String(sc.id)));
  for (const id of sc.ocIds || []) {
    const ordem = movimentos.ordensPorId.get(String(id));
    if (ordem) ordens.add(ordem);
  }
  const saldos = (sc.itens || []).map(item => {
    const pedido = Math.max(0, Number(item.qtd) || 0);
    const totais = historicoItemSC(sc, item, ordens).reduce((soma, movimento) => ({
      comprado: soma.comprado + movimento.comprado, recebido: soma.recebido + movimento.recebido
    }), { comprado: 0, recebido: 0 });
    return { pedido, ...totais, faltaComprar: pedido - totais.comprado, faltaReceber: pedido - totais.recebido };
  });
  // Uma quantidade ausente no histórico impede dar toda a solicitação por atendida.
  const todosQuantificados = saldos.length > 0 && saldos.every(linha => linha.pedido > 0);
  if (todosQuantificados && saldos.every(linha => linha.recebido > 0 && linha.faltaReceber <= 0.001)) return { status: 'RECEBIDO' };
  const comprouTudo = todosQuantificados && saldos.every(linha => linha.comprado > 0 && linha.faltaComprar <= 0.001);
  const aviso = !comprouTudo && saldos.some(linha => linha.comprado > 0) ? 'Compra parcial · ver itens' : '';
  if (saldos.some(linha => linha.recebido > 0)) return { status: 'PARCIALMENTE RECEBIDO', aviso };
  if (comprouTudo) return { status: 'COMPRADO' };
  if (movimentos.emCotacao.has(String(sc.id)) || (sc.cotIds || []).some(id => movimentos.cotacoesAbertas.has(String(id)))) return { status: 'ORÇANDO', aviso };
  // O perfil de produção lê o estado da solicitação, mas não recebe as cotações no snapshot.
  if (S.perfil === 'obra' && ['em_cotacao', 'cotacao'].includes(sc.situacao)) return { status: 'ORÇANDO', aviso };
  return { status: '', aviso };
}

function linhasAcompanhamento() {
  const movimentos = movimentosAcompanhamento();
  return lista('sc').map(sc => {
    const materiais = (sc.itens || []).map(descritivoAcompanhamento);
    const numero = String(sc.os?.numero ?? '');
    const pessoa = typeof sc.solicitante === 'string' ? sc.solicitante : sc.solicitante?.nome || '';
    return {
      sc, data: dataAcompanhamento(sc.criadoEm), numero, pessoa, materiais,
      setor: sc.setor || '', ...situacaoAcompanhamento(sc, movimentos),
      busca: chaveNome([sc.codigo, numero, pessoa, sc.solicitante?.idPessoa, ...materiais].filter(Boolean).join(' '))
    };
  });
}

function opcoesFiltroAcompanhamento(todas, selecionada) {
  return todas.map(([valor, nome]) => '<option value="' + esc(valor) + '"' + (selecionada === valor ? ' selected' : '') + '>' + esc(nome) + '</option>').join('');
}

function registroAcompanhamento(linha, indice, abertas) {
  const { sc, numero, pessoa, data, materiais, setor, status } = linha;
  const idDetalhes = 'acomp-itens-' + indice, aberto = abertas.has(String(sc.id));
  const descricao = sc.codigo || data || 'solicitação';
  const detalhe = '#/solicitacoes/' + encodeURIComponent(sc.id);
  return '<tbody class="acomp-pedido" data-indice="' + indice + '"><tr>' +
    '<td><div class="acomp-data"><button type="button" class="acomp-expandir" aria-controls="' + idDetalhes + '" aria-expanded="' + aberto + '" aria-label="Itens de ' + esc(descricao) + '" title="Ver itens da solicitação"><span aria-hidden="true">›</span></button>' +
    '<a href="' + esc(detalhe) + '" aria-label="Abrir solicitação ' + esc(descricao) + '">' + esc(data || sc.codigo || 'Abrir solicitação') + '</a></div></td>' +
    '<td>' + esc(numero) + '</td><td>' + esc(pessoa) + '</td><td class="acomp-materiais">' + materiais.map(esc).join('\n') + '</td>' +
    '<td>' + esc(setor) + '</td><td>' + esc(status) + (linha.aviso ? '<small class="acomp-aviso">' + esc(linha.aviso) + '</small>' : '') + '</td></tr>' +
    '<tr class="acomp-detalhes"' + (aberto ? '' : ' hidden') + '><td colspan="6"><div id="' + idDetalhes + '"></div></td></tr></tbody>';
}

TELAS.acompanhamento = function (el) {
  const linhas = linhasAcompanhamento();
  const filtro = S.filtroAcompanhamento ||= { busca: '', setor: '', status: '', recentes: false };
  const abertas = S.acompanhamentoAberto ||= new Set();
  const setores = [...new Set(linhas.map(linha => linha.setor).filter(Boolean))].sort((a,b) => a.localeCompare(b,'pt-BR'));
  if (filtro.setor && !setores.includes(filtro.setor)) filtro.setor = '';
  const opcoesSetor = [['','Todos os setores'], ...setores.map(nome => [nome,nome])];
  const opcoesStatus = [['','Todos os status'], ...statusPlanilhaCompras.map(nome => [nome,nome]), ['__vazio','Sem status']];
  cabecalho('Acompanhamento de compras', 'Solicitações por O.S.', '<button type="button" class="btn primario" id="acomp-nova">+ Nova solicitação</button>');
  el.innerHTML = '<div class="acomp-conteudo"><div class="acomp-filtros">' +
    '<label>Buscar O.S., solicitante ou material<input type="search" id="acomp-busca" value="' + esc(filtro.busca) + '"></label>' +
    '<label>Setor<select id="acomp-setor">' + opcoesFiltroAcompanhamento(opcoesSetor,filtro.setor) + '</select></label>' +
    '<label>Status<select id="acomp-status">' + opcoesFiltroAcompanhamento(opcoesStatus,filtro.status) + '</select></label>' +
    '<button type="button" class="btn" id="acomp-limpar">Limpar filtros</button></div>' +
    '<p class="legenda" id="acomp-contagem" role="status"></p><div class="acomp-rolagem" tabindex="0" role="region" aria-label="Solicitações de compras">' +
    '<table class="acomp-tabela" aria-label="Acompanhamento de compras"><colgroup>' + '<col>'.repeat(6) + '</colgroup><thead><tr>' +
    '<th scope="col"><button type="button" class="acomp-ordenar" title="Inverter ordem cronológica">' + colunasAcompanhamento[0] + ' <span aria-hidden="true"></span></button></th>' +
    colunasAcompanhamento.slice(1).map(coluna => '<th scope="col">' + coluna + '</th>').join('') + '</tr></thead></table></div></div>';
  const tabela = el.querySelector('.acomp-tabela');
  const busca = el.querySelector('#acomp-busca'), setor = el.querySelector('#acomp-setor'), status = el.querySelector('#acomp-status');
  const ordenar = tabela.querySelector('.acomp-ordenar');
  let exibidas = [];
  function desenhar() {
    const termo = chaveNome(filtro.busca);
    exibidas = linhas.filter(linha => linha.busca.includes(termo) && (!filtro.setor || linha.setor === filtro.setor) &&
      (!filtro.status || (filtro.status === '__vazio' ? !linha.status : linha.status === filtro.status)));
    if (!filtro.recentes) exibidas.reverse(); // lista() já entrega a mais recente primeiro.
    ordenar.parentElement.setAttribute('aria-sort', filtro.recentes ? 'descending' : 'ascending');
    ordenar.querySelector('span').textContent = filtro.recentes ? '↓' : '↑';
    el.querySelector('#acomp-contagem').textContent = exibidas.length + ' de ' + linhas.length + ' solicitações';
    for (const corpo of Array.from(tabela.tBodies)) corpo.remove();
    tabela.insertAdjacentHTML('beforeend', exibidas.length ? exibidas.map((linha,indice) => registroAcompanhamento(linha,indice,abertas)).join('') :
      '<tbody><tr><td colspan="6" class="acomp-vazio">' + (linhas.length ? 'Nenhuma solicitação corresponde aos filtros.' : 'Nenhuma solicitação cadastrada.') + '</td></tr></tbody>');
    for (const corpo of tabela.querySelectorAll('tbody[data-indice]')) {
      const linha = exibidas[Number(corpo.dataset.indice)];
      if (abertas.has(String(linha.sc.id))) renderDetalhesCompraSC(corpo.querySelector('.acomp-detalhes div'), linha.sc);
    }
  }
  tabela.addEventListener('click', evento => {
    const botao = evento.target.closest('.acomp-expandir');
    if (!botao) return;
    const corpo = botao.closest('tbody'), linha = exibidas[Number(corpo.dataset.indice)];
    const detalhe = corpo.querySelector('.acomp-detalhes'), abrir = detalhe.hidden;
    detalhe.hidden = !abrir;
    botao.setAttribute('aria-expanded',String(abrir));
    if (abrir) {
      abertas.add(String(linha.sc.id));
      renderDetalhesCompraSC(detalhe.querySelector('div'),linha.sc);
    } else abertas.delete(String(linha.sc.id));
  });
  busca.oninput = () => { filtro.busca = busca.value; desenhar(); };
  setor.onchange = () => { filtro.setor = setor.value; desenhar(); };
  status.onchange = () => { filtro.status = status.value; desenhar(); };
  ordenar.onclick = () => { filtro.recentes = !filtro.recentes; desenhar(); };
  el.querySelector('#acomp-limpar').onclick = () => {
    filtro.busca = filtro.setor = filtro.status = busca.value = setor.value = status.value = '';
    desenhar();
  };
  document.getElementById('acomp-nova').onclick = novaSolicitacaoInterna;
  desenhar();
};
