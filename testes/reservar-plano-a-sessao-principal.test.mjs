import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../plugins/tutor/scripts/provisorios/reservar-plano-a-sessao-principal.mjs', import.meta.url));
const APROVACAO = fileURLToPath(new URL('../plugins/tutor/scripts/pedir-aprovacao-do-plano.mjs', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'reservar-plano-'));
after(() => rmSync(base, { recursive: true, force: true }));

// Um repositório do método se reconhece pelo núcleo definitivo (na trava) e pelo marketplace do
// plugin (no gancho de aprovação), e não pelo nome da pasta
function repositorioFalso(...partes) {
  const raiz = join(base, ...partes);
  mkdirSync(join(raiz, 'docs'), { recursive: true });
  mkdirSync(join(raiz, 'protocolo'), { recursive: true });
  mkdirSync(join(raiz, '.claude-plugin'), { recursive: true });
  writeFileSync(join(raiz, 'protocolo', 'nucleo.md'), '');
  writeFileSync(join(raiz, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'ai-tutor' }));
  return raiz;
}
const repositorio = repositorioFalso('ai-tutor');
const PLANO = join(repositorio, 'docs', 'plano-do-metodo.md');
const CENARIOS = join(repositorio, 'docs', 'cenarios-de-interacao.md');

function conversa(nome, ...registros) {
  const arquivo = join(base, `${nome}.jsonl`);
  writeFileSync(arquivo, registros.map((registro) => JSON.stringify(registro)).join('\n') + '\n');
  return arquivo;
}
const titulo = (customTitle) => ({ type: 'custom-title', customTitle, sessionId: 'teste' });
const fala = (content) => ({ type: 'user', message: { role: 'user', content } });

const CONVERSAS = {
  principal: conversa('principal', titulo('ai-tutor · sessão principal')),
  area: conversa('area', titulo('ai-tutor · plugin')),
  semNome: conversa('sem-nome', fala('oi')),
  nomeNoTexto: conversa(
    'nome-no-texto',
    fala('Só a "ai-tutor · sessão principal" edita o plano.'),
    { type: 'user', subtype: 'custom-title', customTitle: 'ai-tutor · sessão principal' }
  ),
  renomeadaParaArea: conversa('renomeada-para-area', titulo('ai-tutor · sessão principal'), titulo('ai-tutor · plugin')),
  renomeadaParaPrincipal: conversa('renomeada-para-principal', titulo('ai-tutor · plugin'), titulo('ai-tutor · sessão principal')),
  inexistente: join(base, 'nao-existe.jsonl'),
};

function rodar(transcript_path, tool_name, tool_input, script = SCRIPT, cwd = repositorio) {
  const entrada = { session_id: 'teste', transcript_path, cwd, hook_event_name: 'PreToolUse', tool_name, tool_input };
  const resultado = spawnSync(process.execPath, [script], {
    input: JSON.stringify(entrada),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: repositorio },
  });
  assert.equal(resultado.status, 0);
  return resultado.stdout ? JSON.parse(resultado.stdout).hookSpecificOutput : null;
}
const decisao = (...argumentos) => rodar(...argumentos)?.permissionDecision ?? 'passa';

test('a sessão principal edita o plano e a árvore de cenários', () => {
  assert.equal(decisao(CONVERSAS.principal, 'Edit', { file_path: PLANO }), 'passa');
  assert.equal(decisao(CONVERSAS.principal, 'Write', { file_path: CENARIOS }), 'passa');
});

test('as outras sessões são barradas no plano e na árvore de cenários', () => {
  for (const nome of ['area', 'semNome', 'nomeNoTexto', 'renomeadaParaArea', 'inexistente']) {
    assert.equal(decisao(CONVERSAS[nome], 'Edit', { file_path: PLANO }), 'deny', nome);
    assert.equal(decisao(CONVERSAS[nome], 'Write', { file_path: CENARIOS }), 'deny', nome);
  }
});

test('vale o último nome dado à sessão', () => {
  assert.equal(decisao(CONVERSAS.renomeadaParaPrincipal, 'Edit', { file_path: PLANO }), 'passa');
});

test('a mensagem explica a regra e manda propor a mudança na issue', () => {
  const { permissionDecisionReason } = rodar(CONVERSAS.area, 'Edit', { file_path: PLANO });
  assert.match(permissionDecisionReason, /Esta sessão se chama "ai-tutor · plugin"/);
  assert.match(permissionDecisionReason, /comentário na issue/);
  assert.match(rodar(CONVERSAS.semNome, 'Edit', { file_path: PLANO }).permissionDecisionReason, /não tem nome/);
});

test('as outras sessões editam os demais arquivos e a cópia do plano', () => {
  const arquivos = [join(repositorio, 'README.md'), join(repositorio, 'protocolo', 'nucleo-provisorio.md'), join(homedir(), '.claude', 'plans', 'copia.md')];
  for (const file_path of arquivos) {
    assert.equal(decisao(CONVERSAS.area, 'Edit', { file_path }), 'passa', file_path);
  }
});

test('no terminal, as outras sessões não alteram o plano nem a árvore de cenários', () => {
  const barrados = [
    'cp rascunho.md docs/plano-do-metodo.md',
    'cp rascunho.md docs/plano-do-metodo.md 2>&1',
    `cp ${join(base, 'plano-do-metodo.md')} docs/`,
    `cp ${join(base, 'plano-do-metodo.md')} docs`,
    'mv docs/cenarios-de-interacao.md velho.md',
    'rm docs/plano-do-metodo.md',
    'rm -rf docs',
    'git rm docs/cenarios-de-interacao.md',
    'git mv docs/plano-do-metodo.md docs/plano.md',
    'git checkout -- docs/plano-do-metodo.md',
    'git restore .',
    'git status && cd docs && rm plano-do-metodo.md',
  ];
  for (const command of barrados) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'deny', command);
  }
});

test('no terminal, os demais comandos passam', () => {
  const permitidos = [
    'git status',
    `cp docs/plano-do-metodo.md ${join(base, 'copia.md')}`,
    'git restore README.md',
    'echo "rm docs/plano-do-metodo.md"',
    "gh issue comment 13 --body-file - <<'EOF'\nrm docs/plano-do-metodo.md\nEOF",
  ];
  for (const command of permitidos) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'passa', command);
  }
});

test('no terminal, a sessão principal traz de volta a cópia aprovada do plano', () => {
  const command = `cp ${join(homedir(), '.claude', 'plans', 'copia.md')} docs/plano-do-metodo.md`;
  assert.equal(decisao(CONVERSAS.principal, 'Bash', { command }), 'passa');
});

test('no terminal, padrões e chaves não escapam', () => {
  const barrados = [
    'rm docs/*.md',
    'git checkout -- docs/*.md',
    'mv docs/plano-do-metodo.md{,.bak}',
    'rm docs/plano-do-metodo.m?',
    'rm docs/[cp]*.md',
    'rm -r d*',
    `cp ${join(base, 'rascunho')}/*.md docs/`,
  ];
  for (const command of barrados) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'deny', command);
  }
  const permitidos = ['echo "docs/*.md"', 'ls docs/*.md', 'rm docs/*.tmp', "rm 'docs/*.md'"];
  for (const command of permitidos) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'passa', command);
  }
});

test('no terminal, outros programas que alteram arquivos também são barrados', () => {
  const barrados = [
    'cp -t docs rascunho.md plano-do-metodo.md',
    'cp --target-directory=docs plano-do-metodo.md',
    'rsync -a rascunho.md docs/plano-do-metodo.md',
    `rsync -a --delete ${join(base, 'rascunho')}/ docs/`,
    'ln -sf rascunho.md docs/cenarios-de-interacao.md',
    'install -m 644 rascunho.md docs/plano-do-metodo.md',
    'truncate -s 0 docs/plano-do-metodo.md',
    'dd if=/dev/zero of=docs/plano-do-metodo.md count=1',
    'find docs -name "*.md" -delete',
    'find . -name plano-do-metodo.md -exec rm {} +',
    "bash -c 'rm docs/plano-do-metodo.md'",
    'sh -c "git restore docs"',
    'zsh -lc "cd docs && truncate -s 0 cenarios-de-interacao.md"',
    'eval rm docs/cenarios-de-interacao.md',
  ];
  for (const command of barrados) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'deny', command);
  }
  const permitidos = [
    `cp -t ${join(base, 'copias')} docs/plano-do-metodo.md`,
    `rsync -a docs/ ${join(base, 'copias')}/`,
    'find docs -name "*.md"',
    `find ${join(base, 'rascunho')} -delete`,
    "bash -c 'git status'",
    'bash script.sh',
  ];
  for (const command of permitidos) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'passa', command);
  }
});

test('no terminal, as variáveis definidas no próprio comando não escapam', () => {
  const barrados = [
    'd=docs; rm "$d/plano-do-metodo.md"',
    'd=docs && cp rascunho.md "$d"/plano-do-metodo.md',
    'f=plano-do-metodo; bash -c "truncate -s 0 docs/$f.md"',
  ];
  for (const command of barrados) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'deny', command);
  }
});

test('o repositório é reconhecido pelo conteúdo, e não pelo nome da pasta', () => {
  const clone = repositorioFalso('clone-com-outro-nome');
  assert.equal(decisao(CONVERSAS.area, 'Edit', { file_path: join(clone, 'docs', 'plano-do-metodo.md') }), 'deny');
  const semNucleo = join(base, 'sem-nucleo', 'ai-tutor');
  mkdirSync(join(semNucleo, 'docs'), { recursive: true });
  assert.equal(decisao(CONVERSAS.area, 'Edit', { file_path: join(semNucleo, 'docs', 'plano-do-metodo.md') }), 'passa');
});

// Um repositório do método com git, um remoto falso (o papel do GitHub), um commit publicado e dois
// locais; com um ramo, os commits locais ficam nele
function repositorioComGit(nome = 'com-git', ramo = null) {
  const raiz = repositorioFalso(nome);
  const remoto = join(base, `${nome}-remoto.git`);
  const autor = { GIT_AUTHOR_NAME: 'Teste', GIT_AUTHOR_EMAIL: 'teste@exemplo.com', GIT_COMMITTER_NAME: 'Teste', GIT_COMMITTER_EMAIL: 'teste@exemplo.com' };
  const git = (...argumentos) => {
    const resultado = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...argumentos], {
      cwd: raiz,
      encoding: 'utf8',
      env: { ...process.env, ...autor },
    });
    assert.equal(resultado.status, 0, resultado.stderr);
  };
  spawnSync('git', ['init', '--bare', '-q', remoto]);
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', remoto);
  for (const mensagem of ['primeiro', 'segundo', 'terceiro']) {
    writeFileSync(join(raiz, `${mensagem}.md`), mensagem);
    git('add', `${mensagem}.md`);
    git('commit', '-q', '-m', mensagem);
    if (mensagem === 'primeiro') {
      git('push', '-q', 'origin', 'main');
      if (ramo) git('checkout', '-q', '-b', ramo);
    }
  }
  return raiz;
}

test('fora da sessão principal, o git push é barrado nos repositórios do método', () => {
  const comandos = ['git push', 'git push origin abc123:main', `git -C ${repositorio} push`, "bash -c 'git push'", 'git status && git push origin main'];
  for (const command of comandos) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }), 'deny', command);
    assert.equal(decisao(CONVERSAS.semNome, 'Bash', { command }), 'deny', command);
  }
  assert.match(rodar(CONVERSAS.area, 'Bash', { command: 'git push' }).permissionDecisionReason, /só a sessão principal .* faz push no main.*ramo próprio/);
  const outroProjeto = join(base, 'outro-projeto');
  mkdirSync(outroProjeto, { recursive: true });
  assert.equal(decisao(CONVERSAS.area, 'Bash', { command: 'git push' }, SCRIPT, outroProjeto), 'passa');
});

test('fora da sessão principal, o push do ramo da própria issue passa, e o push no main continua barrado', () => {
  const noRamo = repositorioComGit('ramo-da-issue', 'issue-19');
  for (const command of ['git push', 'git push -u origin issue-19', 'git push origin HEAD', 'git push origin @', 'git push origin issue-19:issue-19']) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }, SCRIPT, noRamo), 'passa', command);
  }
  const noMainPorOutroNome = ['git push origin @:main', "git push origin 'refs/heads/*'", "git push origin 'refs/heads/*:refs/heads/*'"];
  for (const command of ['git push origin main', 'git push origin issue-19:main', 'git push origin HEAD:refs/heads/main', 'git push --all origin', ...noMainPorOutroNome]) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }, SCRIPT, noRamo), 'deny', command);
  }
  const noMain = repositorioComGit('no-main');
  for (const command of ['git push', 'git push origin HEAD', 'git push origin @']) {
    assert.equal(decisao(CONVERSAS.area, 'Bash', { command }, SCRIPT, noMain), 'deny', command);
  }
});

test('na sessão principal, o git push pede aprovação e mostra os commits que vão subir', () => {
  const raiz = repositorioComGit();
  const tudo = rodar(CONVERSAS.principal, 'Bash', { command: 'git push origin main' }, SCRIPT, raiz);
  assert.equal(tudo.permissionDecision, 'ask');
  assert.match(tudo.permissionDecisionReason, /segundo/);
  assert.match(tudo.permissionDecisionReason, /terceiro/);
  assert.doesNotMatch(tudo.permissionDecisionReason, /primeiro/);
  const parte = rodar(CONVERSAS.principal, 'Bash', { command: 'git push origin HEAD~1:main' }, SCRIPT, raiz);
  assert.match(parte.permissionDecisionReason, /segundo/);
  assert.doesNotMatch(parte.permissionDecisionReason, /terceiro/);
});

test('juntos, os dois ganchos pedem aprovação à sessão principal e negam às outras sessões', () => {
  // Quando um gancho nega e outro pede aprovação, a negação vence
  const conjunta = (conversa, file_path) => {
    const decisoes = [SCRIPT, APROVACAO].map((script) => rodar(conversa, 'Edit', { file_path }, script)?.permissionDecision);
    if (decisoes.includes('deny')) return 'deny';
    return decisoes.includes('ask') ? 'ask' : 'passa';
  };
  for (const arquivo of [PLANO, CENARIOS]) {
    assert.equal(conjunta(CONVERSAS.principal, arquivo), 'ask', arquivo);
    assert.equal(conjunta(CONVERSAS.area, arquivo), 'deny', arquivo);
  }
});
