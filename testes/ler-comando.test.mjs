import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerComando } from '../plugins/tutor/scripts/ler-comando.mjs';

const ler = (comando, opcoes) => lerComando(comando, { pasta: '/repositorio', ...opcoes });
const textos = (comando) => ler(comando).map(({ palavras }) => palavras.map(({ texto }) => texto));

test('separa os comandos simples e junta os pedaços de cada palavra', () => {
  assert.deepEqual(textos('git status && echo "a b"\'c\' d\\ e; ls | wc -l'), [['git', 'status'], ['echo', 'a bc', 'd e'], ['ls'], ['wc', '-l']]);
});

test('texto entre aspas não vira redirecionamento nem separador', () => {
  const [comando] = ler("gh project item-list 7 --jq '.items[] | select(.n >= 13)'");
  assert.deepEqual(comando.redirecionamentos, []);
  assert.equal(comando.palavras.at(-1).texto, '.items[] | select(.n >= 13)');
  assert.deepEqual(textos('git commit -m "a > b; c"'), [['git', 'commit', '-m', 'a > b; c']]);
});

test('lê os redirecionamentos e ignora as duplicações de saída', () => {
  const [comando] = ler('make 2>&1 >saida.log 2>> erros.log &>/dev/null');
  assert.deepEqual(comando.palavras.map(({ texto }) => texto), ['make']);
  assert.deepEqual(
    comando.redirecionamentos.map(({ operador, alvo }) => [operador, alvo.texto]),
    [['>', 'saida.log'], ['>>', 'erros.log'], ['&>', '/dev/null']]
  );
});

test('ignora o corpo dos heredocs e os comentários', () => {
  assert.deepEqual(textos("cat <<'EOF' > nota.md\nrm -rf / > x\nEOF\necho fim # rm tudo"), [['cat'], ['echo', 'fim']]);
  const [cat] = ler("cat <<'EOF' > nota.md\nrm x\nEOF");
  assert.deepEqual(cat.redirecionamentos.map(({ operador, alvo }) => [operador, alvo.texto]), [['<<', 'EOF'], ['>', 'nota.md']]);
});

test('troca as variáveis definidas no próprio comando e marca as desconhecidas', () => {
  const [gh, echo] = ler('d=/tmp/rascunho && gh issue view 5 > "$d/issue.md"; echo ${d}/a $OUTRA/b \'$d\'');
  assert.equal(gh.redirecionamentos[0].alvo.texto, '/tmp/rascunho/issue.md');
  assert.equal(gh.redirecionamentos[0].alvo.bruto, '"$d/issue.md"');
  assert.deepEqual(
    echo.palavras.slice(1).map(({ texto, desconhecida }) => [texto, desconhecida]),
    [['/tmp/rascunho/a', false], ['/b', true], ['$d', false]]
  );
});

test('VAR=valor antes de um programa só vale para ele, e export define a variável', () => {
  const comandos = ler('d=/x echo "$d"; export e=/y; echo "$e"');
  assert.deepEqual(
    comandos.map(({ palavras }) => palavras.map(({ texto, desconhecida }) => [texto, desconhecida])),
    [[['echo', false], ['', true]], [['export', false], ['e=/y', false]], [['echo', false], ['/y', false]]]
  );
});

test('expande as chaves e marca os padrões só fora das aspas', () => {
  const [mv] = ler('mv docs/plano.md{,.bak}');
  assert.deepEqual(mv.palavras.map(({ texto }) => texto), ['mv', 'docs/plano.md', 'docs/plano.md.bak']);
  const [rm] = ler('rm docs/*.md \'docs/*.md\' "{a,b}"');
  assert.deepEqual(rm.palavras.slice(1).map(({ texto, padrao }) => [texto, padrao]), [['docs/*.md', true], ['docs/*.md', false], ['{a,b}', false]]);
});

test('acompanha o cd e troca o ~ pela pasta pessoal', () => {
  const comandos = ler('cd docs && rm plano.md; cd ~/outro; ls', { variaveis: { HOME: '/casa' } });
  assert.deepEqual(comandos.map(({ pasta }) => pasta), ['/repositorio', '/repositorio/docs', '/repositorio/docs', '/casa/outro']);
});

test('lê como comandos o texto de bash -c, sh -c, zsh -c e eval', () => {
  assert.deepEqual(textos('bash -c \'rm a && cd b\'; zsh -lc "ls"; eval git stash; sh script.sh'), [
    ['bash', '-c', 'rm a && cd b'],
    ['rm', 'a'],
    ['cd', 'b'],
    ['zsh', '-lc', 'ls'],
    ['ls'],
    ['eval', 'git', 'stash'],
    ['git', 'stash'],
    ['sh', 'script.sh'],
  ]);
});

test('substituições de comando contam como desconhecidas', () => {
  const [echo] = ler('echo $(pwd)/a `date` x');
  assert.deepEqual(echo.palavras.map(({ texto, desconhecida }) => [texto, desconhecida]), [['echo', false], ['/a', true], ['', true], ['x', false]]);
});
