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
    if (['cancelada','recusada','aprovada'].includes(cotacao.situacao)) continue;
    cotacoesAbertas.add(String(cotacao.id));
    for (const id of [...(cotacao.scIds || []), ...(cotacao.itens || []).map(item => item.origemScId)]) {
      if (id) emCotacao.add(String(id));
    }
  }
  return { ordensPorSolicitacao, ordensPorId, emCotacao, cotacoesAbertas };
}

function contextoPedidoAcompanhamento(sc, movimentos) {
  const ordens = new Set(movimentos.ordensPorSolicitacao.get(String(sc.id)));
  for (const id of sc.ocIds || []) {
    const ordem = movimentos.ordensPorId.get(String(id));
    if (ordem) ordens.add(ordem);
  }
  const emCotacao = movimentos.emCotacao.has(String(sc.id)) || (sc.cotIds || []).some(id => movimentos.cotacoesAbertas.has(String(id))) ||
    (S.perfil === 'obra' && !sc.planilhaCompras && ['em_cotacao','cotacao'].includes(sc.situacao));
  const vinculadas = [...ordens].filter(o => ordemDaSolicitacao(sc,o));
  return {ordens:vinculadas, emCotacao, movimentada:emCotacao || vinculadas.length > 0};
}

function situacaoAcompanhamento(sc, contexto) {
  if (sc.situacao === 'cancelada') return { status: 'CANCELADO' };
  if (sc.situacao === 'recusada') return { status: '', aviso: 'Solicitação recusada' };
  const ordens = contexto.ordens;
  const saldos = (sc.itens || []).map(item => {
    const pedido = Math.max(0, Number(item.qtd) || 0);
    const totais = historicoItemSC(sc, item, ordens).reduce((soma, movimento) => ({
      comprado: soma.comprado + movimento.comprado, recebido: soma.recebido + movimento.recebido
    }), { comprado: totalRecebidoSemOrdem(sc,item.id), recebido: totalRecebidoSemOrdem(sc,item.id) });
    return { pedido, ...totais, faltaComprar: pedido - totais.comprado, faltaReceber: pedido - totais.recebido };
  });
  // Uma quantidade ausente no histórico impede dar toda a solicitação por atendida.
  const todosQuantificados = saldos.length > 0 && saldos.every(linha => linha.pedido > 0);
  if (todosQuantificados && saldos.every(linha => linha.recebido > 0 && linha.faltaReceber <= 0.001)) return { status: 'RECEBIDO' };
  const comprouTudo = todosQuantificados && saldos.every(linha => linha.comprado > 0 && linha.faltaComprar <= 0.001);
  const aviso = !comprouTudo && saldos.some(linha => linha.comprado > 0) ? 'Compra parcial · ver itens' : '';
  if (saldos.some(linha => linha.recebido > 0)) return { status: 'PARCIALMENTE RECEBIDO', aviso };
  if (comprouTudo) return { status: 'COMPRADO' };
  if (contexto.emCotacao) return { status: 'ORÇANDO', aviso };
  return { status: '', aviso };
}

function linhasAcompanhamento() {
  const movimentos = movimentosAcompanhamento();
  return lista('sc').map(sc => {
    const fonte = sc.planilhaCompras;
    const materiais = fonte ? [String(fonte.materialTexto ?? '')] : (sc.itens || []).map(descritivoAcompanhamento);
    const numeroVinculado = String(sc.os?.numero ?? '').trim();
    const numero = numeroVinculado || String(fonte?.osTexto ?? '');
    const pessoa = fonte?.solicitanteTexto ?? (typeof sc.solicitante === 'string' ? sc.solicitante : sc.solicitante?.nome || '');
    const contexto = contextoPedidoAcompanhamento(sc,movimentos);
    const atual = situacaoAcompanhamento(sc, contexto);
    const usarFonte = fonte && !contexto.movimentada && (sc.origem === 'planilha de compras' || !['recusada','cancelada'].includes(sc.situacao));
    const automatico = usarFonte ? String(fonte.status ?? '') : atual.status;
    const conferencia = sc.conferenciaAcompanhamento;
    const temManual = (sc.itens || []).some(item => totalRecebidoSemOrdem(sc,item.id) > 0);
    const status = temManual ? atual.status : (conferencia?.status ?? automatico);
    return {
      sc, automatico, temManual, ordens:contexto.ordens, movimentada:contexto.movimentada, data: fonte?.carimboTexto ?? dataAcompanhamento(sc.criadoEm), numero, numeroVinculado, pessoa, materiais,
      mes: dataEntregaLocal(sc.criadoEm).slice(0,7), arquivada: !!sc.arquivadoAcompanhamento,
      setor: fonte?.setorTexto ?? sc.setor ?? '', status,
      aviso: temManual && contexto.emCotacao && status === 'RECEBIDO' ? 'Cotação em aberto · confira antes de arquivar' : (usarFonte ? '' : atual.aviso),
      finalizada: ['RECEBIDO','CANCELADO'].includes(status) && !(temManual && contexto.emCotacao) && (
        (!contexto.movimentada && sc.situacao !== 'recusada') || ['RECEBIDO','CANCELADO'].includes(automatico)
      ),
      busca: chaveNome([sc.codigo, numero, fonte?.osTexto, sc.os?.cliente, pessoa, sc.solicitante?.idPessoa, ...materiais].filter(Boolean).join(' '))
    };
  });
}

function opcoesFiltroAcompanhamento(todas, selecionada) {
  return todas.map(([valor, nome]) => '<option value="' + esc(valor) + '"' + (selecionada === valor ? ' selected' : '') + '>' + esc(nome) + '</option>').join('');
}

const coresStatusAcompanhamento = new Map([
  ['ORÇANDO','orcando'],['COMPRADO','comprado'],['PARCIALMENTE RECEBIDO','parcial'],
  ['RECEBIDO','recebido'],['CANCELADO','cancelado']
]);

function seloStatusAcompanhamento(linha, editavel) {
  const texto = linha.status || 'Sem status';
  const classe = 'acomp-status acomp-status-' + (coresStatusAcompanhamento.get(linha.status) || 'vazio');
  if (!editavel) return '<span class="'+classe+'">'+esc(texto)+'</span>';
  return '<button type="button" class="acomp-editar-status" aria-label="Alterar status, '+esc(texto)+'"><span class="'+classe+'">'+esc(texto)+'</span><span class="acomp-acao-texto">Alterar status</span></button>';
}

function opcoesStatusDoPedido(linha) {
  const sc = linha.sc;
  if (sc.situacao === 'recusada') return [];
  if (sc.origem !== 'planilha de compras' && sc.situacao === 'cancelada') return ['CANCELADO'];
  if (linha.temManual) return [linha.automatico];
  if (linha.automatico === 'RECEBIDO') return ['RECEBIDO'];
  return ['',...statusPlanilhaCompras];
}

function editarStatusAcompanhamento(linha) {
  const sc = linha.sc;
  if (linha.arquivada || sc._pendente || !['direcao','escritorio'].includes(S.perfil)) return;
  const fonte = sc.planilhaCompras;
  const conferencia = sc.conferenciaAcompanhamento;
  const opcoes = opcoesStatusDoPedido(linha).map(nome => [nome,nome || 'Sem status']);
  let salvando = false;
  let conflito = false;
  async function salvarStatus(fundo, novo) {
    if (salvando || conflito) return;
    const erro = fundo.querySelector('[role=alert]');
    erro.hidden = true;
    salvando = true;
    const gravacoes = [...fundo.querySelectorAll('footer button')].slice(1);
    for (const b of gravacoes) b.disabled = true;
    try {
      if (novo !== null && ['PARCIALMENTE RECEBIDO','RECEBIDO','CANCELADO'].includes(novo) &&
          linha.movimentada && linha.automatico !== novo) {
        erro.hidden = false;
        erro.textContent = novo !== 'CANCELADO'
          ? 'Para atualizar o recebimento, registre a quantidade que chegou na ordem de compra vinculada.'
          : 'Para cancelar, confira a ordem de compra ou a cotação vinculada.';
        fundo.querySelector('[data-origens-status]').hidden = false;
        return;
      }
      if (novo !== null && ['RECEBIDO','CANCELADO'].includes(novo)) {
        const pergunta = novo === 'RECEBIDO' ? 'Você conferiu o recebimento de todos os materiais deste pedido?' : 'Você conferiu o cancelamento deste pedido?';
        if (!await confirmar(pergunta,{titulo:'Conferir status do pedido',ok:'Confirmar '+novo.toLowerCase()})) return;
      }
      if (!fundo.isConnected) return;
      const r = await api('alterarStatusAcompanhamento',{id:sc.id,status:novo,statusAnterior:conferencia?.status ?? null});
      if (!r?.ok) throw new Error('O servidor não confirmou a alteração.');
      await puxar();
      if (fundo.isConnected) fecharEste(fundo);
      if (typeof rotaAtual !== 'function' || rotaAtual().tela === 'acompanhamento') render();
      toast(novo === null ? 'Status automático restaurado.' : 'Status salvo.','bom');
    } catch (e) {
      if (!fundo.isConnected) return;
      conflito = e.status === 409;
      erro.hidden = false; erro.textContent = e.message || 'Falha ao atualizar o status do pedido.';
      if (conflito) fundo.querySelector('[data-rever-status]').hidden = false;
    } finally {
      salvando = false;
      for (const b of gravacoes) b.disabled = conflito;
    }
  }
  const acoes = [{texto:'Voltar',aoClicar:fecharEste}];
  if (conferencia) acoes.push({texto:linha.movimentada || !fonte ? 'Voltar ao automático' : 'Voltar ao original',aoClicar:f => salvarStatus(f,null)});
  if (opcoes.length) acoes.push({texto:'Salvar status',classe:'primario',aoClicar:f => salvarStatus(f,f.querySelector('select').value)});
  const movimentos = movimentosAcompanhamento();
  const contexto = contextoPedidoAcompanhamento(sc, movimentos);
  const acoesOrigens = contexto.ordens.map(ordem => {
    const disponivel = !['rascunho','cancelada','entregue'].includes(ordem.situacao) &&
      (ordem.itens || []).some(item => Math.max(0, (Number(item.qtd) || 0) - jaRecebido(ordem,item.id)) > 0);
    return '<div class="barra-acoes">' + (disponivel
      ? '<button type="button" class="btn primario" data-receber-ordem="' + esc(ordem.id) + '">Registrar recebimento · ' + esc(ordem.codigo || 'ordem') + '</button>'
      : '') + '<a class="btn" href="#/compras/' + encodeURIComponent(ordem.id) + '">Abrir ' + esc(ordem.codigo || 'ordem') + '</a></div>';
  }).join('');
  const cotacoes = lista('cot').filter(c => movimentos.cotacoesAbertas.has(String(c.id)) &&
    ((sc.cotIds || []).includes(c.id) || (c.scIds || []).includes(sc.id) || (c.itens || []).some(i => i.origemScId === sc.id)));
  const acoesCotacoes = cotacoes.map(c => '<a class="btn" href="#/cotacoes/' + encodeURIComponent(c.id) + '">Abrir ' + esc(c.codigo || 'cotação') + '</a>').join('');
  const fundo = abrirModal({titulo:'Alterar status do pedido',corpo:
    '<p>'+esc(sc.codigo || linha.data)+(linha.numero ? ' · O.S. '+esc(linha.numero) : '')+'</p>'+
    (opcoes.length ? '<label class="acomp-selecao-status">Status no acompanhamento<select>'+opcoesFiltroAcompanhamento(opcoes,linha.status)+'</select></label>' : '<p>Solicitação recusada.</p>')+
    (fonte ? '<p>Status original da planilha · '+esc(fonte.status || 'Sem status')+'</p>' : '')+
    (linha.movimentada || !fonte ? '<p>Status pelo fluxo de compras · '+esc(linha.automatico || 'Sem status')+'</p>' : '')+
    (conferencia ? '<p>Última alteração · '+esc(dataAcompanhamento(conferencia.em))+' · '+esc(conferencia.por || '')+'</p>' : '')+
    '<p class="legenda">Quantidades e saldos vêm das ordens e dos recebimentos registrados, inclusive os manuais sem ordem.</p>'+
    '<p class="aviso ruim" role="alert" hidden></p><div data-origens-status hidden>' + acoesOrigens + acoesCotacoes + '</div>' +
    '<button type="button" class="btn" data-rever-status hidden>Rever status atual</button>',acoes});
  const seletorStatus = fundo.querySelector('select');
  if (seletorStatus) seletorStatus.addEventListener('change', () => {
    const precisaConferir = linha.movimentada && seletorStatus.value !== linha.automatico &&
      ['PARCIALMENTE RECEBIDO','RECEBIDO','CANCELADO'].includes(seletorStatus.value);
    fundo.querySelector('[data-origens-status]').hidden = !precisaConferir;
  });
  fundo.querySelectorAll('[data-receber-ordem]').forEach(botao => {
    botao.onclick = () => {
      const ordem = achar('oc', botao.dataset.receberOrdem);
      if (!ordem || ordem.apagadoEm || ['rascunho','cancelada','entregue'].includes(ordem.situacao)) {
        toast('A ordem mudou. Atualize para conferir.', 'ruim'); return;
      }
      fecharEste(fundo);
      telaReceberOC(ordem);
    };
  });
  fundo.querySelectorAll('[data-origens-status] a').forEach(link => link.addEventListener('click', () => fecharEste(fundo)));
  const rever = fundo.querySelector('[data-rever-status]');
  rever.onclick = async () => {
    rever.disabled = true;
    try {
      await puxar();
      if (!fundo.isConnected) return;
      fecharEste(fundo);
      if (typeof rotaAtual === 'function' && rotaAtual().tela !== 'acompanhamento') return;
      render();
      const atual = linhasAcompanhamento().find(linha => linha.sc.id === sc.id);
      if (atual) editarStatusAcompanhamento(atual);
    } finally { rever.disabled = false; }
  };
}

function editarRecebimentoSemOrdem(linha, item) {
  const sc = linha.sc;
  const anterior = totalRecebidoSemOrdem(sc,item.id);
  const movimentos = historicoItemSC(sc,item,linha.ordens || []);
  const comprometido = movimentos.reduce((n,m) => n + m.comprado + m.reservado,0);
  const limite = Math.max(0,Number(item.qtd) - comprometido);
  let salvando = false, ultimoValor = null, operacaoId = '';
  const fundo = abrirModal({titulo:'Recebimento manual · sem ordem',corpo:
    '<p><strong>'+esc(item.descricao || 'Material')+'</strong></p>'+
    '<p class="legenda">Informe o total já recebido sem ordem para este material. Para corrigir uma marcação, informe o novo total; use zero para desmarcar.</p>'+
    '<p>Quantidade solicitada: '+esc(quantidadeAcompanhamento.format(Number(item.qtd)))+' '+esc(item.unid || '')+
      ' · Limite sem ordem: '+esc(quantidadeAcompanhamento.format(limite))+' '+esc(item.unid || '')+'</p>'+
    '<label class="acomp-selecao-status">Total recebido sem ordem <input type="text" inputmode="decimal" data-recebido-sem-ordem value="'+
      esc(anterior ? String(anterior).replace('.',',') : '')+'" placeholder="Ex.: 1,5"></label>'+
    '<p class="aviso ruim" role="alert" hidden></p><button type="button" class="btn" data-atualizar-sem-ordem hidden>Atualizar dados</button>',
    acoes:[{texto:'Voltar',aoClicar:fecharEste},{texto:'Salvar recebimento',classe:'primario',aoClicar:async f => {
      if (salvando) return;
      const erro = f.querySelector('[role=alert]'), campo = f.querySelector('[data-recebido-sem-ordem]');
      const texto = campo.value.trim();
      if (!/^\d+(?:[.,]\d{1,12})?$/.test(texto)) { erro.hidden=false; erro.textContent='Informe uma quantidade válida, como 1 ou 1,5.'; return; }
      const valor = numeroBR(texto);
      if (!Number.isFinite(valor) || valor > limite + 0.001) { erro.hidden=false; erro.textContent='A quantidade ultrapassa o saldo disponível sem ordem.'; return; }
      if (ultimoValor !== valor) { operacaoId=crypto.randomUUID(); ultimoValor=valor; }
      erro.hidden=true; salvando=true;
      const botao = [...f.querySelectorAll('footer button')].at(-1);
      if (botao) botao.disabled=true;
      try {
        const r = await api('registrarRecebimentoSemOrdem',{id:sc.id,itemId:item.id,
          itemBase:[item.id,Number(item.qtd),item.unid || '',item.materialId || '',item.descricao || ''],
          recebidoTotal:valor,recebidoAnterior:anterior,operacaoId});
        if (!r?.ok || r.registro?.id !== sc.id) throw new Error('O servidor não confirmou o recebimento.');
        const indice = S.reg.sc.findIndex(s => s.id === sc.id);
        if (indice >= 0) S.reg.sc[indice] = r.registro;
        if (typeof gravarCache === 'function') await gravarCache();
        await puxar();
        if (f.isConnected) fecharEste(f);
        if (typeof rotaAtual !== 'function' || rotaAtual().tela === 'acompanhamento') render();
        toast('Recebimento sem ordem salvo e sincronizado.','bom');
      } catch (e) {
        if (!f.isConnected) return;
        erro.hidden=false; erro.textContent=e.message || 'Não foi possível salvar. Confira a conexão.';
        if (e.status === 409) f.querySelector('[data-atualizar-sem-ordem]').hidden=false;
      } finally { salvando=false; if (botao) botao.disabled=false; }
    }}]});
  fundo.querySelector('[data-atualizar-sem-ordem]').onclick = async () => {
    await puxar();
    if (S.erroSync) { const erro=fundo.querySelector('[role=alert]'); erro.hidden=false; erro.textContent=S.erroSync; return; }
    if (fundo.isConnected) fecharEste(fundo);
    if (typeof rotaAtual !== 'function' || rotaAtual().tela === 'acompanhamento') render();
  };
}

function materiaisNaGradeAcompanhamento(linha) {
  const {sc, materiais} = linha;
  if (sc.origem === 'planilha de compras' || !(sc.itens || []).length) return materiais.map(esc).join('\n');
  return sc.itens.map(item => {
    const movimentos = historicoItemSC(sc, item, linha.ordens || []);
    const manual = totalRecebidoSemOrdem(sc,item.id);
    const recebido = movimentos.reduce((total,m) => total + m.recebido, manual);
    const pedido = Math.max(0, Number(item.qtd) || 0);
    const completo = pedido > 0 && recebido + 0.001 >= pedido;
    const qtd = n => quantidadeAcompanhamento.format(n);
    const estado = recebido > 0
      ? '<span class="acomp-material-estado'+(completo?' recebido':' parcial')+'">'+(completo?'✓ Recebido':'Recebido')+' · '+esc(qtd(recebido))+' / '+esc(qtd(pedido))+(manual > 0 ? ' · sem ordem: '+esc(qtd(manual)) : '')+'</span>'
      : '';
    const podeReceber = !linha.arquivada && !sc._pendente && podeVer('recebimento') && !completo &&
      (typeof abaPodeEscrever !== 'function' || abaPodeEscrever());
    const acoes = podeReceber ? movimentos.filter(m => SIT_ESPERANDO.includes(m.oc.situacao) &&
      m.linha.id != null && m.recebido + 0.001 < m.qtd).map(m =>
      '<button type="button" class="acomp-marcar-recebido" data-marcar-recebido="'+esc(m.oc.id)+'" data-item-origem="'+esc(item.id)+'" data-item-oc="'+esc(m.linha.id)+'">Marcar recebido'+
      (movimentos.length > 1 ? ' · '+esc(m.oc.codigo || 'ordem') : '')+'</button>').join('') : '';
    const comprometido = movimentos.reduce((total,m) => total + m.comprado + m.reservado,0);
    const podeManual = !linha.arquivada && !sc._pendente && ['direcao','escritorio'].includes(S.perfil) &&
      (typeof abaPodeEscrever !== 'function' || abaPodeEscrever()) && !['cancelada','recusada'].includes(sc.situacao) &&
      linha.status !== 'CANCELADO' && item.id != null && pedido > 0 &&
      (manual > 0 || (comprometido <= 0.001 && ['COMPRADO','PARCIALMENTE RECEBIDO'].includes(linha.status)));
    const acaoManual = podeManual ? '<button type="button" class="acomp-marcar-recebido" data-marcar-sem-ordem="'+esc(item.id)+'">'+
      (manual > 0 ? 'Ajustar sem ordem' : 'Marcar recebido · sem ordem')+'</button>' : '';
    return '<div class="acomp-material" data-item-acomp="'+esc(item.id)+'"><span>'+esc(descritivoAcompanhamento(item))+'</span>'+
      (estado || acoes || acaoManual ? '<span class="acomp-material-acoes">'+estado+acoes+acaoManual+'</span>' : '')+'</div>';
  }).join('\n');
}

function registroAcompanhamento(linha, indice, abertas, podeArquivar) {
  const { sc, numero, pessoa, data, materiais, setor, status } = linha;
  const idDetalhes = 'acomp-itens-' + indice, aberto = abertas.has(String(sc.id));
  const descricao = sc.codigo || data || 'solicitação';
  const detalhe = '#/solicitacoes/' + encodeURIComponent(sc.id);
  return '<tbody class="acomp-pedido" data-indice="' + indice + '"><tr>' +
    '<td><div class="acomp-data"><button type="button" class="acomp-expandir" aria-controls="' + idDetalhes + '" aria-expanded="' + aberto + '" aria-label="Itens de ' + esc(descricao) + '" title="Ver itens da solicitação"><span aria-hidden="true">›</span></button>' +
    (sc.origem === 'planilha de compras' ? '<span>'+esc(data)+'</span>' :
      '<a href="' + esc(detalhe) + '" aria-label="Abrir solicitação ' + esc(descricao) + '">' + esc(data || sc.codigo || 'Abrir solicitação') + '</a>') + '</div></td>' +
    '<td data-rotulo="O.S."><span class="acomp-numero-os">'+esc(numero)+'</span>' +
    (podeVincularOS('sc',sc) ? '<button type="button" class="acomp-vincular-os acomp-acao-texto">'+(linha.numeroVinculado ? 'Alterar O.S.' : 'Vincular O.S.')+'</button>' : '') +
    '</td><td data-rotulo="Solicitante">' + esc(pessoa) + '</td><td class="acomp-materiais" data-rotulo="Material e quantidade">' + materiaisNaGradeAcompanhamento(linha) + '</td>' +
    '<td data-rotulo="Setor">' + esc(setor) + '</td><td data-rotulo="Status">' + seloStatusAcompanhamento(linha, podeArquivar && !linha.arquivada && !sc._pendente) + (linha.aviso ? '<small class="acomp-aviso">' + esc(linha.aviso) + '</small>' : '') +
    (sc.planilhaCompras && String(sc.planilhaCompras.status || '') !== status ? '<small class="acomp-aviso">Na planilha · '+esc(sc.planilhaCompras.status || 'Em branco')+'</small>' : '') +
    (linha.arquivada && podeArquivar ? '<button type="button" class="btn pequeno acomp-restaurar">Restaurar</button>' : '') + '</td></tr>' +
    '<tr class="acomp-detalhes"' + (aberto ? '' : ' hidden') + '><td colspan="6"><div id="' + idDetalhes + '"></div></td></tr></tbody>';
}

TELAS.acompanhamento = function (el) {
  const linhas = linhasAcompanhamento();
  const filtro = S.filtroAcompanhamento ||= { busca: '', setor: '', status: '', recentes: false };
  const abertas = S.acompanhamentoAberto ||= new Set();
  const podeEditar = typeof abaPodeEscrever !== 'function' || abaPodeEscrever();
  const podeArquivar = ['direcao','escritorio'].includes(S.perfil) && podeEditar;
  const meses = [...new Set(linhas.map(l => l.mes).filter(Boolean))].sort().reverse();
  if (!meses.includes(filtro.mes)) filtro.mes = '';
  const formatoMes = new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'});
  const nomeMes = mes => formatoMes.format(new Date(mes+'-15T12:00:00Z'));
  const opcoesMes = [['','Todos os meses'],...meses.map(m => [m,nomeMes(m)])];
  const historicos = linhas.filter(linha => linha.arquivada).length;
  const setores = [...new Set(linhas.map(linha => linha.setor).filter(Boolean))].sort((a,b) => a.localeCompare(b,'pt-BR'));
  if (filtro.setor && !setores.includes(filtro.setor)) filtro.setor = '';
  const opcoesSetor = [['','Todos os setores'], ...setores.map(nome => [nome,nome])];
  const todosStatus = new Set([...statusPlanilhaCompras, ...linhas.map(l => l.status).filter(Boolean)]);
  const opcoesStatus = [['','Todos os status'], ...[...todosStatus].map(nome => [nome,nome]), ['__vazio','Sem status']];
  cabecalho('Acompanhamento de compras', 'Solicitações por O.S.', '<button type="button" class="btn primario" id="acomp-nova"'+(podeEditar?'':' disabled')+'>+ Nova solicitação</button>');
  el.innerHTML = '<div class="acomp-conteudo"><nav class="cot-etapas acomp-abas" aria-label="Situação no acompanhamento">' +
    '<button type="button" class="cot-chip" data-arquivo="ativos">Ativos <b>'+(linhas.length-historicos)+'</b></button>'+
    '<button type="button" class="cot-chip" data-arquivo="arquivados">Arquivados <b>'+historicos+'</b></button></nav><div class="acomp-filtros">' +
    '<label>Mês do pedido<select id="acomp-mes">' + opcoesFiltroAcompanhamento(opcoesMes,filtro.mes) + '</select></label>' +
    '<label>O.S., cliente, solicitante ou material<input type="search" id="acomp-busca" value="' + esc(filtro.busca) + '"></label>' +
    '<label>Vínculo de O.S.<select id="acomp-vinculo">'+opcoesFiltroAcompanhamento([['','Todos'],['com','Com O.S. vinculada'],['sem','Sem O.S. vinculada']],filtro.vinculo)+'</select></label>' +
    '<label>Setor<select id="acomp-setor">' + opcoesFiltroAcompanhamento(opcoesSetor,filtro.setor) + '</select></label>' +
    '<label>Status<select id="acomp-status">' + opcoesFiltroAcompanhamento(opcoesStatus,filtro.status) + '</select></label>' +
    '<button type="button" class="btn" id="acomp-limpar">Limpar filtros</button></div>' +
    '<div class="acomp-resumo"><p class="legenda" id="acomp-contagem" role="status"></p><button type="button" class="btn primario" id="acomp-nova-grade"'+(podeEditar?'':' disabled')+'>+ Adicionar demanda</button>' +
    (podeArquivar ? '<button type="button" class="btn" id="acomp-arquivar" hidden>Arquivar mês conferido</button>' : '')+'</div><div class="acomp-rolagem" tabindex="0" role="region" aria-label="Solicitações de compras">' +
    '<table class="acomp-tabela" aria-label="Acompanhamento de compras"><colgroup>' + '<col>'.repeat(6) + '</colgroup><thead><tr>' +
    '<th scope="col"><button type="button" class="acomp-ordenar" title="Inverter ordem cronológica">' + colunasAcompanhamento[0] + ' <span aria-hidden="true"></span></button></th>' +
    colunasAcompanhamento.slice(1).map(coluna => '<th scope="col">' + coluna + '</th>').join('') + '</tr></thead></table></div></div>';
  const tabela = el.querySelector('.acomp-tabela');
  const busca = el.querySelector('#acomp-busca'), setor = el.querySelector('#acomp-setor'), status = el.querySelector('#acomp-status');
  const mes = el.querySelector('#acomp-mes'), vinculo = el.querySelector('#acomp-vinculo');
  const abas = [...el.querySelectorAll('[data-arquivo]')];
  const arquivar = el.querySelector('#acomp-arquivar');
  const ordenar = tabela.querySelector('.acomp-ordenar');
  let operando = false;
  let exibidas = [];
  function desenhar() {
    const termo = chaveNome(filtro.busca);
    const emArquivo = filtro.area === 'arquivados';
    const secao = linhas.filter(linha => linha.arquivada === emArquivo);
    for (const aba of abas) aba.setAttribute('aria-pressed', String((aba.dataset.arquivo === 'arquivados') === emArquivo));
    if (arquivar) {
      arquivar.hidden = emArquivo || !filtro.mes;
      arquivar.disabled = operando || !secao.some(l => l.mes === filtro.mes && l.finalizada && !l.sc._pendente);
    }
    exibidas = secao.filter(linha => (!filtro.mes || linha.mes === filtro.mes) && linha.busca.includes(termo) && (!filtro.setor || linha.setor === filtro.setor) &&
      (!filtro.vinculo || (filtro.vinculo === 'com' ? !!linha.numeroVinculado : !linha.numeroVinculado)) &&
      (!filtro.status || (filtro.status === '__vazio' ? !linha.status : linha.status === filtro.status)));
    if (!filtro.recentes) exibidas.reverse(); // lista() já entrega a mais recente primeiro.
    ordenar.parentElement.setAttribute('aria-sort', filtro.recentes ? 'descending' : 'ascending');
    ordenar.querySelector('span').textContent = filtro.recentes ? '↓' : '↑';
    el.querySelector('#acomp-contagem').textContent = exibidas.length + ' de ' + secao.length + ' solicitações';
    for (const corpo of Array.from(tabela.tBodies)) corpo.remove();
    tabela.insertAdjacentHTML('beforeend', exibidas.length ? exibidas.map((linha,indice) => registroAcompanhamento(linha,indice,abertas,podeArquivar)).join('') :
      '<tbody><tr><td colspan="6" class="acomp-vazio">' + (secao.length ? 'Nenhuma solicitação corresponde aos filtros.' : emArquivo ? 'Nenhuma solicitação arquivada.' : 'Nenhuma solicitação ativa.') + '</td></tr></tbody>');
    for (const corpo of tabela.querySelectorAll('tbody[data-indice]')) {
      const linha = exibidas[Number(corpo.dataset.indice)];
      if (abertas.has(String(linha.sc.id))) renderDetalhesCompraSC(corpo.querySelector('.acomp-detalhes div'), linha.sc, linha);
    }
  }
  async function gravarArquivo(ids, restaurar, mesEscolhido) {
    if (operando || !podeArquivar || !ids.length) return;
    operando = true;
    const erros = [];
    let feitos = 0;
    let iniciado = false;
    try {
      if (!restaurar) {
        const pendentes = linhas.filter(l => !l.arquivada && l.mes === mesEscolhido && !ids.includes(l.sc.id)).length;
        const qtd = n => n === 1 ? '1 pedido' : n + ' pedidos';
        const confirmarMes = 'Você conferiu todos os pedidos de '+nomeMes(mesEscolhido)+'? ' + qtd(ids.length) +
          (ids.length === 1 ? ' recebido ou cancelado será arquivado.' : ' recebidos ou cancelados serão arquivados.') +
          (pendentes ? ' ' + qtd(pendentes) + (pendentes === 1 ? ' continuará em Ativos.' : ' continuarão em Ativos.') : '');
        if (!await confirmar(confirmarMes,{titulo:'Fechar '+nomeMes(mesEscolhido), ok:'Arquivar mês conferido'})) return;
      }
      if (!el.contains(tabela)) return;
      iniciado = true;
      if (arquivar) arquivar.disabled = true;
      for (const botao of tabela.querySelectorAll('.acomp-restaurar')) botao.disabled = true;
      if (restaurar) {
        const resposta = await api('restaurarAcompanhamento',{id:ids[0]});
        if (!resposta?.ok || resposta.id !== ids[0]) throw new Error('O servidor não confirmou a restauração.');
        feitos = 1;
      } else {
        for (let i = 0; i < ids.length; i += 25) {
          const resposta = await api('arquivarAcompanhamento',{mes:mesEscolhido,ids:ids.slice(i,i+25)});
          if (!resposta?.ok || !Array.isArray(resposta.arquivados) || !Array.isArray(resposta.recusados)) {
            throw new Error('O servidor não confirmou o arquivamento.');
          }
          feitos += resposta.arquivados.length;
          erros.push(...resposta.recusados.map(r => r.motivo || 'Situação alterada durante a conferência.'));
        }
      }
    } catch (e) {
      erros.push(e.message || 'Falha de conexão.');
    } finally {
      if (iniciado) await puxar();
      operando = false;
      if (el.contains(tabela)) TELAS.acompanhamento(el);
    }
    const mensagem = restaurar ? (feitos ? 'Pedido restaurado.' : 'Restauração pendente.') :
      feitos + ' de ' + ids.length + ' pedidos com arquivamento confirmado.';
    toast(mensagem + (erros.length ? ' '+[...new Set(erros)].join(' ') : ''), erros.length ? 'ruim' : 'bom');
  }

  for (const aba of abas) aba.onclick = () => { filtro.area = aba.dataset.arquivo; desenhar(); };
  mes.onchange = () => { filtro.mes = mes.value; desenhar(); };
  if (arquivar) arquivar.onclick = () => {
    const mesEscolhido = filtro.mes;
    if (!mesEscolhido || filtro.area === 'arquivados') return;
    const ids = linhas.filter(l => l.mes === mesEscolhido && !l.arquivada && l.finalizada && !l.sc._pendente).map(l => l.sc.id);
    return gravarArquivo(ids,false,mesEscolhido);
  };
  tabela.addEventListener('click', evento => {
    const manual = evento.target.closest('[data-marcar-sem-ordem]');
    if (manual) {
      const linha = exibidas[Number(manual.closest('tbody').dataset.indice)];
      const sc = achar('sc',linha.sc.id), item = (sc?.itens || []).find(i => String(i.id) === manual.dataset.marcarSemOrdem);
      if (!sc || !item || sc._pendente || sc.arquivadoAcompanhamento || !['direcao','escritorio'].includes(S.perfil) ||
          (typeof abaPodeEscrever === 'function' && !abaPodeEscrever())) { toast('O pedido mudou. Atualize para conferir.','ruim'); return; }
      editarRecebimentoSemOrdem({...linha,sc},item);
      return;
    }
    const marcar = evento.target.closest('[data-marcar-recebido]');
    if (marcar) {
      const linha = exibidas[Number(marcar.closest('tbody').dataset.indice)];
      const sc = achar('sc', linha.sc.id), ordem = achar('oc', marcar.dataset.marcarRecebido);
      const item = (sc?.itens || []).find(i => String(i.id) === marcar.dataset.itemOrigem);
      const movimento = item && ordem && historicoItemSC(sc,item,[ordem]).find(m =>
        String(m.linha.id) === marcar.dataset.itemOc && SIT_ESPERANDO.includes(ordem.situacao) && m.recebido + 0.001 < m.qtd);
      if (linha.arquivada || !sc || sc.arquivadoAcompanhamento || sc._pendente || !podeVer('recebimento') ||
          (typeof abaPodeEscrever === 'function' && !abaPodeEscrever()) || !movimento) {
        toast('O item ou a ordem mudou. Atualize para conferir.','ruim'); return;
      }
      telaReceberOC(ordem, movimento.linha.id);
      return;
    }
    const os = evento.target.closest('.acomp-vincular-os');
    if (os) {
      const linha = exibidas[Number(os.closest('tbody').dataset.indice)];
      abrirVinculoOS('sc',linha.sc);
      return;
    }
    const editar = evento.target.closest('.acomp-editar-status');
    if (editar) {
      editarStatusAcompanhamento(exibidas[Number(editar.closest('tbody').dataset.indice)]);
      return;
    }
    const restaurar = evento.target.closest('.acomp-restaurar');
    if (restaurar) {
      const linha = exibidas[Number(restaurar.closest('tbody').dataset.indice)];
      if (linha?.arquivada && !linha.sc._pendente) void gravarArquivo([linha.sc.id],true,linha.mes);
      return;
    }
    const botao = evento.target.closest('.acomp-expandir');
    if (!botao) return;
    const corpo = botao.closest('tbody'), linha = exibidas[Number(corpo.dataset.indice)];
    const detalhe = corpo.querySelector('.acomp-detalhes'), abrir = detalhe.hidden;
    detalhe.hidden = !abrir;
    botao.setAttribute('aria-expanded',String(abrir));
    if (abrir) {
      abertas.add(String(linha.sc.id));
      renderDetalhesCompraSC(detalhe.querySelector('div'),linha.sc,linha);
    } else abertas.delete(String(linha.sc.id));
  });
  busca.oninput = () => { filtro.busca = busca.value; desenhar(); };
  setor.onchange = () => { filtro.setor = setor.value; desenhar(); };
  vinculo.onchange = () => { filtro.vinculo = vinculo.value; desenhar(); };
  status.onchange = () => { filtro.status = status.value; desenhar(); };
  ordenar.onclick = () => { filtro.recentes = !filtro.recentes; desenhar(); };
  el.querySelector('#acomp-limpar').onclick = () => {
    filtro.vinculo = vinculo.value = filtro.mes = mes.value = filtro.busca = filtro.setor = filtro.status = busca.value = setor.value = status.value = '';
    desenhar();
  };
  document.getElementById('acomp-nova').onclick = novaSolicitacaoInterna;
  el.querySelector('#acomp-nova-grade').onclick = novaSolicitacaoInterna;
  desenhar();
};
