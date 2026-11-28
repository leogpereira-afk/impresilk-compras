/* Compras e entregas são eventos diferentes. A ligação é sempre entre os itens da SC e da OC. */
function historicoItemSC(sc, item, ordens) {
  if (sc.id == null || item.id == null) return [];
  const movimentos = [];
  for (const oc of ordens) {
    if (oc.apagadoEm || oc.situacao === 'cancelada') continue;
    for (const linha of oc.itens || []) {
      if (!vinculaItemOC(sc,item,oc,linha) || !unidadesCompativeisSaldo(linha.unid, item.unid)) continue;
      const qtd = Math.max(0, Number(linha.qtd) || 0);
      const entregas = (oc.recebimentos || []).flatMap(rec => {
        const qtdItem = (rec.itens || []).filter(i => linha.id != null && String(i.itemId) === String(linha.id)).reduce((n,i) => n + Math.max(0, Number(i.qtd) || 0), 0);
        return qtdItem ? [{rec, quantidade:qtdItem, dia:dataEntregaLocal(rec.em)}] : [];
      });
      const recebido = Math.min(qtd, entregas.reduce((n, r) => n + r.quantidade, 0));
      const confirmada = ['confirmada','transito','parcial','entregue'].includes(oc.situacao);
      const comprado = oc.situacao === 'entregue' ? recebido : confirmada ? qtd : recebido;
      movimentos.push({oc, linha, qtd, entregas, comprado, recebido, reservado:confirmada ? 0 : Math.max(0, qtd - recebido)});
    }
  }
  return movimentos;
}
function diasEntreCompra(inicio, fim) {
  if (!dataFreteValida(inicio) || !dataFreteValida(fim)) return null;
  return Math.round((Date.parse(fim+'T12:00:00Z') - Date.parse(inicio+'T12:00:00Z')) / 86400000);
}
function marcoEntregaItem(movimentos, pedido) {
  if (!(pedido > 0)) return '';
  // Uma entrega sem data pode ter completado o pedido antes dos eventos datados.
  if (movimentos.some(m => m.entregas.some(e => !dataFreteValida(e.dia)))) return '';
  const eventos = movimentos.flatMap(m => {
    let saldo = m.qtd;
    return [...m.entregas].sort((a,b) => a.dia.localeCompare(b.dia)).map(e => {
      const qtd = Math.min(saldo, e.quantidade); saldo -= qtd; return {dia:e.dia, qtd};
    });
  }).filter(e => e.qtd > 0).sort((a,b) => a.dia.localeCompare(b.dia));
  let soma = 0;
  for (const e of eventos) { soma += e.qtd; if (soma + 0.001 >= pedido) return e.dia; }
  return '';
}
function diasTextoCompra(n) {
  return n + (n === 1 ? ' dia' : ' dias');
}
function textoContadorSC(dia, hoje, tipo) {
  const n = tipo === 'prazo' ? diasEntreCompra(hoje,dia) : diasEntreCompra(dia,hoje);
  if (n == null) return 'Data indisponível';
  const dias = diasTextoCompra(Math.abs(n));
  if (tipo === 'prazo') return n === 0 ? 'Entrega prevista hoje' : n < 0 ? dias+' de atraso' : (n === 1 ? 'Falta ' : 'Faltam ')+dias+' para a entrega';
  if (tipo === 'ordem' && n >= 0) return n === 0 ? 'Ordem emitida hoje' : dias+' desde a emissão';
  return n === 0 ? 'Pedido hoje' : n < 0 ? 'Confira a data do pedido' : dias+' em aberto';
}
let timerContadorSC;
function atualizarContadoresSC() {
  clearTimeout(timerContadorSC);
  const campos = document.querySelectorAll('[data-dia-contador]');
  if (!campos.length) return;
  const hoje = dataEntregaLocal(new Date().toISOString());
  for (const c of campos) c.textContent = textoContadorSC(c.dataset.diaContador, hoje, c.dataset.tipoContador);
  timerContadorSC = setTimeout(atualizarContadoresSC, 60000);
}
function resumoPlanilhaCompraSC(sc, linha) {
  const fonte = sc.planilhaCompras;
  if (!fonte) return '';
  const conferida = sc.conferenciaAcompanhamento;
  const registrada = dataAcompanhamento(conferida?.em);
  const arquivo = sc.arquivadoAcompanhamento;
  const dia = dataEntregaLocal(sc.criadoEm);
  const emAberto = !arquivo && linha && !['RECEBIDO','CANCELADO'].includes(linha.status) && sc.situacao !== 'recusada';
  const contador = emAberto && dia ? '<span data-dia-contador="'+esc(dia)+'" data-tipo-contador="idade"></span>' : '';
  return '<section class="acomp-importacao"><h3>Pedido da planilha</h3><p class="acomp-material-original">' + esc(fonte.materialTexto ?? '') +
    '</p><p class="acomp-os-original">O.S. original da planilha · '+esc(fonte.osTexto || 'Em branco')+'</p><p>Status original · '+esc(fonte.status || 'Em branco')+'</p>'+(contador ? '<p>'+contador+'</p>' : '')+
    (conferida ? '<p>Última conferência · '+esc(conferida.status || 'Em branco')+(registrada ? ' · '+esc(registrada) : '')+(conferida.por ? ' · '+esc(conferida.por) : '')+'</p>' : '')+
    (arquivo ? '<p>Arquivado em '+esc(dataAcompanhamento(arquivo.em))+'</p>' : '')+
    (linha?.movimentada ? '<p>Situação nas ordens do Compras · '+esc(linha.automatico || 'Sem status')+'</p>' : '')+'</section>';
}

function renderDetalhesCompraSC(container, sc, linha) {
  const ordens = lista('oc');
  const criacaoLocal = sc.historico?.find(e => e.o_que === 'Solicitação criada no painel');
  const dia = dataEntregaLocal(criacaoLocal?.em) || dataEntregaLocal(sc.criadoEm);
  const encerrada = ['cancelada','recusada','atendida'].includes(sc.situacao);
  const historico = sc.origem === 'planilha de compras';
  const saldoHistorico = historico || (sc.planilhaCompras && ['COMPRADO','PARCIALMENTE RECEBIDO','RECEBIDO','CANCELADO'].includes(
    String(sc.conferenciaAcompanhamento?.status ?? sc.planilhaCompras.status ?? '').trim().toUpperCase()
  ));
  const podeComprar = podeVer('compras');
  const diaTexto = data => dataFreteValida(data) ? fmt.data(data) : 'Não informada';
  const transportadora = (id, nome) => nome || (id && achar('transp', id)?.nome) || 'Não informada';
  const contador = (data, tipo) => '<span data-dia-contador="'+esc(data)+'" data-tipo-contador="'+tipo+'"></span>';
  const estat = (nome, valor) => '<div><dt>'+nome+'</dt><dd>'+esc(valor)+'</dd></div>';
  const linhas = (sc.itens || []).map(item => {
    const etapas = historicoItemSC(sc,item,ordens);
    const manual = totalRecebidoSemOrdem(sc,item.id);
    if (saldoHistorico && !etapas.length && !manual) return '';
    const total = campo => etapas.reduce((n,m) => n+m[campo],0);
    const comprado = total('comprado') + manual, recebido = total('recebido') + manual, reservado = total('reservado');
    const solicitado = Number(item.qtd) || 0, falta = Math.max(0,solicitado-comprado);
    const q = n => fmt.numero(n, 12)+' '+(item.unid || '');
    const fim = marcoEntregaItem(etapas, solicitado);
    const duracao = diasEntreCompra(dia,fim);
    const idade = duracao != null && duracao >= 0 ? 'Recebido em '+diasTextoCompra(duracao) : encerrada || (solicitado > 0 && recebido >= solicitado) ? 'Encerrado' : contador(dia,'idade');
    const lotes = etapas.map(m => {
      const o = m.oc, pendente = o.situacao !== 'entregue' && m.recebido + 0.001 < m.qtd;
      const rota = '#/compras/'+encodeURIComponent(o.id);
      const codigo = esc(o.codigo || 'Ordem de compra');
      const estado = (SITUACOES[o.situacao] || {}).txt || o.situacao || '';
      const entregas = m.entregas.map(e => '<li>'+esc(q(e.quantidade))+' recebidos em '+esc(diaTexto(e.dia))+' · '+esc(transportadora(e.rec.transportadoraId,e.rec.transportadora))+'</li>').join('');
      const diasPrevistos = diasEntreCompra(o.dataEmissao,o.entregaPrevista);
      const prazoCombinado = diasPrevistos != null && diasPrevistos >= 0 ? ' ('+diasTextoCompra(diasPrevistos)+(diasPrevistos === 1 ? ' corrido)' : ' corridos)') : '';
      const recebidoDia = marcoEntregaItem([m],m.qtd);
      const duracaoLote = diasEntreCompra(o.dataEmissao,recebidoDia);
      const emissao = dataFreteValida(o.dataEmissao) && o.situacao !== 'rascunho';
      const relogioLote = pendente && emissao ? ' · '+contador(o.dataEmissao,'ordem') :
        duracaoLote != null && duracaoLote >= 0 ? ' · Entregue em '+diasTextoCompra(duracaoLote) : '';
      const prazo = dataFreteValida(o.entregaPrevista) ? ' · Prevista para '+esc(diaTexto(o.entregaPrevista))+prazoCombinado+(pendente && o.situacao !== 'rascunho' ? ' · '+contador(o.entregaPrevista,'prazo') : '') : ' · Sem previsão de entrega';
      const podeReceber = !sc.arquivadoAcompanhamento && SIT_ESPERANDO.includes(o.situacao) && pendente && m.linha.id != null && podeVer('recebimento');
      return '<section class="acomp-lote"><strong>'+(podeComprar?'<a href="'+esc(rota)+'">'+codigo+'</a>':codigo)+'</strong> · '+esc(estado)+' · '+esc(q(m.qtd))+'<div>Data da ordem: '+esc(diaTexto(o.dataEmissao))+relogioLote+' · Transportadora prevista: '+esc(transportadora(o.transportadoraId))+prazo+'</div>'+(o.prazoEntrega?'<div>Prazo informado: '+esc(o.prazoEntrega)+'</div>':'')+(entregas?'<ul>'+entregas+'</ul>':'')+(podeReceber?'<button type="button" class="btn pequeno" data-acomp-oc="'+esc(o.id)+'" data-acomp-receber="'+esc(m.linha.id)+'">Registrar recebimento deste item</button>':'')+'</section>';
    }).join('');
    const disponivel = Math.max(0,falta-reservado);
    const comprar = podeComprar && !saldoHistorico && !sc.arquivadoAcompanhamento && !encerrada && item.id != null && disponivel>0.001 ? '<a class="btn pequeno" href="#/compras/nova/'+encodeURIComponent(sc.id)+'/'+encodeURIComponent(item.id)+'">Comprar item · até '+esc(q(disponivel))+'</a>' : '';
    const saldos = saldoHistorico
      ? estat('Comprado em ordens do sistema',q(total('comprado')))+estat('Recebido nessas ordens',q(total('recebido')))+estat('A receber nessas ordens',q(Math.max(0,total('comprado')-total('recebido'))))
      : estat('Solicitado',q(solicitado))+estat('Comprado',q(comprado))+estat('A comprar',q(falta))+estat('Recebido',q(recebido))+estat('Comprado a receber',q(Math.max(0,comprado-recebido)));
    const ultimoManual = [...(sc.recebimentosSemOrdem || [])].reverse().find(e => e.itemId === item.id);
    const descricaoManual = ultimoManual ? '<section class="acomp-lote"><strong>Recebimento manual · sem ordem</strong> · '+esc(q(manual))+
      (ultimoManual.em ? ' · '+esc(dataAcompanhamento(ultimoManual.em)) : '')+(ultimoManual.por ? ' · '+esc(ultimoManual.por) : '')+'</section>' : '';
    return '<article class="acomp-item"><div class="acomp-item-topo"><h3>'+esc(item.descricao || 'Material sem descrição')+'</h3><span>'+
      (saldoHistorico && !fim ? '' : idade)+'</span></div><dl>'+saldos+'</dl>'+(reservado?'<p>'+esc(q(reservado))+' em ordem aguardando confirmação.</p>':'')+descricaoManual+lotes+comprar+'</article>';
  });
  container.innerHTML = '<div class="acomp-detalhes-itens"><p><strong>Pedido em '+esc(diaTexto(dia))+'</strong></p>'+
    resumoPlanilhaCompraSC(sc,linha)+(linhas.join('') || (sc.planilhaCompras ? '' : '<p>Sem itens registrados.</p>'))+'</div>';
  for (const b of container.querySelectorAll('[data-acomp-receber]')) b.onclick = () => {
    const ordem = achar('oc',b.dataset.acompOc);
    if (ordem && SIT_ESPERANDO.includes(ordem.situacao) && podeVer('recebimento')) telaReceberOC(ordem,b.dataset.acompReceber);
    else toast('Confira a situação atual da ordem.','info');
  };
  atualizarContadoresSC();
}
