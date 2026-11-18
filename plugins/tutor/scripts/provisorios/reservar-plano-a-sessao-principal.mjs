#!/usr/bin/env node
// Provisório, só para a implementação acelerada: reserva o plano do método e a árvore de
// cenários à sessão principal ("ai-tutor · sessão principal"), como pede o núcleo provisório
// ("Várias sessões na mesma pasta"). As outras sessões propõem as mudanças por comentário na issue.
// Lê o comando antes de ele rodar e barra os casos conhecidos; a rede de proteção
// (rede-do-plano.mjs) pega o que passar por aqui.
// Sai do plugin, junto com o resto desta pasta e os blocos dela em hooks/hooks.json, quando o
// Matheus declarar o método implementado.
// É chamado pelo Claude Code antes de Edit, Write e Bash (hooks/hooks.json).

import { readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { lerComando, paraRegex } from '../ler-comando.mjs';
import { ehReservado, nomeDaSessao, raizes, reservadosDe, SESSAO_PRINCIPAL } from './sessao-principal.mjs';

// Programas que copiam ou movem: o destino é o último argumento ou o da opção -t
const COPIAM = new Set(['cp', 'mv', 'ln', 'install', 'rsync', 'git mv']);
const ACOES_DO_FIND = new Set(['-delete', '-exec', '-execdir', '-ok', '-okdir']);

// O caminho e todas as pastas acima dele
function acima(caminho) {
  const lista = [caminho];
  while (dirname(lista.at(-1)) !== lista.at(-1)) lista.push(dirname(lista.at(-1)));
  return lista;
}

// Cada palavra lida pelo ler-comando.mjs vira um alvo: um caminho, ou um padrão quando tem *, ? ou [
// fora das aspas
function alvo(palavra, pasta) {
  const caminho = resolve(pasta, palavra.texto);
  const padrao = palavra.padrao ? paraRegex(caminho) : null;
  return { ...palavra, caminho, padrao, casa: (outro) => (padrao ? padrao.test(outro) : outro === caminho) };
}

function ehPasta(caminho, escrito) {
  if (escrito.endsWith('/')) return true;
  try {
    return statSync(caminho).isDirectory();
  } catch {
    return false;
  }
}

// cp, mv, ln, install, rsync e git mv: confere o destino e, no mv, também a origem
function alteraNaCopia(programa, resto, alvoDe, ehReservadoAlvo, atinge) {
  const aceitaT = programa !== 'rsync' && programa !== 'git mv';
  let destino = null;
  const argumentos = [];
  for (let i = 0; i < resto.length; i++) {
    const { texto } = resto[i];
    if (aceitaT && texto === '-t' && resto[i + 1]) destino = alvoDe(resto[++i]);
    else if (aceitaT && texto.startsWith('--target-directory=')) destino = alvoDe({ ...resto[i], texto: texto.slice(19) });
    else if (!texto.startsWith('-')) argumentos.push(resto[i]);
  }
  if (!destino && argumentos.length < 2) return false;
  const naPasta = Boolean(destino) || ehPasta(alvoDe(argumentos.at(-1)).caminho, argumentos.at(-1).texto);
  destino ??= alvoDe(argumentos.pop());
  const origens = argumentos.map(alvoDe);

  if (ehReservadoAlvo(destino)) return true;
  const naPastaDeDestino = (origem) => alvo({ texto: join(destino.caminho, basename(origem.texto)), padrao: Boolean(origem.padrao) }, '/');
  if (naPasta && origens.some((origem) => ehReservadoAlvo(naPastaDeDestino(origem)))) return true;
  if ((programa === 'mv' || programa === 'git mv') && origens.some(atinge)) return true;
  return programa === 'rsync' && resto.some(({ texto }) => texto.startsWith('--delete')) && atinge(destino);
}

// Devolve o trecho do comando que altera um arquivo reservado, ou null se nenhum altera
function trechoQueAltera(comando, pastaInicial, conhecidos) {
  // O alvo é um arquivo reservado (ou, se for padrão, casa com um dos reservados conhecidos)
  const ehReservadoAlvo = (a) => (a.padrao ? conhecidos.some(a.casa) : ehReservado(a.caminho));
  // O alvo é um arquivo reservado ou uma pasta que contém um
  const atinge = (a) => ehReservadoAlvo(a) || conhecidos.some((reservado) => acima(reservado).some(a.casa));

  for (const { pasta: pastaDoComando, palavras } of lerComando(comando, { pasta: pastaInicial })) {
    let pasta = pastaDoComando;
    const trecho = palavras.map(({ texto }) => texto).join(' ');
    const [primeira, ...resto] = palavras;
    let programa = primeira?.texto;
    if (programa === 'git') {
      while (resto[0]?.texto.startsWith('-')) {
        const opcao = resto.shift().texto;
        const valor = opcao === '-C' || opcao === '-c' ? resto.shift() : null;
        if (opcao === '-C' && valor) pasta = resolve(pasta, valor.texto);
      }
      programa = `git ${resto.shift()?.texto ?? ''}`;
    }

    const alvoDe = (palavra) => alvo(palavra, pasta);
    if (COPIAM.has(programa)) {
      if (alteraNaCopia(programa, resto, alvoDe, ehReservadoAlvo, atinge)) return trecho;
      continue;
    }
    switch (programa) {
      case 'rm':
      case 'git rm':
      case 'git checkout':
      case 'git restore':
      case 'truncate':
        if (resto.filter(({ texto }) => !texto.startsWith('-')).map(alvoDe).some(atinge)) return trecho;
        break;
      case 'dd':
        if (resto.some((palavra) => palavra.texto.startsWith('of=') && atinge(alvo({ ...palavra, texto: palavra.texto.slice(3) }, pasta)))) return trecho;
        break;
      case 'find': {
        const partida = [];
        for (const palavra of resto) {
          if (/^[-(!]/.test(palavra.texto)) break;
          partida.push(alvoDe(palavra));
        }
        if (!partida.length) partida.push(alvo({ texto: '.', padrao: false }, pasta));
        if (resto.some(({ texto }) => ACOES_DO_FIND.has(texto)) && partida.some(atinge)) return trecho;
        break;
      }
    }
  }
  return null;
}

function negar(oQue, nome) {
  const sessao = nome ? `se chama "${nome}"` : 'não tem nome (ou o arquivo da conversa não pôde ser lido)';
  const motivo =
    `${oQue}: só a sessão principal ("${SESSAO_PRINCIPAL}") altera o plano do método e a árvore de cenários ` +
    `(núcleo provisório, "Várias sessões na mesma pasta"). Esta sessão ${sessao}. Proponha a mudança por comentário na issue da tarefa.`;
  const resposta = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: motivo } };
  process.stdout.write(JSON.stringify(resposta));
  process.exit(0);
}

try {
  const dados = JSON.parse(readFileSync(0, 'utf8'));
  const pastaInicial = dados.cwd || process.cwd();

  let oQue = null;
  if (dados.tool_name === 'Bash') {
    const conhecidos = raizes(pastaInicial, process.env.CLAUDE_PROJECT_DIR).flatMap(reservadosDe);
    const trecho = trechoQueAltera(dados.tool_input?.command ?? '', pastaInicial, conhecidos);
    if (trecho) oQue = `O comando \`${trecho}\` foi barrado`;
  } else {
    const arquivo = resolve(pastaInicial, dados.tool_input?.file_path ?? '');
    if (ehReservado(arquivo)) oQue = `A edição de ${arquivo} foi barrada`;
  }

  if (oQue) {
    const nome = nomeDaSessao(dados.transcript_path ?? '');
    if (nome !== SESSAO_PRINCIPAL) negar(oQue, nome);
  }
} catch {
  // Se a entrada do Claude Code não puder ser lida, não há o que conferir: segue o fluxo normal
}
process.exit(0);
