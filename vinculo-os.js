/* A consulta usa o mesmo cadastro PCP da solicitação. A confirmação envia só
   o número escolhido e o número que a pessoa viu antes de editar. */
function podeVincularOS(tipo, registro) {
  if (!registro?.id || registro.apagadoEm || registro._pendente || !['sc','cot','oc'].includes(tipo)) return false;
  if (!['escritorio','direcao'].includes(S.perfil) || (typeof abaPodeEscrever === 'function' && !abaPodeEscrever())) return false;
  return tipo === 'sc' || !idsSolicitacoesVinculoOS(tipo,registro).length;
}

function montarVinculoOS(elemento, tipo, registro) {
  const numero = String(registro.os?.numero ?? '').trim();
  const cliente = registro.os?.cliente;
  const planilha = registro.planilhaCompras;
  elemento.innerHTML = '<div class="vinculo-os-ficha"><div><strong>' + (numero ? 'O.S. '+esc(numero) : 'Sem O.S. vinculada') + '</strong>' +
    (cliente ? '<span> · '+esc(cliente)+'</span>' : '') +
    (planilha ? '<small class="acomp-os-original">O.S. original da planilha · '+esc(planilha.osTexto || 'Em branco')+'</small>' : '') +
    '</div>'+(podeVincularOS(tipo,registro) ? '<button class="btn pequeno" type="button">'+(numero ? 'Alterar O.S.' : 'Vincular O.S.')+'</button>' : '')+'</div>';
  const botao = elemento.querySelector('button');
  if (botao) botao.onclick = () => abrirVinculoOS(tipo,registro);
}

function abrirVinculoOS(tipo, registro) {
  if (!podeVincularOS(tipo,registro)) return;
  const numeroAnterior = String(registro.os?.numero ?? '').trim() || null;
  const original = registro.planilhaCompras?.osTexto;
  // A referência da planilha pode conter duas O.S., texto livre ou estoque.
  const sugestao = numeroAnterior || (/^\d+$/.test(String(original ?? '').trim()) ? String(original).trim() : '');
  const nome = {sc:'Solicitação',cot:'Cotação',oc:'Ordem de compra'}[tipo];
  const titulo = numeroAnterior ? 'Alterar O.S.' : 'Vincular O.S.';
  const rota = location.hash;
  let conferida = null, salvando = false, conflito = false;
  const fundo = abrirModal({titulo,corpo:
    '<p><strong>'+nome+(registro.codigo ? ' '+esc(registro.codigo) : '')+'</strong></p>' +
    (numeroAnterior ? '<p>O.S. atual · '+esc(numeroAnterior)+(registro.os.cliente ? ' · '+esc(registro.os.cliente) : '')+'</p>' : '') +
    (original != null ? '<p class="acomp-os-original">O.S. original da planilha · '+esc(original || 'Em branco')+'</p>' : '') +
    '<form class="vinculo-os-busca"><label>Número da O.S. no PCP<input type="text" data-campo="osNumero" inputmode="numeric" autocomplete="off" value="'+esc(sugestao)+'"></label>' +
    '<button type="button" class="btn" data-buscar-os>Buscar O.S.</button></form>' +
    '<div role="status" aria-live="polite" data-resultado-os></div>' +
    '<p class="aviso ruim" role="alert" hidden></p><button type="button" class="btn" data-rever-os hidden>Rever vínculo atual</button>',
    acoes:[{texto:'Voltar',aoClicar:fecharEste},{texto:'Confirmar vínculo',classe:'primario',aoClicar:salvar}]
  });
  const campo = fundo.querySelector('[data-campo=osNumero]'), buscar = fundo.querySelector('[data-buscar-os]');
  const confirmar = fundo.querySelector('footer .primario'), erro = fundo.querySelector('[role=alert]'), rever = fundo.querySelector('[data-rever-os]');
  confirmar.disabled = true;
  fundo.querySelector('form').onsubmit = e => { e.preventDefault(); if (!buscar.disabled) buscar.click(); };
  ligarBuscaOS(fundo,null,os => {
    conferida = os;
    confirmar.disabled = !conferida || salvando || conflito;
    if (!conflito) erro.hidden = true;
  });
  rever.onclick = async () => {
    rever.disabled = true;
    try {
      await puxar();
      if (!fundo.isConnected || location.hash !== rota) return;
      const atualizado = achar(tipo,registro.id);
      if (S.erroSync && String(atualizado?.os?.numero ?? '').trim() === (numeroAnterior || '')) {
        erro.textContent = 'Falha ao atualizar o vínculo. '+S.erroSync;
        return;
      }
      fecharEste(fundo);
      render();
      if (podeVincularOS(tipo,atualizado)) abrirVinculoOS(tipo,atualizado);
    } finally { rever.disabled = false; }
  };
  async function salvar() {
    if (salvando || conflito || !conferida || !fundo.isConnected || !podeVincularOS(tipo,registro)) return;
    const numero = String(conferida.numero);
    if (campo.value.trim() !== numero) return;
    salvando = confirmar.disabled = campo.disabled = buscar.disabled = true;
    confirmar.textContent = 'Salvando…';
    erro.hidden = true;
    try {
      const resposta = await api('vincularOSAcompanhamento',{tipo,id:registro.id,numero,numeroAnterior});
      if (!resposta?.ok || resposta.id !== registro.id || resposta.tipo !== tipo || String(resposta.os?.numero) !== numero) {
        throw new Error('O servidor não confirmou o vínculo da O.S.');
      }
      await puxar();
      if (fundo.isConnected) fecharEste(fundo);
      if (location.hash === rota && !document.querySelector('.fundo-modal')) render();
      const atual = achar(tipo,registro.id);
      if (String(atual?.os?.numero ?? '') === numero) toast('Vínculo com a O.S. '+numero+' salvo.','bom');
      else toast('O servidor confirmou a O.S. '+numero+'. Atualize os dados para conferir o vínculo atual.','info');
    } catch (e) {
      if (!fundo.isConnected) return;
      conflito = e.status === 409;
      erro.hidden = false;
      erro.textContent = e.message || 'Falha ao salvar o vínculo da O.S.';
      rever.hidden = !conflito;
    } finally {
      salvando = false;
      confirmar.textContent = 'Confirmar vínculo';
      confirmar.disabled = !conferida || conflito;
      campo.disabled = buscar.disabled = conflito;
    }
  }
}
