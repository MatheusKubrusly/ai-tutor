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

// Um computador falso: a pasta pessoal, a configuração do Claude Code que importa o núcleo e o núcleo
const casa = join(base, 'casa');
const repositorio = join(casa, 'Repositories', 'ai-tutor');
const NUCLEO = join(repositorio, 'protocolo', 'nucleo-provisorio.md');
const configuracao = join(base, 'configuracao');
const outroProjeto = join(base, 'outro-projeto');
mkdirSync(join(repositorio, 'protocolo'), { recursive: true });
mkdirSync(configuracao, { recursive: true });
mkdirSync(outroProjeto, { recursive: true });
writeFileSync(join(configuracao, 'CLAUDE.md'), '# Regras\n\n@~/Repositories/ai-tutor/protocolo/nucleo-provisorio.md\n');

const ORIGINAL = '# Núcleo\n\n- Regra um.\n- Regra dois.\n';
let sessoes = 0;

function rodar(hook_event_name, session_id, { config = configuracao, cwd = outroProjeto, source = 'startup' } = {}) {
  const resultado = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({ session_id, cwd, hook_event_name, source, prompt: 'oi' }),
    encoding: 'utf8',
    env: { ...process.env, HOME: casa, CLAUDE_CONFIG_DIR: config, CLAUDE_PROJECT_DIR: cwd },
  });
  assert.equal(resultado.status, 0);
  return resultado.stdout ? JSON.parse(resultado.stdout) : null;
}

// Uma sessão nova, aberta com o núcleo original
function abrirSessao() {
  writeFileSync(NUCLEO, ORIGINAL);
  const sessao = `sessao-${++sessoes}`;
  assert.equal(rodar('SessionStart', sessao), null);
  return sessao;
}

test('núcleo igual: nada é acrescentado', () => {
  const sessao = abrirSessao();
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('núcleo mudado: o aviso sai uma vez só, com as linhas que saíram e as que entraram', () => {
  const sessao = abrirSessao();
  writeFileSync(NUCLEO, '# Núcleo\n\n- Regra um.\n- Regra dois, revista.\n- Regra três.\n');
  const resposta = rodar('UserPromptSubmit', sessao);
  const contexto = resposta.hookSpecificOutput.additionalContext;
  assert.equal(resposta.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(contexto, /Siga a versão nova/);
  assert.match(contexto, /Linhas que saíram:\n- - Regra dois\./);
  assert.match(contexto, /Linhas que entraram:\n\+ - Regra dois, revista\.\n\+ - Regra três\./);
  assert.doesNotMatch(contexto, /Regra um/);
  assert.match(resposta.systemMessage, /núcleo provisório mudou/);
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('sessão sem cópia guardada: guarda e não avisa', () => {
  writeFileSync(NUCLEO, ORIGINAL);
  assert.equal(rodar('UserPromptSubmit', 'sessao-sem-inicio'), null);
  writeFileSync(NUCLEO, `${ORIGINAL}- Regra nova.\n`);
  assert.match(rodar('UserPromptSubmit', 'sessao-sem-inicio').hookSpecificOutput.additionalContext, /\+ - Regra nova\./);
});

test('compactar conta como reinício: guarda a versão nova sem avisar', () => {
  const sessao = abrirSessao();
  writeFileSync(NUCLEO, `${ORIGINAL}- Regra nova.\n`);
  assert.equal(rodar('SessionStart', sessao, { source: 'compact' }), null);
  assert.equal(rodar('UserPromptSubmit', sessao), null);
});

test('sem a importação no CLAUDE.md, acha o núcleo pela raiz do repositório', () => {
  const semImportacao = join(base, 'configuracao-sem-importacao');
  mkdirSync(semImportacao, { recursive: true });
  writeFileSync(NUCLEO, ORIGINAL);
  const opcoes = { config: semImportacao, cwd: repositorio };
  assert.equal(rodar('SessionStart', 'sessao-no-repositorio', opcoes), null);
  writeFileSync(NUCLEO, `${ORIGINAL}- Regra nova.\n`);
  assert.match(rodar('UserPromptSubmit', 'sessao-no-repositorio', opcoes).hookSpecificOutput.additionalContext, /\+ - Regra nova\./);
});
