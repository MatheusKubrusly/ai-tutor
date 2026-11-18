import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../plugins/tutor/scripts/bloquear-edicao-por-script.mjs', import.meta.url));
// Fora da pasta temporária, que o gancho libera
const REPOSITORIO = join('/', 'repositorios', 'projeto');

// O código 2 barra; um JSON com "ask" pede aprovação; nada na saída deixa passar
function resultado(command) {
  const saida = spawnSync(process.execPath, [SCRIPT], {
    input: JSON.stringify({ tool_name: 'Bash', cwd: REPOSITORIO, tool_input: { command } }),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: REPOSITORIO },
  });
  if (saida.status === 2) return { decisao: 'barra', mensagem: saida.stderr };
  assert.equal(saida.status, 0);
  return { decisao: saida.stdout ? JSON.parse(saida.stdout).hookSpecificOutput.permissionDecision : 'passa' };
}
const decisao = (command) => resultado(command).decisao;

test('texto entre aspas não conta como gravação', () => {
  const comandos = [
    "gh project item-list 7 --format json --jq '.items[] | select(.content.number >= 13)'",
    'git commit -m "a > b"',
    'echo "sed -i não roda aqui"',
    'node -e "console.log(1 > 0)"',
  ];
  for (const command of comandos) {
    assert.equal(decisao(command), 'passa', command);
  }
});

test('as variáveis definidas no próprio comando são trocadas pelo valor', () => {
  assert.equal(decisao(`d=${join(tmpdir(), 'rascunho')} && gh issue view 5 > "$d/issue.md"`), 'passa');
  assert.equal(decisao('d=. && echo oi > "$d/arquivo.md"'), 'barra');
});

test('uma variável desconhecida no destino barra, com uma mensagem que diz o que fazer', () => {
  const { decisao: resposta, mensagem } = resultado('gh issue view 5 > "$PASTA/issue.md"');
  assert.equal(resposta, 'barra');
  assert.match(mensagem, /"\$PASTA\/issue\.md" usa uma variável que o comando não define/);
  assert.match(mensagem, /caminho por extenso/);
});

test('o que já era barrado continua barrado', () => {
  const comandos = [
    'sed -i "s/a/b/" README.md',
    'perl -pi -e "s/a/b/" README.md',
    'echo oi > README.md',
    'echo oi | tee -a docs/nota.md',
    'python3 -c "open(\'x\', \'w\')"',
    'cat a 2>&1 >> saida.log',
    'bash -c "echo oi > README.md"',
  ];
  for (const command of comandos) {
    assert.equal(decisao(command), 'barra', command);
  }
});

test('o que já passava continua passando', () => {
  const comandos = [
    'echo oi > /dev/null',
    'ls 2>&1',
    `echo oi > ${join(tmpdir(), 'x.md')}`,
    "cat <<'EOF'\na > b\nEOF",
    'sed -n "1,5p" README.md',
    'git status',
  ];
  for (const command of comandos) {
    assert.equal(decisao(command), 'passa', command);
  }
});

test('cp, mv, patch e git apply com destino no repositório pedem aprovação', () => {
  for (const command of ['cp /tmp/a.md docs/', 'mv a.md b.md', 'patch -p1 < mudanca.diff', 'git apply mudanca.diff']) {
    assert.equal(decisao(command), 'ask', command);
  }
  assert.equal(decisao(`cp README.md ${join(tmpdir(), 'copia.md')}`), 'passa');
});
