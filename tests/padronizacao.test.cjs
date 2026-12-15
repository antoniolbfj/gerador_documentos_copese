// Execute com node --test tests/padronizacao.test.cjs. Nenhum serviço externo é usado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const ler = nome => fs.readFileSync(path.join(__dirname, '..', nome), 'utf8');
const tela = vm.createContext({
  document: { getElementById: () => ({ textContent: '', addEventListener() {} }) }
});
vm.runInContext(ler('Scripts.html').replace(/<\/?script>/g, ''), tela);

const servidor = vm.createContext({});
vm.runInContext(ler('Codigo.gs'), servidor);

test('A tela e o PDF usam a mesma capitalização', () => {
  for (const formatar of [tela.padronizarPalavras, servidor.padronizarPalavras_]) {
    assert.equal(formatar("aNA-mARiA dE d'ÁVILA"), "Ana-Maria De D'Ávila");
    assert.equal(formatar('jOSÉ dA siLVA'), 'José Da Silva');
    assert.equal(formatar('iftm, sÃO JOÃO/mg', true), 'IFTM, São João/MG');
  }
});

test('Renda em reais, sem conversões parciais', () => {
  for (const valor of ['1.234,56', '1234,56', '1234.56']) {
    assert.equal(tela.lerRenda(valor), 1234.56);
    assert.equal(servidor.formatarMoeda(tela.lerRenda(valor)), 'R$ 1.234,56');
  }
  assert.equal(tela.rendaParaCampo(0), '0,00');
  for (const valor of ['mil', '', '12 reais', '1e3', '-2', '2,055', '1,2,3']) {
    assert.ok(Number.isNaN(tela.lerRenda(valor)));
  }
  for (const valor of [NaN, 'mil', -1, 0.123]) {
    assert.throws(() => servidor.validarRendimento_(valor));
  }
});

test('Períodos e datas numéricas válidas', () => {
  for (const validar of [tela.periodoValido, servidor.periodoValido_]) {
    assert.equal(validar('12/2026', '01/2027'), true);
    assert.equal(validar('01/2027', '12/2026'), false);
    assert.equal(validar('00/2026', '13/2026'), false);
  }
  assert.equal(servidor.formatarDataNumerica_('2027-01-08'), '08/01/2027');
  assert.throws(() => servidor.formatarDataNumerica_('2027-02-29'));
});

test('Moradores com idade inteira e ocupação padronizada, inclusive com renda zero', () => {
  const morador = { idade: '0', ocupacao: 'sEM   rENDA', rendimento: 0 };
  const validar = idade => servidor.normalizarDados_({ membros: [{ ...morador, idade }] }, 'II');
  assert.equal(validar('0').membros[0].ocupacao, 'Sem Renda');
  for (const idade of ['doze', '-1', '1.5', '121', '']) assert.throws(() => validar(idade));
});

test('Relato pessoal, endereço eletrônico e escolhas permanecem intactos', () => {
  const dados = {
    nome: '  mArIa   dA silva ', relato: '  Eu escrevi  ASSIM.\nMinha história.  ',
    liderEmail: 'Contato+Teste@example.org', autodeclaracao: 'INDÍGENA'
  };
  const resultado = servidor.normalizarDados_(dados, 'VIII');
  assert.equal(resultado.nome, 'Maria Da Silva');
  for (const chave of ['relato', 'liderEmail', 'autodeclaracao']) {
    assert.equal(resultado[chave], dados[chave]);
  }
});

test('O modelo do Anexo IV recebe somente a renda numérica e a data abreviada', () => {
  let html;
  servidor.MimeType = { HTML: 'text/html', PDF: 'application/pdf' };
  servidor.Utilities = {
    newBlob(conteudo) {
      html = conteudo;
      return { getAs() { return this; }, setName() { return this; }, getBytes() { return []; } };
    },
    base64Encode() { return ''; }
  };
  const dados = {
    nomeDeclarante: 'aNa   de sOUZA', periodoInicio: '10/2026', periodoFim: '12/2026',
    atividade: 'tRaBALHO autôNOMO', rendimentoMedio: 1234.56,
    cidade: 'uBERaba/mg', dataAssinatura: '2027-01-08'
  };
  const resposta = servidor.gerarPdfAnexo({ nivel: 'TECNICO', anexo: 'IV', dados });
  assert.equal(resposta.sucesso, true, resposta.erro);
  assert.ok(html.includes('Ana De Souza'));
  assert.ok(html.includes('R$ 1.234,56</strong>.'));
  assert.ok(html.includes('Uberaba/MG, 08/01/2027.'));
  assert.doesNotMatch(html, /assinador\.iti\.br/i);
});
