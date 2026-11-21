import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../plugins/tutor/scripts/proteger-trabalho-nao-gravado.mjs', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'proteger-'));
after(() => rmSync(base, { recursive: true, force: true }));

const AUTOR = { GIT_AUTHOR_NAME: 'Teste', GIT_AUTHOR_EMAIL: 'teste@exemplo.com', GIT_COMMITTER_NAME: 'Teste', GIT_COMMITTER_EMAIL: 'teste@exemplo.com' };
const repositorio = join(base, 'repositorio');
function git(...argumentos) {
  const resultado = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...argumentos], {
    cwd: repositorio,
    encoding: 'utf8',
    env: { ...process.env, ...AUTOR },
  });
  assert.equal(resultado.status, 0, resultado.stderr);
}

// Um repositório com um remoto falso (o papel do GitHub) e um commit já publicado
const remoto = join(base, 'remoto.git');
spawnSync('git', ['init', '--bare', '-q', remoto]);
mkdirSync(join(repositorio, 'docs'), { recursive: true });
git('init', '-q', '-b', 'main');
git('remote', 'add', 'origin', remoto);
writeFileSync(join(repositorio, 'a.md'), 'a\n');
git('add', 'a.md');
git('commit', '-q', '-m', 'primeiro');
git('push', '-q', 'origin', 'main');

function rodar(command) {
  const resultado = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({ tool_name: 'Bash', cwd: repositorio, tool_input: { command } }),
    encoding: 'utf8',
  });
  assert.equal(resultado.status, 0);
  return resultado.stdout ? JSON.parse(resultado.stdout).hookSpecificOutput : null;
}
const decisao = (command) => rodar(command)?.permissionDecision ?? 'passa';

test('os comandos que apagam trabalho, levam arquivos de outros ou reescrevem o histórico são barrados', () => {
  const barrados = [
    'git stash',
    'git stash push -m guardado',
    'git stash pop',
    'git reset --hard',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'git clean --force',
    'git checkout main',
    'git checkout -- a.md',
    'git checkout .',
    'git switch outro',
    'git restore a.md',
    'git restore .',
    'git restore --staged --worktree a.md',
    'git pull',
    'git merge outro',
    'git rebase main',
    'git cherry-pick abc123',
    'git add -A',
    'git add --all',
    'git add .',
    'git add docs',
    'git add *.md',
    'git add -u',
    'git commit -a -m texto',
    'git commit -am texto',
    'git commit --no-verify -m texto',
    'git commit -n -m texto',
    'git push --no-verify',
    'git push --force',
    'git push -f origin main',
    'git push --force-with-lease',
    'git push origin +main',
    `git -C ${repositorio} stash`,
    "bash -c 'git stash'",
    'git status && git stash',
  ];
  for (const command of barrados) {
    assert.equal(decisao(command), 'deny', command);
  }
});

test('as leituras e os comandos de rotina passam', () => {
  const permitidos = [
    'git stash list',
    'git stash show',
    'git status',
    'git diff',
    'git log --oneline',
    'git fetch',
    'git fetch origin',
    'git restore --staged a.md',
    'git reset a.md',
    'git add a.md',
    'git add docs/nota.md',
    'git commit -m "texto com -a e -n"',
    'git push origin main',
    'echo "git stash"',
  ];
  for (const command of permitidos) {
    assert.equal(decisao(command), 'passa', command);
  }
});

test('o --amend passa num commit só local e é barrado num commit publicado', () => {
  assert.equal(decisao('git commit --amend -m outro'), 'deny');
  writeFileSync(join(repositorio, 'b.md'), 'b\n');
  git('add', 'b.md');
  git('commit', '-q', '-m', 'segundo, só local');
  assert.equal(decisao('git commit --amend -m outro'), 'passa');
});

test('a mensagem explica o risco e diz o que fazer', () => {
  assert.match(rodar('git stash').permissionDecisionReason, /trabalho ainda não gravado.*terminal do VS Code/);
  assert.match(rodar('git add .').permissionDecisionReason, /citando cada um pelo nome/);
  assert.match(rodar('git push --force').permissionDecisionReason, /commit novo/);
});
