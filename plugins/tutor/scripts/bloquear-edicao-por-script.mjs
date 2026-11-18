#!/usr/bin/env node
// Bloqueia comandos de terminal que gravam em arquivos do repositório por fora
// das ferramentas Edit e Write, para que toda mudança apareça no diff, e pede
// aprovação para os que trazem arquivos para dentro dele (cp, mv, patch, git apply).
// Lê o comando com ler-comando.mjs, como o terminal leria: texto entre aspas não conta como
// gravação, e as variáveis definidas no próprio comando são trocadas pelo valor.
// É chamado pelo Claude Code antes de cada comando Bash (hooks/hooks.json).
// Código 2 bloqueia o comando; código 0 deixa passar.

import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { lerComando, semCorpoDosHeredocs } from './ler-comando.mjs';

// Código na linha de comando que grava arquivo (procurado no texto, porque fica dentro de aspas)
const PROIBIDOS = [
  { padrao: /\bpython3?\b[^|;&]*(open\([^)]*,\s*(mode\s*=\s*)?['"][wax]|write_text|write_bytes)/, nome: 'Python gravando arquivo' },
  { padrao: /\bnode\b[^|;&]*\b(writeFile|appendFile)/, nome: 'Node gravando arquivo' },
];

// Opção que edita o arquivo no lugar: -i, -i.bak, -pi, -Ei, --in-place
const EDITA_NO_LUGAR = /^(-[a-zA-Z]*i|--in-place)/;

// Destinos que não são arquivos do repositório
const LIBERADOS = ['/dev/null', '/dev/stdout', '/dev/stderr'];

function bloquear(motivo) {
  process.stderr.write(
    `Bloqueado: ${motivo}. Arquivos do repositório só são alterados com as ferramentas Edit e Write, ` +
      'para que o Matheus veja o diff (núcleo provisório, "Como editar os arquivos").\n'
  );
  process.exit(2);
}

function pedirAprovacao(motivo) {
  const resposta = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: motivo } };
  process.stdout.write(JSON.stringify(resposta));
  process.exit(0);
}

try {
  const dados = JSON.parse(readFileSync(0, 'utf8'));
  const comando = dados.tool_input?.command ?? '';
  const raiz = process.env.CLAUDE_PROJECT_DIR || dados.cwd || process.cwd();
  const dentroDoRepositorio = (caminho) =>
    (caminho === raiz || caminho.startsWith(raiz + sep)) && !caminho.startsWith(tmpdir() + sep);

  for (const { padrao, nome } of PROIBIDOS) {
    if (padrao.test(semCorpoDosHeredocs(comando))) bloquear(`o comando usa ${nome}`);
  }

  for (const { pasta, palavras, redirecionamentos } of lerComando(comando, { pasta: dados.cwd || raiz })) {
    const [programa, ...argumentos] = palavras.map(({ texto }) => texto);
    if ((programa === 'sed' || programa === 'perl') && argumentos.some((argumento) => EDITA_NO_LUGAR.test(argumento))) {
      bloquear(`o comando usa \`${programa} -i\``);
    }

    // Gravações: redirecionamentos de saída (>, >>, &>) e os arquivos do tee
    const gravacoes = redirecionamentos.filter(({ operador }) => operador.includes('>')).map(({ alvo }) => alvo);
    if (programa === 'tee') gravacoes.push(...palavras.slice(1).filter(({ texto }) => !texto.startsWith('-')));
    for (const { texto, bruto, desconhecida } of gravacoes) {
      if (desconhecida) {
        bloquear(
          `o destino ${bruto} usa uma variável que o comando não define, e o gancho não sabe para onde ele aponta. ` +
            'Escreva o caminho por extenso, ou defina a variável no próprio comando, ou use a ferramenta Write'
        );
      }
      if (!LIBERADOS.includes(texto) && dentroDoRepositorio(resolve(pasta, texto))) bloquear(`o comando grava em ${texto}`);
    }

    // Comandos que trazem arquivos para dentro do repositório sem passar pela comparação
    const aplica = programa === 'patch' || (programa === 'git' && argumentos[0] === 'apply');
    if (aplica || programa === 'cp' || programa === 'mv') {
      const destino = aplica ? pasta : resolve(pasta, argumentos.filter((argumento) => !argumento.startsWith('-')).at(-1) ?? '');
      if (dentroDoRepositorio(destino)) {
        const nome = programa === 'git' ? 'git apply' : programa;
        pedirAprovacao(`${nome} altera arquivos do repositório sem passar pela comparação; confira o comando antes de aprovar`);
      }
    }
  }
} catch {
  // Se a entrada não puder ser lida, não bloqueia: o hook não pode travar o trabalho
}
process.exit(0);
