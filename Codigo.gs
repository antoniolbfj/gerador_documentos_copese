/**
 * Sistema de Preenchimento Assistido de Anexos de Matrícula - IFTM 2027/1
 * Processos Seletivos: Cursos Técnicos Integrados (Edital nº 015/2026) e Cursos de Graduação (Edital nº 014/2026)
 * Desenvolvido para Google Apps Script (Web App Mobile-First)
 */

function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  return template.evaluate()
    .setTitle('IFTM 2027/1 | Assistente de Documentos para Matrícula')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=5');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Sanitiza strings para evitar injeção de HTML no template do PDF
 */
function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Gera um nome de arquivo curto, sem acentos/especiais (<= 45 caracteres) e contextual
 * Padrão: IFTM2027_Anexo[X]_[PRIMEIRONOME]_[4DIGITOSCPF].pdf
 */
function gerarNomeSeguro(anexoCodigo, nomeCompleto, cpf) {
  var primeiroNome = (nomeCompleto || 'CANDIDATO')
    .trim()
    .split(/\s+/)[0]
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .substring(0, 12);

  if (!primeiroNome) primeiroNome = 'CANDIDATO';

  var cpfNumeros = (cpf || '').replace(/\D/g, '');
  var sufixoCpf = cpfNumeros.length >= 4 ? cpfNumeros.slice(-4) : '2027';

  var anexoLimpo = (anexoCodigo || 'DOC').replace(/[^a-zA-Z0-9]/g, '');

  return 'IFTM2027_Anexo' + anexoLimpo + '_' + primeiroNome + '_' + sufixoCpf + '.pdf';
}

// Usar a mesma grafia na tela e no PDF, inclusive para palavras com acentos e hífens.
function padronizarPalavras_(texto, localidade = false) {
  const resultado = texto.normalize('NFC').toLowerCase()
    .replace(/\p{L}[\p{L}\p{M}]*/gu, palavra => palavra[0].toUpperCase() + palavra.slice(1))
    .replace(/\bIftm\b/g, 'IFTM');
  if (!localidade) return resultado;
  return resultado.replace(/([\s/,(\-])(ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to)(?=\s*$|[,;)])/gi,
      trecho => trecho.toUpperCase());
}

function periodoValido_(inicio, fim) {
  const formato = /^(0[1-9]|1[0-2])\/[1-9]\d{3}$/;
  const anoMes = valor => valor.slice(3) + valor.slice(0, 2);
  return formato.test(inicio) && formato.test(fim) && anoMes(inicio) <= anoMes(fim);
}

function telefoneValido_(valor) {
  return /^(?:\(\d{2}\)|\d{2})\s?\d{4,5}-?\d{4}$/.test(valor);
}

function formatarDataNumerica_(dataIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataIso)) throw new Error('Data da declaração inválida.');
  const data = new Date(dataIso + 'T00:00:00Z');
  if (isNaN(data.getTime()) || data.toISOString().slice(0, 10) !== dataIso) {
    throw new Error('Data da declaração inválida.');
  }
  return dataIso.split('-').reverse().join('/');
}

// A interface envia valores monetários como números, sem os separadores de milhar.
function validarRendimento_(valor) {
  if (typeof valor !== 'number' || !/^\d+(\.\d{1,2})?$/.test(String(valor)) ||
      !Number.isSafeInteger(Math.round(valor * 100))) {
    throw new Error('Informe a renda em números, com até 2 casas decimais.');
  }
  return valor;
}

function normalizarDados_(dados, anexo, nivel) {
  const d = Object.assign({}, dados);
  const texto = (valor, localidade) => padronizarPalavras_(String(valor || '').trim().replace(/\s+/g, ' '), localidade);
  // Não alterar o relato, os e-mails nem os valores fixos das opções do edital.
  for (const campo of [
    'nome', 'nomeResponsavel', 'nomeEscola', 'enderecoEscola', 'cidade',
    'nomeDeclarante', 'nomeCandidato', 'parentesco', 'atividade', 'outraSituacao',
    'povoEtnia', 'comunidade', 'municipioComunidade', 'cabecalhoComunidade',
    'liderNome', 'liderEndereco', 'nomeQuilombo', 'municipioQuilombo', 'cabecalhoQuilombo'
  ]) {
    if (d[campo]) d[campo] = texto(d[campo], /cidade|municipio|endereco/i.test(campo));
  }
  const conferirCpf = cpf => {
    if (!/^(?:\d{11}|\d{3}\.\d{3}\.\d{3}-\d{2})$/.test(cpf)) {
      throw new Error('Informe o CPF com 11 dígitos.');
    }
  };
  for (const campo of ['cpf', 'cpfResponsavel', 'cpfCandidato', 'cpfDeclarante', 'liderCpf']) {
    if (d[campo]) conferirCpf(d[campo]);
  }
  if (anexo === 'VIIA') {
    d.ufQuilombo = String(d.ufQuilombo || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(d.ufQuilombo)) throw new Error('Informe a UF com 2 letras.');
    if (d.liderTelefone && !telefoneValido_(d.liderTelefone)) throw new Error('Informe o telefone com DDD.');
    d.contatoLider = [d.liderTelefone, d.liderEmail].filter(Boolean).join(' / ');
    if (!d.contatoLider) throw new Error('Informe o contato da liderança.');
  }

  if (anexo === 'II') {
    if (!Array.isArray(d.membros) || !d.membros.length) throw new Error('Informe os moradores da casa.');
    d.membros = d.membros.map((m, i) => {
      if (!/^\d{1,3}$/.test(String(m.idade)) || Number(m.idade) > 120) {
        throw new Error('Informe a idade em anos completos, de 0 a 120.');
      }
      return {
        nome: texto(m.nome), idade: Number(m.idade),
        parentesco: i === 0 ? 'Candidato(a)' : texto(m.parentesco),
        ocupacao: texto(m.ocupacao), rendimento: validarRendimento_(m.rendimento)
      };
    });
    d.outrosRendimentos = validarRendimento_(d.outrosRendimentos ?? 0);
  }
  if ((anexo === 'IV' || anexo === 'V') && !periodoValido_(d.periodoInicio, d.periodoFim)) {
    throw new Error('Informe o período em ordem cronológica no formato MM/AAAA.');
  }
  if (anexo === 'IV' && validarRendimento_(d.rendimentoMedio) === 0) {
    throw new Error('O rendimento médio mensal deve ser maior que zero.');
  }
  if (anexo === 'VII') {
    if (nivel === 'TECNICO') {
      if (!Array.isArray(d.liderancas) || d.liderancas.length !== 3) throw new Error('Informe as 3 lideranças.');
      d.liderancas = d.liderancas.map(l => {
        conferirCpf(l.cpf);
        if (!telefoneValido_(l.telefone)) throw new Error('Informe o telefone com DDD.');
        return Object.assign({}, l, { nome: texto(l.nome), endereco: texto(l.endereco, true) });
      });
    } else if (!telefoneValido_(d.liderTelefone)) {
      throw new Error('Informe o telefone com DDD.');
    }
  }
  return d;
}

/**
 * Formata número para moeda BRL
 */
function formatarMoeda(valor) {
  var num = Number(valor) || 0;
  return 'R$ ' + num.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Gera o PDF timbrado em memória (sem salvar no Drive, em conformidade com a LGPD)
 * e retorna Base64 + nome seguro para download direto no celular/computador do candidato.
 */
function gerarPdfAnexo(payload) {
  try {
    if (!payload || !payload.anexo || !payload.nivel) {
      throw new Error('Dados incompletos para geração do documento.');
    }

    var nivel = payload.nivel; // 'TECNICO' ou 'GRADUACAO'
    var anexo = payload.anexo; // 'I', 'II', 'IV', 'V', 'VI', 'VII', 'VIIA', 'VIII'
    var d = normalizarDados_(payload.dados, anexo, nivel);

    var isTecnico = (nivel === 'TECNICO');
    var etapaEnsino = isTecnico ? 'Ensino Fundamental' : 'Ensino Médio';
    var editalRef = isTecnico
      ? 'Processo Seletivo dos Cursos Técnicos Integrados 2027/1 (Edital nº 015/2026)'
      : 'Processo Seletivo dos Cursos de Graduação 2027/1 (Edital nº 014/2026)';

    var dataFormatada = formatarDataNumerica_(d.dataAssinatura);
    var localDataLinha = esc(d.cidade || '________________________') + ', ' + dataFormatada + '.';

    // Cabeçalho institucional IFTM (sem imagens externas que possam falhar offline no conversor)
    var cabecalhoInstitucional =
      '<div class="header-iftm">' +
        '<div class="rep">MINISTÉRIO DA EDUCAÇÃO</div>' +
        '<div class="sec">SECRETARIA DE EDUCAÇÃO PROFISSIONAL E TECNOLÓGICA</div>' +
        '<div class="inst">INSTITUTO FEDERAL DE EDUCAÇÃO, CIÊNCIA E TECNOLOGIA DO TRIÂNGULO MINEIRO</div>' +
        '<div class="coord">COORDENAÇÃO DE PROCESSOS SELETIVOS — ' + esc(editalRef.toUpperCase()) + '</div>' +
      '</div>';

    var corpoHtml = '';
    var nomeParaArquivo = d.nome || d.nomeCandidato || d.nomeDeclarante || 'CANDIDATO';
    var cpfParaArquivo = d.cpf || d.cpfCandidato || d.cpfDeclarante || '';

    // =========================================================================
    // ANEXO I — DECLARAÇÃO DE ESTUDO EM ESCOLA DA REDE PÚBLICA
    // =========================================================================
    if (anexo === 'I') {
      var textoComplementarCampo = '';
      if (!isTecnico && d.escolaComunitariaCampo === 'SIM') {
        textoComplementarCampo = ' (escola comunitária que atua no âmbito da educação do campo conveniada com o poder público, nos termos do art. 1º da Lei nº 12.711/2012)';
      }

      corpoHtml =
        '<div class="cabecalho-escola">' +
          '<strong>' + esc(d.nomeEscola || 'INSTITUIÇÃO DE ENSINO') + '</strong><br/>' +
          '<span>' + esc(d.enderecoEscola || '') + '</span>' +
        '</div>' +
        '<div class="titulo-anexo">ANEXO I<br/>DECLARAÇÃO DE ESTUDO EM ESCOLA DA REDE PÚBLICA</div>' +
        '<p class="texto-corrido">' +
          'Declaramos, para os devidos fins de comprovação junto ao <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, ' +
          'que <strong>' + esc(d.nome) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpf) + '</strong>, ' +
          'cursou integralmente e concluiu o <strong>' + etapaEnsino + '</strong> em instituições públicas de ensino' + textoComplementarCampo + ', ' +
          'conforme os registros e documentos escolares arquivados nesta instituição.' +
        '</p>' +
        '<p class="texto-corrido">Por ser expressão da verdade, firmo a presente declaração.</p>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="bloco-assinatura-institucional">' +
          '<div class="linha-assinatura"></div>' +
          '<div class="legenda-assinatura"><strong>Direção ou Secretaria Escolar</strong><br/>' +
          '(Identificação, assinatura eletrônica Gov.Br ou assinatura física com carimbo da Direção/Secretaria)</div>' +
        '</div>';
    }

    // =========================================================================
    // ANEXO II — DECLARAÇÃO SOCIOECONÔMICA (GRUPOS LB)
    // =========================================================================
    else if (anexo === 'II') {
      var membros = Array.isArray(d.membros) ? d.membros : [];
      var linhasTabela = '';
      var somaRendimentos = 0;

      membros.forEach(function(m, idx) {
        var rend = Number(m.rendimento) || 0;
        somaRendimentos += rend;
        linhasTabela +=
          '<tr>' +
            '<td>' + (idx + 1) + '. ' + esc(m.nome) + '</td>' +
            '<td class="center">' + esc(m.idade) + '</td>' +
            '<td>' + esc(m.parentesco) + '</td>' +
            '<td>' + esc(m.ocupacao) + '</td>' +
            '<td class="right">' + formatarMoeda(rend) + '</td>' +
          '</tr>';
      });

      var outrosRend = Number(d.outrosRendimentos) || 0;
      var totalGeral = somaRendimentos + outrosRend;
      var numPessoas = membros.length > 0 ? membros.length : 1;
      var perCapita = totalGeral / numPessoas;

      var blocoResp = '';
      if (d.menorIdade === 'SIM') {
        blocoResp =
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Responsável Legal<br/>' +
            'Nome: ' + esc(d.nomeResponsavel) + ' | CPF: ' + esc(d.cpfResponsavel) + '</div>' +
          '</div>';
      }

      corpoHtml =
        cabecalhoInstitucional +
        '<div class="titulo-anexo">ANEXO II<br/>DECLARAÇÃO SOCIOECONÔMICA</div>' +
        '<div class="subtitulo-anexo">(Para matrícula de candidatos(as) dos grupos LB — Renda Familiar Bruta Mensal Per Capita &le; 1,0 Salário Mínimo)</div>' +
        '<p class="texto-corrido">' +
          'Eu, <strong>' + esc(d.nome) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpf) + '</strong>, ' +
          'DECLARO, para fins de comprovação de renda familiar no Processo Seletivo do <strong>IFTM</strong>, ' +
          'que minha renda familiar bruta mensal <em>per capita</em> corresponde a <strong>' + formatarMoeda(perCapita) + '</strong>, ' +
          'conforme as informações apresentadas no quadro abaixo:' +
        '</p>' +
        '<table class="tabela-renda">' +
          '<thead>' +
            '<tr>' +
              '<th style="width:32%;">Nome completo</th>' +
              '<th style="width:8%;" class="center">Idade</th>' +
              '<th style="width:18%;">Parentesco</th>' +
              '<th style="width:24%;">Ocupação ou atividade</th>' +
              '<th style="width:18%;" class="right">Rendimento bruto</th>' +
            '</tr>' +
          '</thead>' +
          '<tbody>' +
            linhasTabela +
            '<tr>' +
              '<td colspan="4"><strong>OUTROS RENDIMENTOS</strong> — Aluguel e/ou arrendamento de bens móveis e imóveis</td>' +
              '<td class="right">' + formatarMoeda(outrosRend) + '</td>' +
            '</tr>' +
            '<tr class="destaque-cinza">' +
              '<td colspan="4"><strong>TOTAL GERAL DE RENDIMENTOS (A)</strong></td>' +
              '<td class="right"><strong>' + formatarMoeda(totalGeral) + '</strong></td>' +
            '</tr>' +
            '<tr>' +
              '<td colspan="4"><strong>NÚMERO DE PESSOAS DO GRUPO FAMILIAR (B)</strong></td>' +
              '<td class="right"><strong>' + numPessoas + '</strong></td>' +
            '</tr>' +
            '<tr class="destaque-verde">' +
              '<td colspan="4"><strong>RENDA FAMILIAR BRUTA MENSAL PER CAPITA (C = A &divide; B)</strong></td>' +
              '<td class="right"><strong>' + formatarMoeda(perCapita) + '</strong></td>' +
            '</tr>' +
          '</tbody>' +
        '</table>' +
        '<p class="obs-pequena">' +
          '<strong>OBS.:</strong> Para fins de matrícula nos grupos LB, a renda familiar bruta mensal <em>per capita</em> deverá ser igual ou inferior a 1 salário mínimo, observados os critérios de cálculo e documentos comprobatórios do Anexo III.' +
        '</p>' +
        '<p class="texto-corrido">DECLARO ainda estar ciente de minha inteira responsabilidade quanto à veracidade das informações ora prestadas.</p>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="grid-assinaturas">' +
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Candidato(a)<br/>' + esc(d.nome) + '</div>' +
          '</div>' +
          blocoResp +
        '</div>';
    }

    // =========================================================================
    // ANEXO IV — DECLARAÇÃO DE RENDA PARA AUTÔNOMOS
    // =========================================================================
    else if (anexo === 'IV') {
      nomeParaArquivo = d.nomeDeclarante || d.nomeCandidato || 'DECLARANTE';
      cpfParaArquivo = d.cpfDeclarante || d.cpfCandidato || '';

      var infoCandidato = '';
      if (d.ehProprioCandidato === 'NAO') {
        infoCandidato =
          '<p class="obs-pequena">' +
            '<strong>Vínculo com o(a) candidato(a):</strong> Candidato(a) ' + esc(d.nomeCandidato) +
            ' (CPF: ' + esc(d.cpfCandidato) + ') — Grau de parentesco do(a) declarante: <strong>' + esc(d.parentesco) + '</strong>.' +
          '</p>';
      }

      corpoHtml =
        cabecalhoInstitucional +
        '<div class="titulo-anexo">ANEXO IV<br/>DECLARAÇÃO DE RENDA PARA AUTÔNOMOS</div>' +
        '<p class="texto-corrido">' +
          'Eu, <strong>' + esc(d.nomeDeclarante) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpfDeclarante) + '</strong>, ' +
          'DECLARO, para fins de comprovação de renda familiar junto ao <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, ' +
          'que exerço a seguinte atividade remunerada como trabalhador(a) autônomo(a): <strong>' + esc(d.atividade) + '</strong>.' +
        '</p>' +
        '<p class="texto-corrido">' +
          'Declaro que, no período de <strong>' + esc(d.periodoInicio) + '</strong> a <strong>' + esc(d.periodoFim) + '</strong>, ' +
          'obtive rendimento bruto médio mensal de <strong>' + formatarMoeda(d.rendimentoMedio) + '</strong>.' +
        '</p>' +
        infoCandidato +
        '<p class="texto-corrido">' +
          'Declaro, sob minha inteira responsabilidade, que as informações prestadas são verdadeiras, estando ciente de que poderão ser solicitados esclarecimentos ou documentos complementares, observadas as disposições do edital do processo seletivo.' +
        '</p>' +
        '<p class="texto-corrido">Por ser verdade, firmo a presente declaração.</p>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="bloco-assinatura-central">' +
          '<div class="linha-assinatura"></div>' +
          '<div class="legenda-assinatura">Assinatura do(a) Declarante<br/>' + esc(d.nomeDeclarante) + ' — CPF: ' + esc(d.cpfDeclarante) + '</div>' +
        '</div>';
    }

    // =========================================================================
    // ANEXO V — DECLARAÇÃO DE PESSOA SEM RENDA
    // =========================================================================
    else if (anexo === 'V') {
      nomeParaArquivo = d.nomeDeclarante || 'DECLARANTE';
      cpfParaArquivo = d.cpfDeclarante || '';

      var motivos = [
        'Desemprego',
        'Dedicação exclusiva aos estudos',
        'Atividades domésticas não remuneradas',
        'Condição de saúde que impossibilita o exercício de atividade remunerada',
        'Outra situação'
      ];

      var listaMotivosHtml = '<div class="lista-checks">';
      motivos.forEach(function(m) {
        var marcado = (d.motivoAusencia === m);
        var complemento = (m === 'Outra situação' && marcado && d.outraSituacao) ? ': <strong>' + esc(d.outraSituacao) + '</strong>' : '';
        listaMotivosHtml +=
          '<div class="check-item">' +
            '<span class="caixa-check">' + (marcado ? 'X' : '&nbsp;') + '</span> ' +
            esc(m) + complemento + ';' +
          '</div>';
      });
      listaMotivosHtml += '</div>';

      var blocoRespV = '';
      if (d.menorIdade === 'SIM') {
        blocoRespV =
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Responsável Legal<br/>' +
            'Nome: ' + esc(d.nomeResponsavel) + ' | CPF: ' + esc(d.cpfResponsavel) + '</div>' +
          '</div>';
      }

      corpoHtml =
        cabecalhoInstitucional +
        '<div class="titulo-anexo">ANEXO V<br/>DECLARAÇÃO DE PESSOA SEM RENDA</div>' +
        '<p class="texto-corrido">' +
          'Eu, <strong>' + esc(d.nomeDeclarante) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpfDeclarante) + '</strong>, ' +
          'DECLARO, para fins de comprovação de renda familiar junto ao <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, ' +
          'que não exerci atividade remunerada nem recebi rendimentos próprios computáveis para fins de cálculo da renda familiar ' +
          'no período de <strong>' + esc(d.periodoInicio) + '</strong> a <strong>' + esc(d.periodoFim) + '</strong>.' +
        '</p>' +
        '<p class="texto-corrido">Declaro que minha situação de ausência de renda decorre de:</p>' +
        listaMotivosHtml +
        '<p class="texto-corrido">' +
          'Declaro, sob minha responsabilidade, que as informações prestadas são verdadeiras, estando ciente de que poderão ser solicitados esclarecimentos ou documentos complementares, observadas as disposições do edital.' +
        '</p>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="grid-assinaturas">' +
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Declarante<br/>' + esc(d.nomeDeclarante) + '</div>' +
          '</div>' +
          blocoRespV +
        '</div>';
    }

    // =========================================================================
    // ANEXO VI — AUTODECLARAÇÃO ÉTNICO-RACIAL
    // =========================================================================
    else if (anexo === 'VI') {
      var opcoesRaca = ['PRETO(A)', 'PARDO(A)', 'INDÍGENA', 'QUILOMBOLA'];
      var checksRaca = '<div class="lista-checks-horizontal">';
      opcoesRaca.forEach(function(op) {
        var marcado = (d.autodeclaracao === op);
        checksRaca +=
          '<span class="check-inline">' +
            '<span class="caixa-check">' + (marcado ? 'X' : '&nbsp;') + '</span> <strong>' + op + '</strong>' +
          '</span>';
      });
      checksRaca += '</div>';

      var blocoRespVI = '';
      if (d.menorIdade === 'SIM') {
        blocoRespVI =
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Responsável Legal<br/>' +
            'Nome: ' + esc(d.nomeResponsavel) + ' | CPF: ' + esc(d.cpfResponsavel) + '</div>' +
          '</div>';
      }

      corpoHtml =
        cabecalhoInstitucional +
        '<div class="titulo-anexo">ANEXO VI<br/>AUTODECLARAÇÃO ÉTNICO-RACIAL</div>' +
        '<p class="texto-corrido">' +
          'Eu, <strong>' + esc(d.nome) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpf) + '</strong>, ' +
          'optante pela reserva de vagas no processo seletivo do <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, ' +
          'me AUTODECLARO:' +
        '</p>' +
        checksRaca +
        '<p class="texto-corrido"><strong>DECLARO AINDA:</strong></p>' +
        '<ul class="lista-declaracoes">' +
          '<li>Estar ciente de que minha autodeclaração será submetida aos procedimentos de heteroidentificação ou de verificação de pertencimento étnico, conforme a condição autodeclarada e as normas aplicáveis ao processo seletivo;</li>' +
          '<li>Estar ciente de minha responsabilidade quanto à veracidade das informações prestadas;</li>' +
          '<li>Estar ciente de que a prestação de informações falsas, quando devidamente comprovada em procedimento administrativo, observados o contraditório e a ampla defesa, poderá resultar na adoção das medidas administrativas e legais cabíveis, conforme a legislação vigente e as disposições do edital.</li>' +
        '</ul>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="grid-assinaturas">' +
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Candidato(a)<br/>' + esc(d.nome) + '</div>' +
          '</div>' +
          blocoRespVI +
        '</div>';
    }

    // =========================================================================
    // ANEXO VII — DECLARAÇÃO DE PERTENCIMENTO ÉTNICO (INDÍGENA)
    // =========================================================================
    else if (anexo === 'VII') {
      var blocoLiderancas = '';
      if (isTecnico) {
        // Técnico Integrado: Edital nº 015/2026 e cabeçalho do Anexo VII preveem 3 lideranças
        var liders = Array.isArray(d.liderancas) ? d.liderancas : [];
        for (var i = 0; i < 3; i++) {
          var l = liders[i] || {};
          blocoLiderancas +=
            '<div class="card-lideranca">' +
              '<div class="titulo-lideranca">LIDERANÇA ' + (i + 1) + '</div>' +
              '<div><strong>Nome:</strong> ' + esc(l.nome) + ' &nbsp;|&nbsp; <strong>CPF:</strong> ' + esc(l.cpf) + '</div>' +
              '<div><strong>Telefone:</strong> ' + esc(l.telefone) + ' &nbsp;|&nbsp; <strong>E-mail:</strong> ' + esc(l.email) + '</div>' +
              '<div><strong>Endereço:</strong> ' + esc(l.endereco) + '</div>' +
              '<div class="assinatura-lideranca">Assinatura: _________________________________________________</div>' +
            '</div>';
        }
      } else {
        // Graduação: Edital nº 014/2026 prevê 1 representante de associação ou liderança indígena
        blocoLiderancas =
          '<div class="card-lideranca">' +
            '<div class="titulo-lideranca">REPRESENTANTE DA ASSOCIAÇÃO OU LIDERANÇA INDÍGENA</div>' +
            '<div><strong>Nome:</strong> ' + esc(d.liderNome) + ' &nbsp;|&nbsp; <strong>CPF:</strong> ' + esc(d.liderCpf) + '</div>' +
            '<div><strong>Telefone:</strong> ' + esc(d.liderTelefone) + ' &nbsp;|&nbsp; <strong>E-mail:</strong> ' + esc(d.liderEmail) + '</div>' +
            '<div><strong>Endereço:</strong> ' + esc(d.liderEndereco) + '</div>' +
            '<div class="assinatura-lideranca">Assinatura: _________________________________________________</div>' +
          '</div>';
      }

      var textoAberturaInd = isTecnico
        ? 'Nós, lideranças abaixo identificadas, pertencentes ao povo, à etnia ou à comunidade indígena <strong>' + esc(d.povoEtnia) + '</strong>, DECLARAMOS, para fins de comprovação de pertencimento indígena junto ao <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, que o(a) candidato(a) <strong>' + esc(d.nome) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpf) + '</strong>, pertence ao referido povo, etnia ou comunidade indígena, sendo reconhecido(a) por suas lideranças.'
        : 'Eu, representante da associação ou liderança indígena abaixo identificada, DECLARO, para fins de comprovação de pertencimento indígena junto ao <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, que o(a) candidato(a) <strong>' + esc(d.nome) + '</strong>, CPF nº <strong>' + esc(d.cpf) + '</strong>, pertence ao povo, à etnia ou à comunidade indígena abaixo identificada.';

      corpoHtml =
        '<div class="cabecalho-escola">' +
          '<strong>' + esc(d.cabecalhoComunidade || 'CABEÇALHO DA COMUNIDADE / ASSOCIAÇÃO INDÍGENA') + '</strong>' +
        '</div>' +
        '<div class="titulo-anexo">ANEXO VII<br/>DECLARAÇÃO DE PERTENCIMENTO ÉTNICO (INDÍGENA)</div>' +
        '<p class="texto-corrido">' + textoAberturaInd + '</p>' +
        '<div class="box-dados">' +
          '<div><strong>IDENTIFICAÇÃO DA COMUNIDADE</strong></div>' +
          '<div><strong>Povo ou etnia:</strong> ' + esc(d.povoEtnia) + '</div>' +
          '<div><strong>Comunidade indígena:</strong> ' + esc(d.comunidade) + '</div>' +
          '<div><strong>Município/UF:</strong> ' + esc(d.municipioComunidade) + '</div>' +
        '</div>' +
        blocoLiderancas +
        '<p class="local-data">' + localDataLinha + '</p>';
    }

    // =========================================================================
    // ANEXO VII-A — DECLARAÇÃO DE PERTENCIMENTO QUILOMBOLA
    // =========================================================================
    else if (anexo === 'VIIA') {
      corpoHtml =
        '<div class="cabecalho-escola">' +
          '<strong>' + esc(d.cabecalhoQuilombo || 'CABEÇALHO DA COMUNIDADE REMANESCENTE DE QUILOMBO') + '</strong>' +
        '</div>' +
        '<div class="titulo-anexo">ANEXO VII-A<br/>DECLARAÇÃO DE PERTENCIMENTO QUILOMBOLA</div>' +
        '<p class="texto-corrido">' +
          'Eu, <strong>' + esc(d.liderNome) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.liderCpf) + '</strong>, ' +
          'na condição de liderança ou responsável pela comunidade remanescente de quilombo <strong>' + esc(d.nomeQuilombo) + '</strong>, ' +
          'localizada no município de <strong>' + esc(d.municipioQuilombo) + '</strong>, UF <strong>' + esc(d.ufQuilombo) + '</strong>, ' +
          'DECLARO, para fins de comprovação de pertencimento quilombola junto ao <strong>Instituto Federal de Educação, Ciência e Tecnologia do Triângulo Mineiro (IFTM)</strong>, ' +
          'que o(a) candidato(a) <strong>' + esc(d.nome) + '</strong>, inscrito(a) no CPF sob o nº <strong>' + esc(d.cpf) + '</strong>, ' +
          'pertence à referida comunidade quilombola e é por ela reconhecido(a).' +
        '</p>' +
        '<p class="texto-corrido">Declaro, sob minha responsabilidade, que as informações prestadas são verdadeiras.</p>' +
        '<p class="texto-corrido"><strong>Telefone e/ou e-mail para contato da liderança:</strong> ' + esc(d.contatoLider) + '</p>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="bloco-assinatura-central">' +
          '<div class="linha-assinatura"></div>' +
          '<div class="legenda-assinatura">Assinatura da Liderança ou Responsável pela Comunidade Quilombola<br/>' +
          esc(d.liderNome) + ' — CPF: ' + esc(d.liderCpf) + '</div>' +
        '</div>';
    }

    // =========================================================================
    // ANEXO VIII — MEMORIAL DESCRITIVO DE PERTENCIMENTO INDÍGENA
    // =========================================================================
    else if (anexo === 'VIII') {
      var relatoFormatado = esc(d.relato).replace(/\n/g, '<br/>');
      var blocoRespVIII = '';
      if (d.menorIdade === 'SIM') {
        blocoRespVIII =
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Responsável Legal<br/>' +
            'Nome: ' + esc(d.nomeResponsavel) + ' | CPF: ' + esc(d.cpfResponsavel) + '</div>' +
          '</div>';
      }

      corpoHtml =
        cabecalhoInstitucional +
        '<div class="titulo-anexo">ANEXO VIII<br/>MEMORIAL DESCRITIVO DE PERTENCIMENTO INDÍGENA</div>' +
        '<div class="subtitulo-anexo">(Documento complementar apresentado na matrícula — ' + esc(editalRef) + ')</div>' +
        '<div class="box-dados">' +
          '<div><strong>1. IDENTIFICAÇÃO DO(A) CANDIDATO(A)</strong></div>' +
          '<div><strong>Nome completo:</strong> ' + esc(d.nome) + '</div>' +
          '<div><strong>CPF:</strong> ' + esc(d.cpf) + '</div>' +
          '<div><strong>Povo ou etnia indígena à qual pertence:</strong> ' + esc(d.povoEtnia) + '</div>' +
          '<div><strong>Comunidade indígena de referência:</strong> ' + esc(d.comunidade || 'Não informada / Residente fora de território indígena') + '</div>' +
          '<div><strong>Município e estado da comunidade de referência:</strong> ' + esc(d.municipioComunidade || 'Não informado') + '</div>' +
        '</div>' +
        '<div class="secao-titulo">2. RELATO DE PERTENCIMENTO INDÍGENA</div>' +
        '<div class="texto-memorial">' + relatoFormatado + '</div>' +
        '<div class="secao-titulo">3. DECLARAÇÃO</div>' +
        '<p class="texto-corrido">' +
          'Declaro que as informações apresentadas neste memorial são verdadeiras e correspondem à minha trajetória e ao meu pertencimento indígena. ' +
          'Estou ciente de que este memorial será analisado em conjunto com a Autodeclaração Étnico-Racial e os demais documentos comprobatórios de pertencimento indígena, observados os critérios e procedimentos estabelecidos no edital do processo seletivo.' +
        '</p>' +
        '<p class="local-data">' + localDataLinha + '</p>' +
        '<div class="grid-assinaturas">' +
          '<div class="assinatura-item">' +
            '<div class="linha-assinatura"></div>' +
            '<div class="legenda-assinatura">Assinatura do(a) Candidato(a)<br/>' + esc(d.nome) + '</div>' +
          '</div>' +
          blocoRespVIII +
        '</div>';
    } else {
      throw new Error('Código de anexo inválido.');
    }

    // Monta HTML final com margens seguras para assinatura eletrônica Gov.Br (especialmente margem inferior limpa)
    var htmlCompleto =
      '<!DOCTYPE html>' +
      '<html lang="pt-BR">' +
      '<head>' +
        '<meta charset="UTF-8">' +
        '<style>' +
          '@page { size: A4 portrait; margin: 18mm 18mm 28mm 18mm; }' +
          'body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; color: #111827; line-height: 1.48; margin: 0; padding: 0; }' +
          '.header-iftm { text-align: center; border-bottom: 1.5px solid #1B5E20; padding-bottom: 8px; margin-bottom: 14px; }' +
          '.header-iftm .rep { font-size: 9.5pt; font-weight: bold; }' +
          '.header-iftm .sec { font-size: 9pt; font-weight: bold; }' +
          '.header-iftm .inst { font-size: 10pt; font-weight: bold; color: #1B5E20; margin-top: 2px; }' +
          '.header-iftm .coord { font-size: 8.5pt; color: #374151; margin-top: 2px; }' +
          '.cabecalho-escola { text-align: center; border: 1px dashed #6B7280; padding: 8px; margin-bottom: 14px; font-size: 9.5pt; background-color: #F9FAFB; }' +
          '.titulo-anexo { text-align: center; font-weight: bold; font-size: 11.5pt; margin: 10px 0 6px 0; color: #111827; }' +
          '.subtitulo-anexo { text-align: center; font-size: 9pt; color: #4B5563; margin-bottom: 12px; }' +
          '.texto-corrido { text-align: justify; margin: 10px 0; }' +
          '.texto-memorial { text-align: justify; margin: 8px 0 12px 0; line-height: 1.55; white-space: pre-wrap; }' +
          '.obs-pequena { font-size: 8.8pt; color: #374151; text-align: justify; margin: 8px 0; }' +
          '.local-data { text-align: right; margin-top: 18px; margin-bottom: 24px; font-weight: normal; }' +
          '.tabela-renda { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 9pt; }' +
          '.tabela-renda th, .tabela-renda td { border: 1px solid #374151; padding: 5px 6px; }' +
          '.tabela-renda th { background-color: #E5E7EB; font-weight: bold; text-align: left; }' +
          '.destaque-cinza td { background-color: #F3F4F6; }' +
          '.destaque-verde td { background-color: #E8F5E9; color: #1B5E20; }' +
          '.center { text-align: center !important; }' +
          '.right { text-align: right !important; }' +
          '.lista-checks { margin: 8px 0 12px 10px; }' +
          '.check-item { margin: 5px 0; }' +
          '.lista-checks-horizontal { margin: 12px 0; padding: 8px; border: 1px solid #D1D5DB; background: #F9FAFB; text-align: center; }' +
          '.check-inline { display: inline-block; margin: 0 12px; }' +
          '.caixa-check { display: inline-block; width: 14px; height: 14px; border: 1px solid #111827; text-align: center; line-height: 14px; font-weight: bold; font-size: 9.5pt; margin-right: 4px; }' +
          '.lista-declaracoes { margin: 8px 0 12px 18px; padding: 0; text-align: justify; }' +
          '.lista-declaracoes li { margin-bottom: 6px; }' +
          '.box-dados { border: 1px solid #9CA3AF; background-color: #F9FAFB; padding: 8px 10px; margin: 10px 0; font-size: 9.8pt; }' +
          '.box-dados div { margin-bottom: 3px; }' +
          '.secao-titulo { font-weight: bold; font-size: 10.5pt; margin-top: 12px; margin-bottom: 4px; color: #1B5E20; border-bottom: 1px solid #D1D5DB; padding-bottom: 2px; }' +
          '.card-lideranca { border: 1px solid #9CA3AF; padding: 7px 10px; margin: 8px 0; font-size: 9.3pt; page-break-inside: avoid; }' +
          '.titulo-lideranca { font-weight: bold; color: #1B5E20; margin-bottom: 3px; }' +
          '.assinatura-lideranca { margin-top: 14px; }' +
          '.bloco-assinatura-central, .bloco-assinatura-institucional { width: 75%; margin: 28px auto 10px auto; text-align: center; page-break-inside: avoid; }' +
          '.grid-assinaturas { width: 100%; margin-top: 26px; page-break-inside: avoid; }' +
          '.assinatura-item { width: 68%; margin: 22px auto 6px auto; text-align: center; }' +
          '.linha-assinatura { border-top: 1px solid #111827; margin-bottom: 4px; }' +
          '.legenda-assinatura { font-size: 9pt; color: #1F2937; }' +
        '</style>' +
      '</head>' +
      '<body>' +
        corpoHtml +
      '</body>' +
      '</html>';

    var nomeArquivo = gerarNomeSeguro(anexo, nomeParaArquivo, cpfParaArquivo);
    var htmlBlob = Utilities.newBlob(htmlCompleto, MimeType.HTML, 'temp.html');
    var pdfBlob = htmlBlob.getAs(MimeType.PDF).setName(nomeArquivo);
    var base64Pdf = Utilities.base64Encode(pdfBlob.getBytes());

    return {
      sucesso: true,
      nomeArquivo: nomeArquivo,
      base64: base64Pdf
    };
  } catch (err) {
    return {
      sucesso: false,
      erro: err.message || 'Erro ao gerar o documento PDF.'
    };
  }
}
