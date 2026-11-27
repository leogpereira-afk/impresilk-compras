/* PDF da Ordem de Compra, no mesmo formato da planilha
   herdado do motor portado (cabeçalho, itens, impostos, cláusulas e assinaturas).

   Só usa Helvetica — fonte que o jsPDF já traz. Não registrar outra fonte sem
   registrar TODOS os estilos: setFont mantém o estilo atual e cai em Times
   silenciosamente quando o par nome+estilo não existe. */

const AZUL = [22, 51, 79]; // navy Impresilk
const CINZA = [95, 95, 95];
const CINZA_CLARO = [234, 234, 234];

let _logoCache = null;
function carregarLogo() {
  if (_logoCache) return Promise.resolve(_logoCache);
  return fetch('icons/logo-impresilk.png')
    .then((r) => {if(!r.ok)throw new Error('Logo indisponível');return r.blob();})
    .then((b) => new Promise((ok) => {
      const fr = new FileReader();
      fr.onload = () => { _logoCache = fr.result; ok(_logoCache); };
      fr.onerror = () => ok(null);
      fr.readAsDataURL(b);
    }))
    .catch(() => null);
}

const M = 10;            // margem em mm
const L = 210;           // largura A4
const UTIL = L - 2 * M;  // 190mm

/* A BIBLIOTECA DE PDF CHEGA SO QUANDO ALGUEM VAI GERAR UM PDF.
 *
 * O jsPDF tem 114 kB comprimidos e estava no <script> do index.html: TODO
 * mundo baixava, em toda visita, para abrir a tela de pedidos. Medido na rede,
 * era 52% de tudo o que a primeira tela pedia (114 de 218 kB) -- mais da
 * metade do carregamento para uma coisa que so acontece quando se clica em
 * "gerar PDF".
 *
 * Uma promessa so: chamadas simultaneas esperam o mesmo carregamento, e a
 * segunda vez em diante e instantanea (ja esta na memoria e no cache).
 */
let _jsPdfPronto = null;
function garantirJsPDF() {
  if (window.jspdf) return Promise.resolve();
  if (_jsPdfPronto) return _jsPdfPronto;
  _jsPdfPronto = new Promise((ok, falhou) => {
    const s = document.createElement('script');
    s.src = 'libs/jspdf.umd.min.js';
    s.onload = () => ok();
    s.onerror = () => {
      // Zera para a proxima tentativa poder tentar de novo: sem isto, uma
      // falha de rede momentanea deixaria o PDF quebrado ate recarregar a pagina.
      _jsPdfPronto = null;
      falhou(new Error('Nao consegui carregar o gerador de PDF. Verifique a conexao e tente de novo.'));
    };
    document.head.appendChild(s);
  });
  return _jsPdfPronto;
}

function novoDoc() {
  const { jsPDF } = window.jspdf;
  return new jsPDF({ unit: 'mm', format: 'a4', compress: true });
}

function cabecalhoPDF(doc, logo, cfg, titulo, codigo) {
  const emp = (cfg && cfg.empresa) || {};
  if (logo) { try { const p=doc.getImageProperties(logo),k=Math.min(38/p.width,15/p.height);doc.addImage(logo, 'PNG', M, 9, p.width*k, p.height*k); } catch { /* segue sem logo */ } }
  doc.setTextColor(...CINZA);
  doc.setFontSize(7.5);
  doc.setFont('helvetica', 'normal');
  const dados = [emp.nome, emp.cnpj ? 'CNPJ ' + fmt.cnpj(emp.cnpj) + (emp.ie ? ' · IE ' + emp.ie : '') : '',
    emp.endereco, [emp.telefone, emp.email].filter(Boolean).join(' · ')].filter(Boolean);
  dados.forEach((t, i) => doc.text(String(t), M + 42, 12.5 + i * 3.4));

  doc.setFillColor(...AZUL);
  doc.rect(M, 26, UTIL, 9, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(titulo, M + 3, 32.3);
  doc.setFontSize(10);
  doc.text(codigo || '', L - M - 3, 32.3, { align: 'right' });
  doc.setTextColor(20, 20, 20);
  return 40;
}

// Grade de campos rotulados (2, 3 ou 4 por linha).
// Valores longos continuam na página seguinte sem descartar endereço,
// condição ou dados bancários.
function blocoCampos(doc, y, campos, colunas = 3) {
  const larg = UTIL / colunas;
  const grupos = [];
  for (let i = 0; i < campos.length; i += colunas) grupos.push(campos.slice(i, i + colunas));

  let yy = y;
  for (const grupo of grupos) {
    doc.setFontSize(8.6);
    doc.setFont('helvetica', 'bold');
    const partes = grupo.map((c) =>
      doc.splitTextToSize(String(c[1] == null || c[1] === '' ? '—' : c[1]), larg - 4));
    const totalLinhas=Math.max(...partes.map(p=>p.length));
    let inicio=0;
    while(inicio<totalLinhas){
    if(yy>255){doc.addPage();yy=20;}
    const linhasPagina=Math.max(1,Math.floor((267-yy-5.2)/3.5));
    const fim=Math.min(totalLinhas,inicio+linhasPagina);
    const alturaLinha=5.2+(fim-inicio)*3.5;
    grupo.forEach((c, col) => {
      const x = M + col * larg;
      doc.setFontSize(6.6);
      doc.setTextColor(...CINZA);
      doc.setFont('helvetica', 'normal');
      doc.text(String(c[0]).toUpperCase(), x, yy);
      doc.setFontSize(8.6);
      doc.setTextColor(20, 20, 20);
      doc.setFont('helvetica', 'bold');
      const trecho=partes[col].slice(inicio,fim);if(trecho.length)doc.text(trecho, x, yy + 4);
    });
    yy += alturaLinha + 1.4;
    inicio=fim;
    }
  }
  doc.setDrawColor(...CINZA_CLARO);
  doc.line(M, yy - 1.5, L - M, yy - 1.5);
  return yy + 3;
}

function tituloSecao(doc, y, texto, aoQuebrar) {
  // Reserva o título e o começo de seu conteúdo. Campos anteriores podem
  // ocupar várias páginas, por isso o título não presume uma posição fixa.
  if (y + 24 > 272) { doc.addPage(); y = aoQuebrar ? aoQuebrar(doc) : 20; }
  doc.setFillColor(245, 246, 249);
  doc.rect(M, y - 4.2, UTIL, 6, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...AZUL);
  doc.text(texto.toUpperCase(), M + 2, y);
  doc.setTextColor(20, 20, 20);
  return y + 6;
}

// Tabela com quebra de página automática.
function tabela(doc, y, colunas, linhas, aoQuebrar) {
  const desenharCabecalho = (yy) => {
    doc.setFillColor(...AZUL);
    doc.rect(M, yy - 4.5, UTIL, 6.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    let x = M + 1.5;
    colunas.forEach((c) => {
      doc.text(c.titulo, c.alinha === 'right' ? x + c.largura - 3 : x, yy, { align: c.alinha === 'right' ? 'right' : 'left' });
      x += c.largura;
    });
    doc.setTextColor(20, 20, 20);
    return yy + 4.5;
  };

  if (y + 12 > 272) { doc.addPage(); y = aoQuebrar ? aoQuebrar(doc) : 20; }
  y = desenharCabecalho(y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  linhas.forEach((linha, idx) => {
    // Altura da linha = maior célula quebrada
    const partes = colunas.map((c, i) => doc.splitTextToSize(String(linha[i] == null ? '' : linha[i]), c.largura - 3));
    const totalLinhas = Math.max(...partes.map((p) => p.length));
    const alt = totalLinhas * 3.6 + 2.6;

    if (y + alt > 272) {
      doc.addPage();
      y = aoQuebrar ? aoQuebrar(doc) : 20;
      y = desenharCabecalho(y);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
    }
    let inicio = 0;
    while (inicio < totalLinhas) {
      let cabem = Math.floor((272 - y - 2.6) / 3.6);
      if (cabem < 1) {
        doc.addPage();
        y = desenharCabecalho(aoQuebrar ? aoQuebrar(doc) : 20);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
        cabem = Math.max(1, Math.floor((272 - y - 2.6) / 3.6));
      }
      const fim = Math.min(totalLinhas, inicio + cabem);
      const alturaTrecho = (fim - inicio) * 3.6 + 2.6;
      if (idx % 2 === 1) { doc.setFillColor(249, 250, 252); doc.rect(M, y - 3.2, UTIL, alturaTrecho, 'F'); }
      let x = M + 1.5;
      colunas.forEach((c, i) => {
        const alinhaDir = c.alinha === 'right';
        const trecho = partes[i].slice(inicio, fim);
        // Repete o número para identificar a continuação do mesmo material.
        if (!trecho.length && i === 0 && inicio) trecho.push(partes[i][0] || '');
        if (trecho.length) doc.text(trecho, alinhaDir ? x + c.largura - 3 : x, y, { align: alinhaDir ? 'right' : 'left' });
        x += c.largura;
      });
      doc.setDrawColor(...CINZA_CLARO);
      doc.line(M, y + alturaTrecho - 3.2, L - M, y + alturaTrecho - 3.2);
      y += alturaTrecho;
      inicio = fim;
    }
  });
  return y + 2;
}

function assinaturas(doc, y, blocos) {
  if (y > 232) { doc.addPage(); y = 24; }
  const larg = UTIL / blocos.length;
  let extra = 0;
  blocos.forEach((b, i) => {
    const x = M + i * larg;
    doc.setDrawColor(120, 120, 120);
    doc.line(x + 4, y, x + larg - 8, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(20, 20, 20);
    // Razão social longa quebra em até 2 linhas em vez de escrever por cima
    // do bloco de assinatura do lado.
    const nomeLinhas = doc.splitTextToSize(String(b.nome || ''), larg - 12).slice(0, 2);
    doc.text(nomeLinhas, x + 4, y + 4);
    const desloca = (nomeLinhas.length - 1) * 3.4;
    extra = Math.max(extra, desloca);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(...CINZA);
    doc.text(String(b.cargo || ''), x + 4, y + 7.6 + desloca);
    if (b.crea) doc.text(String(b.crea), x + 4, y + 10.8 + desloca);
    doc.text('Data: ____/____/________', x + 4, y + 15 + desloca);
  });
  doc.setTextColor(20, 20, 20);
  return y + 20 + extra;
}

function rodapePDF(doc, texto) {
  const total = doc.internal.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFontSize(6.8);
    doc.setTextColor(...CINZA);
    doc.setFont('helvetica', 'normal');
    doc.text(texto, M, 289);
    doc.text('Página ' + i + ' de ' + total, L - M, 289, { align: 'right' });
  }
}

/* ── Ordem de Compra ───────────────────────────────────────────────────────── */
function rotuloOSCompra(os) {
  return os?.numero ? os.numero + (os.cliente ? ' — ' + os.cliente : '') : 'Sem O.S.';
}

async function pdfOC(o, cfg, referencias = referenciasOSDaCompra(o)) {
  if (typeof pendenciasCadastroEmpresa === 'function' && typeof AUTH !== 'undefined' && AUTH.temCracha() && typeof ehDirecao === 'function' && ehDirecao()) {
    const faltam = pendenciasCadastroEmpresa(cfg?.empresa);
    if (faltam.length) toast('Confira o cadastro da empresa antes de enviar este PDF: falta ' + faltam.join(', ') + '.', 'ruim');
  }
  // Em paralelo: a logo e a biblioteca chegam juntas, sem somar as esperas.
  const [logo] = await Promise.all([carregarLogo(), garantirJsPDF()]);
  const doc = novoDoc();
  const f = o.fornecedor || {};
  const t = totaisOC(o);
  const emp = (cfg && cfg.empresa) || {};
  const cabecalhoNovaPagina = d => cabecalhoPDF(d, logo, cfg, 'ORDEM DE COMPRA', o.codigo || '');

  let y = cabecalhoNovaPagina(doc);

  y = tituloSecao(doc, y + 2, 'Fornecedor', cabecalhoNovaPagina);
  y = blocoCampos(doc, y, [
    ['Fornecedor', f.nome], ['CNPJ', fmt.cnpj(f.cnpj)], ['Inscrição estadual', f.ie],
    ['Contato / representante', f.contato], ['Telefone', fmt.telefone(f.telefone)], ['E-mail', f.email],
    ['Endereço', f.endereco], ['Destino', o.obra || ''], ['Data de emissão', fmt.data(o.dataEmissao)],
    ['O.S. registrada na ordem', rotuloOSCompra(referencias.emitida)],
    ['O.S. vigente por material', 'Confira a referência em cada item abaixo.']
  ], 3);

  y = tituloSecao(doc, y + 2, 'Condições comerciais', cabecalhoNovaPagina);
  y = blocoCampos(doc, y, [
    ['Local de entrega', o.localEntrega], ['Prazo de entrega', o.prazoEntrega], ['Entrega prevista', o.entregaPrevista ? fmt.data(o.entregaPrevista) : ''],
    ['Modalidade', o.modalidade], ['Condição de pagamento', o.condicaoPagamento], ['Forma de pagamento', o.formaPagamento],
    ['Validade da proposta', o.validadeProposta], ['Garantia', o.garantia], ['Nota fiscal obrigatória', o.notaFiscalObrigatoria === false ? 'Não' : 'Sim'],
    ['Dados bancários', o.dadosBancarios]
  ], 3);

  y = tituloSecao(doc, y + 2, 'Materiais', cabecalhoNovaPagina);
  const colunas = [
    { titulo: '#', largura: 8 },
    { titulo: 'DESCRIÇÃO DO MATERIAL', largura: 70 },
    { titulo: 'MARCA / ESPEC.', largura: 30 },
    { titulo: 'UN', largura: 10 },
    { titulo: 'QTD', largura: 16, alinha: 'right' },
    { titulo: 'PREÇO UNIT.', largura: 27, alinha: 'right' },
    { titulo: 'TOTAL', largura: 29, alinha: 'right' }
  ];
  const linhas = (o.itens || []).map((i, n) => [
    n + 1, i.descricao + '\nO.S. vigente: ' + rotuloOSCompra(referencias.porItem[n]) +
      (referencias.historicoItens?.[n] && rotuloOSCompra(referencias.historicoItens[n].os) !== rotuloOSCompra(referencias.porItem[n])
        ? '\nO.S. na emissão: ' + rotuloOSCompra(referencias.historicoItens[n].os) : '') + (i.nomeFornecedor ? '\nNo fornecedor: ' + i.nomeFornecedor + (i.codigoFornecedor ? ' · cód. ' + i.codigoFornecedor : '') : ''), i.marca || '', i.unid || '',
    fmt.numero(i.qtd), fmt.brl(i.preco), fmt.brl((Number(i.qtd) || 0) * (Number(i.preco) || 0))
  ]);
  y = tabela(doc, y, colunas, linhas, cabecalhoNovaPagina);

  // Totais
  if (y > 240) { doc.addPage(); y = cabecalhoPDF(doc, logo, cfg, 'ORDEM DE COMPRA', o.codigo || ''); }
  const totais = [
    ['Soma dos materiais', t.total],
    o.ipiPerc ? ['IPI (' + fmt.numero(o.ipiPerc) + '%)', t.ipi] : null,
    o.icmsPerc ? ['ICMS / ST (' + fmt.numero(o.icmsPerc) + '%)', t.icms] : null,
    // O DIFAL entra no total, então tem de aparecer no papel que vai para o
    // fornecedor: linha somada e invisível é como a conferência da nota falha.
    t.difal ? ['DIFAL', t.difal] : null,
    o.frete ? ['Frete', Number(o.frete)] : null,
    o.seguro ? ['Seguro', Number(o.seguro)] : null,
    o.desconto ? ['Desconto negociado', -Math.abs(Number(o.desconto))] : null
  ].filter(Boolean);
  const xTot = M + UTIL - 78;
  doc.setFontSize(8);
  totais.forEach((lin) => {
    doc.setFont('helvetica', 'normal');
    doc.text(String(lin[0]), xTot, y);
    doc.text(fmt.brl(lin[1]), L - M - 2, y, { align: 'right' });
    y += 4.4;
  });
  y += 1.6;
  doc.setFillColor(...AZUL);
  doc.rect(xTot - 3, y - 3.6, 81, 8, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('VALOR LÍQUIDO FINAL', xTot, y + 1.6);
  doc.text(fmt.brl(t.totalLiquido), L - M - 2, y + 1.6, { align: 'right' });
  doc.setTextColor(20, 20, 20);
  y += 12;

  if (o.observacoes) {
    y = tituloSecao(doc, y, 'Observações / condições gerais', cabecalhoNovaPagina);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const linhasObs = doc.splitTextToSize(String(o.observacoes), UTIL - 4);
    for(const linha of linhasObs){
      if(y>263){doc.addPage();y=cabecalhoPDF(doc,logo,cfg,'ORDEM DE COMPRA',o.codigo||'');doc.setFont('helvetica','normal');doc.setFontSize(8);}
      doc.text(linha,M+2,y);y+=3.8;
    }
    y+=4;
  }

  const clausulas = (cfg && cfg.clausulasOC) || [];
  if (clausulas.length) {
    if (y > 225) { doc.addPage(); y = cabecalhoPDF(doc, logo, cfg, 'ORDEM DE COMPRA', o.codigo || ''); }
    y = tituloSecao(doc, y, 'Cláusulas e condições contratuais', cabecalhoNovaPagina);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    clausulas.forEach((c, i) => {
      const linhasC = doc.splitTextToSize((i + 1) + '. ' + c, UTIL - 4);
      for(const linha of linhasC){if(y>262){doc.addPage();y=22;}doc.text(linha,M+2,y);y+=3.2;}
      y+=1.4;
    });
    y += 4;
  }

  const ass = (cfg && cfg.assinaturas) || {};
  y = assinaturas(doc, Math.max(y + 6, y), [
    Object.assign({ nome: emp.nomeCurto || 'Impresilk', cargo: 'Aprovação' }, ass.diretor || {}),
    { nome: f.nome || '', cargo: 'Representante do fornecedor', crea: f.cnpj ? 'CNPJ ' + fmt.cnpj(f.cnpj) : '' },
    Object.assign({ nome: '', cargo: 'Compras' }, ass.engenheiro || {})
  ]);

  rodapePDF(doc, (emp.nomeCurto || 'Impresilk') + ' · Ordem de compra ' + (o.codigo || '') +
    ' · emitida em ' + fmt.data(o.dataEmissao || o.criadoEm));
  doc.save((o.codigo || 'ordem-de-compra') + '-' + ((o.fornecedor || {}).nome || 'fornecedor').replace(/\W+/g, '_').slice(0, 24) + '.pdf');
}
