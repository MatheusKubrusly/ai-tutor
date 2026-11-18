#!/usr/bin/env node
// Barra os comandos do git que apagam ou trocam trabalho ainda não gravado, que levam para o commit
// arquivos de outras sessões, que pulam as conferências automáticas ou que reescrevem o histórico
// já publicado. Vale em qualquer repositório e em qualquer sessão: quando um deles for mesmo
// necessário, o Matheus o roda no terminal do VS Code, depois de conferir que nenhuma sessão tem
// trabalho não gravado.
// É chamado pelo Claude Code antes de cada comando Bash (hooks/hooks.json).

import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { lerComando } from './ler-comando.mjs';

const APAGA = 'apaga ou troca trabalho ainda não gravado, seu ou de outra sessão que trabalhe na mesma pasta';
const LEVA = 'leva para o commit arquivos que podem ser de outras sessões que trabalham na mesma pasta';
const PULA = 'pula as conferências automáticas do git';
const REESCREVE = 'reescreve o histórico que já está publicado no GitHub';

const NO_TERMINAL = 'Se ele for mesmo necessário, peça ao Matheus que o rode no terminal do VS Code, depois de conferir que nenhuma sessão tem trabalho não gravado.';
const PELO_NOME = 'Faça o `git add` só dos seus arquivos, citando cada um pelo nome.';
const SEM_PULAR = 'Rode o comando sem essa opção e corrija o que a conferência apontar.';
const COMMIT_NOVO = 'Faça um commit novo com a correção, sem reescrever o que já foi publicado.';

// Opções do git que vêm antes do subcomando e levam um valor na palavra seguinte
const OPCOES_COM_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);

function ehPasta(caminho) {
  try {
    return statSync(caminho).isDirectory();
  } catch {
    return false;
  }
}

// O commit atual já está num ramo publicado
function publicado(pasta) {
  const resultado = spawnSync('git', ['-C', pasta, 'branch', '-r', '--contains', 'HEAD'], { encoding: 'utf8' });
  return resultado.status === 0 && resultado.stdout.trim() !== '';
}

// Devolve [risco, o que fazer] quando o subcomando deve ser barrado, ou null
function conferir(subcomando, palavras, pasta) {
  const argumentos = palavras.map(({ texto }) => texto);
  const tem = (...nomes) => argumentos.some((argumento) => nomes.includes(argumento));
  // Opção curta, inclusive juntada com outras (o "a" de -am)
  const curta = (letra) => argumentos.some((argumento) => /^-[a-zA-Z]+$/.test(argumento) && argumento.includes(letra));
  const caminhos = palavras.filter(({ texto }) => !texto.startsWith('-'));

  switch (subcomando) {
    case 'stash':
      return ['list', 'show'].includes(argumentos[0]) ? null : [APAGA, NO_TERMINAL];
    case 'reset':
      return tem('--hard') ? [APAGA, NO_TERMINAL] : null;
    case 'clean':
      return tem('--force') || curta('f') ? [APAGA, NO_TERMINAL] : null;
    case 'checkout':
    case 'switch':
    case 'pull':
    case 'merge':
    case 'rebase':
    case 'cherry-pick':
      return [APAGA, NO_TERMINAL];
    case 'restore':
      return tem('--staged', '-S') && !tem('--worktree', '-W') ? null : [APAGA, NO_TERMINAL];
    case 'add': {
      const muitos = caminhos.some(({ texto, padrao }) => padrao || ehPasta(resolve(pasta, texto)));
      return tem('-A', '--all', '-u', '--update') || muitos ? [LEVA, PELO_NOME] : null;
    }
    case 'commit':
      if (tem('--all') || curta('a')) return [LEVA, PELO_NOME];
      if (tem('--no-verify') || curta('n')) return [PULA, SEM_PULAR];
      return tem('--amend') && publicado(pasta) ? [REESCREVE, COMMIT_NOVO] : null;
    case 'push': {
      if (tem('--no-verify')) return [PULA, SEM_PULAR];
      const forca = argumentos.some((argumento) => /^--force(-with-lease|-if-includes)?(=|$)/.test(argumento));
      const refspecForcado = caminhos.some(({ texto }) => texto.startsWith('+'));
      return forca || curta('f') || refspecForcado ? [REESCREVE, COMMIT_NOVO] : null;
    }
    default:
      return null;
  }
}

function negar(trecho, risco, oQueFazer) {
  const motivo = `O comando \`${trecho}\` foi barrado: ele ${risco}. ${oQueFazer}`;
  const resposta = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: motivo } };
  process.stdout.write(JSON.stringify(resposta));
  process.exit(0);
}

try {
  const dados = JSON.parse(readFileSync(0, 'utf8'));
  for (const { pasta: pastaDoComando, palavras } of lerComando(dados.tool_input?.command ?? '', { pasta: dados.cwd || process.cwd() })) {
    if (palavras[0]?.texto !== 'git') continue;
    let pasta = pastaDoComando;
    const resto = palavras.slice(1);
    while (resto[0]?.texto.startsWith('-')) {
      const opcao = resto.shift().texto;
      const valor = OPCOES_COM_VALOR.has(opcao) ? resto.shift() : null;
      if (opcao === '-C' && valor) pasta = resolve(pasta, valor.texto);
    }
    const [subcomando, ...argumentos] = resto;
    const motivo = conferir(subcomando?.texto, argumentos, pasta);
    if (motivo) negar(palavras.map(({ texto }) => texto).join(' '), ...motivo);
  }
} catch {
  // Se a entrada não puder ser lida, segue o fluxo normal: o gancho não pode travar o trabalho
}
process.exit(0);
