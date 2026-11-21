import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../plugins/tutor/scripts/pedir-aprovacao-do-plano.mjs', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'pedir-aprovacao-'));
after(() => rmSync(base, { recursive: true, force: true }));

// O repositório se reconhece pelo marketplace do plugin, e não pelo nome da pasta
function repositorioFalso(pasta, nomeDoMarketplace = 'ai-tutor') {
  mkdirSync(join(pasta, '.claude-plugin'), { recursive: true });
  writeFileSync(join(pasta, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: nomeDoMarketplace }));
  return pasta;
}
const REPOSITORIO = repositorioFalso(join(base, 'ai-tutor'));
const CONFIGURACAO = join(base, 'configuracao');

function decisao(file_path) {
  const resultado = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({ tool_name: 'Edit', cwd: REPOSITORIO, tool_input: { file_path } }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CONFIG_DIR: CONFIGURACAO },
  });
  assert.equal(resultado.status, 0);
  return resultado.stdout ? JSON.parse(resultado.stdout).hookSpecificOutput.permissionDecision : 'passa';
}

test('o plano, a árvore de cenários, as regras e os planos do Claude Code pedem aprovação', () => {
  const arquivos = [
    join(REPOSITORIO, 'docs', 'plano-do-metodo.md'),
    join(REPOSITORIO, 'docs', 'cenarios-de-interacao.md'),
    join(REPOSITORIO, 'protocolo', 'nucleo-provisorio.md'),
    join(CONFIGURACAO, 'plans', 'um-plano.md'),
  ];
  for (const arquivo of arquivos) {
    assert.equal(decisao(arquivo), 'ask', arquivo);
  }
});

test('os demais arquivos não pedem aprovação', () => {
  const arquivos = [
    join(REPOSITORIO, 'README.md'),
    join(REPOSITORIO, 'docs', 'outro-documento.md'),
    join(REPOSITORIO, 'docs', 'cenarios-de-interacao.md.bak'),
    join(REPOSITORIO, 'plugins', 'tutor', 'hooks', 'hooks.json'),
  ];
  for (const arquivo of arquivos) {
    assert.equal(decisao(arquivo), 'passa', arquivo);
  }
});

test('o repositório é reconhecido pelo marketplace, e não pelo nome da pasta', () => {
  const clone = repositorioFalso(join(base, 'clone-com-outro-nome'));
  const worktree = repositorioFalso(join(REPOSITORIO, '.claude', 'worktrees', 'tarefa'));
  for (const raiz of [clone, worktree]) {
    assert.equal(decisao(join(raiz, 'docs', 'plano-do-metodo.md')), 'ask', raiz);
    assert.equal(decisao(join(raiz, 'docs', 'cenarios-de-interacao.md')), 'ask', raiz);
    assert.equal(decisao(join(raiz, 'protocolo', 'nucleo.md')), 'ask', raiz);
  }
  const semMarketplace = join(base, 'sem-marketplace', 'ai-tutor');
  mkdirSync(join(semMarketplace, 'docs'), { recursive: true });
  const outroMarketplace = repositorioFalso(join(base, 'outro-plugin'), 'outro');
  for (const raiz of [semMarketplace, outroMarketplace]) {
    assert.equal(decisao(join(raiz, 'docs', 'plano-do-metodo.md')), 'passa', raiz);
  }
});
