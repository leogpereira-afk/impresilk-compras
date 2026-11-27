/* Solicitante de uma SC interna. O nome e o ID vêm da ficha do RH. */
const selecoesRH = new WeakMap();

function campoSolicitanteRH() {
  return '<div class="campo"><label for="sc-id-pessoa">Solicitante · ID do RH</label>' +
    '<div class="linha"><input type="text" id="sc-id-pessoa" inputmode="numeric" maxlength="6" ' +
    'pattern="[0-9]{6}" autocomplete="off" placeholder="6 dígitos" aria-describedby="sc-pessoa-confirmada">' +
    '<button type="button" class="btn pequeno" data-consultar-pessoa>Consultar</button></div>' +
    '<div class="dica" id="sc-pessoa-confirmada" role="status" aria-live="polite"></div></div>';
}

function ligarSolicitanteRH(form) {
  const campo = form.querySelector('#sc-id-pessoa');
  const aviso = form.querySelector('#sc-pessoa-confirmada');
  const botao = form.querySelector('[data-consultar-pessoa]');
  let rodada = 0;
  function pessoaAnterior(idPessoa) {
    // Somente o cache da sessão já autenticada. O servidor confere de novo
    // o ID ao sincronizar, mesmo que o pedido tenha sido iniciado sem rede.
    if (!idPessoa) return null;
    return lista('sc').map(sc => sc.solicitante).find(p => p?.idPessoa === idPessoa && p.nome);
  }
  function selecionar(pessoa, offline) {
    campo.value = pessoa.idPessoa;
    selecoesRH.set(form, { idPessoa: pessoa.idPessoa, nome: pessoa.nome });
    aviso.textContent = pessoa.nome + (offline ? ' · cadastro local, será conferido ao sincronizar.' : ' · confirmado no RH.');
  }
  async function consultar(proprio) {
    const atual = ++rodada;
    selecoesRH.delete(form);
    const idPessoa = campo.value.trim();
    if (!proprio && !/^\d{6}$/.test(idPessoa)) {
      aviso.textContent = 'Informe os seis dígitos do ID do RH.';
      return;
    }
    if (!navigator.onLine) {
      const conhecida = pessoaAnterior(idPessoa);
      if (conhecida) selecionar(conhecida, true);
      else aviso.textContent = 'Sem conexão com o RH. Para usar um ID novo, conecte o aparelho.';
      return;
    }
    aviso.textContent = 'Consultando o cadastro do RH…';
    try {
      const resposta = await api('buscarSolicitanteRH', proprio ? {} : { idPessoa });
      if (atual !== rodada || !form.isConnected) return;
      if (resposta?.pessoa) selecionar(resposta.pessoa, false);
      else aviso.textContent = proprio ? 'Informe o ID do RH de quem está solicitando.' : 'Nenhum colaborador ativo encontrado para esse ID.';
    } catch (e) {
      if (atual !== rodada || !form.isConnected) return;
      aviso.textContent = e.message || 'Falha ao consultar o RH. Tente novamente.';
    }
  }
  campo.addEventListener('input', () => {
    ++rodada;
    selecoesRH.delete(form);
    if (/^\d{6}$/.test(campo.value)) void consultar(false);
    else aviso.textContent = 'Informe os seis dígitos do ID do RH.';
  });
  campo.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); void consultar(false); }
  });
  botao.addEventListener('click', () => consultar(!campo.value.trim()));
  void consultar(true);
}

function solicitanteRHSelecionado(form) {
  const pessoa = selecoesRH.get(form);
  return pessoa && pessoa.idPessoa === form.querySelector('#sc-id-pessoa').value ? { ...pessoa } : null;
}
