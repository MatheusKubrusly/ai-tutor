import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../plugins/tutor/scripts/provisorios/avisar-mudanca-no-nucleo.mjs', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'avisar-nucleo-'));
after(() => rmSync(base, { recursive: true, force: true }));

// Um computador falso: a pasta pessoal, a configuração do Claude Code e os arquivos do núcleo
const casa = join(base, 'casa');
const protocolo = join(casa, 'Repositories', 'ai-tutor', 'protocolo');
const PROVISORIO = join(protocolo, 'nucleo-provisorio.md');
const [NUCLEO, REGRAS, ACELERADA] = ['nucleo.md', 'regras-de-trabalho.md', 'implementacao-acelerada.md'].map((nome) => join(protocolo, nome));
const configuracao = join(base, 'configuracao');
const outroProjeto = join(base, 'outro-projeto');
mkdirSync(protocolo, { recursive: true });
mkdirSync(configuracao, { recursive: true });
mkdirSync(outroProjeto, { recursive: true });

// Antes da troca da #3, o CLAUDE.md importa o provisório; depois, os três arquivos novos
function importar(...arquivos) {
  const linhas = arquivos.map((arquivo) => `@${arquivo.replace(casa, '~')}`);
  writeFileSync(join(configuracao, 'CLAUDE.md'), `# Regras\n\n${linhas.join('\n')}\n`);
}

const ORIGINAL = '# Núcleo\n\n- Regra um.\n- Regra dois.\n';
let sessoes = 0;

function rodar(hook_event_name, session_id, { source = 'startup' } = {}) {
  const resultado = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({ session_id, cwd: outroProjeto, hook_event_name, source, prompt: 'oi' }),
    encoding: 'utf8',
    env: { ...process.env, HOME: casa, CLAUDE_CONFIG_DIR: configuracao, CLAUDE_PROJECT_DIR: outroProjeto },
  });
  assert.equal(resultado.status, 0);
  return resultado.stdout ? JSON.parse(resultado.stdout) : null;
}

// Uma sessão nova; sem argumentos, aberta antes da troca, com o provisório original
function abrirSessao(...importacoes) {
  if (!importacoes.length) {
    writeFileSync(PROVISORIO, ORIGINAL);
    importacoes.push(PROVISORIO);
  }
  importar(...importacoes);
  const sessao = `sessao-${++sessoes}`;
  assert.equal(rodar('SessionStart', sessao), null);
  return sessao;
}

// Os três arquivos novos, como ficam depois da troca
function escreverNovos() {
  writeFileSync(NUCLEO, '# Núcleo definitivo\n\n- Regra do núcleo.\n');
  writeFileSync(REGRAS, '# Regras de trabalho\n\n- Regra de trabalho.\n');
  writeFileSync(ACELERADA, '# Implementação acelerada\n\n- Regra da fase.\n');
}

test('núcleo igual: nada é acrescentado', () => {
  const sessao = abrirSessao();
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('antes da troca, o provisório mudou: o aviso sai uma vez só, com as linhas que saíram e as que entraram', () => {
  const sessao = abrirSessao();
  writeFileSync(PROVISORIO, '# Núcleo\n\n- Regra um.\n- Regra dois, revista.\n- Regra três.\n');
  const resposta = rodar('UserPromptSubmit', sessao);
  const contexto = resposta.hookSpecificOutput.additionalContext;
  assert.equal(resposta.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(contexto, /Siga a versão nova/);
  assert.match(contexto, /Mudou .*nucleo-provisorio\.md\.\nLinhas que saíram:\n- - Regra dois\.\nLinhas que entraram:\n\+ - Regra dois, revista\.\n\+ - Regra três\./);
  assert.doesNotMatch(contexto, /Regra um/);
  assert.match(resposta.systemMessage, /núcleo mudou/);
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('sessão sem cópia guardada: guarda e não avisa', () => {
  writeFileSync(PROVISORIO, ORIGINAL);
  importar(PROVISORIO);
  assert.equal(rodar('UserPromptSubmit', 'sessao-sem-inicio'), null);
  writeFileSync(PROVISORIO, `${ORIGINAL}- Regra nova.\n`);
  assert.match(rodar('UserPromptSubmit', 'sessao-sem-inicio').hookSpecificOutput.additionalContext, /\+ - Regra nova\./);
});

test('compactar conta como reinício: guarda a versão nova sem avisar', () => {
  const sessao = abrirSessao();
  writeFileSync(PROVISORIO, `${ORIGINAL}- Regra nova.\n`);
  assert.equal(rodar('SessionStart', sessao, { source: 'compact' }), null);
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('na troca da #3, o aviso diz que o provisório deixou de valer e manda ler os três arquivos novos', () => {
  const sessao = abrirSessao();
  escreverNovos();
  importar(NUCLEO, REGRAS, ACELERADA);
  rmSync(PROVISORIO);
  const contexto = rodar('UserPromptSubmit', sessao).hookSpecificOutput.additionalContext;
  assert.match(contexto, /Deixaram de ser importados, e não valem mais:\n- .*nucleo-provisorio\.md/);
  assert.match(contexto, /Passaram a ser importados; leia cada um inteiro e siga o que ele diz:\n- .*nucleo\.md\n- .*regras-de-trabalho\.md\n- .*implementacao-acelerada\.md/);
  assert.doesNotMatch(contexto, /Regra do núcleo/);
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('depois da troca, a mudança num dos arquivos novos gera o aviso só daquele arquivo', () => {
  escreverNovos();
  const sessao = abrirSessao(NUCLEO, REGRAS, ACELERADA);
  writeFileSync(REGRAS, '# Regras de trabalho\n\n- Regra de trabalho, revista.\n');
  const contexto = rodar('UserPromptSubmit', sessao).hookSpecificOutput.additionalContext;
  assert.match(contexto, /Mudou .*regras-de-trabalho\.md\.\nLinhas que saíram:\n- - Regra de trabalho\.\nLinhas que entraram:\n\+ - Regra de trabalho, revista\./);
  assert.doesNotMatch(contexto, /Mudou .*(nucleo|implementacao-acelerada)\.md/);
});

test('as importações em cadeia também são vigiadas', () => {
  escreverNovos();
  writeFileSync(NUCLEO, '# Núcleo definitivo\n\n@regras-de-trabalho.md\n');
  const sessao = abrirSessao(NUCLEO);
  writeFileSync(REGRAS, '# Regras de trabalho\n\n- Regra nova.\n');
  assert.match(rodar('UserPromptSubmit', sessao).hookSpecificOutput.additionalContext, /Mudou .*regras-de-trabalho\.md\.[\s\S]*\+ - Regra nova\./);
});

test('sem importação no CLAUDE.md, a sessão não leu núcleo nenhum, e o gancho não faz nada', () => {
  writeFileSync(join(configuracao, 'CLAUDE.md'), '# Regras\n\nSem importações.\n');
  assert.equal(rodar('SessionStart', 'sessao-sem-nucleo'), null);
  assert.equal(rodar('UserPromptSubmit', 'sessao-sem-nucleo'), null);
});
