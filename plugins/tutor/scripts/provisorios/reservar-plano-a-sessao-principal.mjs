#!/usr/bin/env node
// Provisório, só para a implementação acelerada: reserva o plano do método e a árvore de
// cenários à sessão principal ("ai-tutor · sessão principal"), como pede o núcleo provisório
// ("Várias sessões na mesma pasta"). As outras sessões propõem as mudanças por comentário na issue.
// Lê o comando antes de ele rodar e barra os casos conhecidos.
// Nos repositórios do método, também reserva à sessão principal o git push no main (as outras
// sessões podem publicar um ramo próprio, como o da worktree da issue); na principal, o push pede
// aprovação e mostra os commits que vão subir, para o Matheus conferir o aval da revisão.
// Sai do plugin, junto com o resto desta pasta e os blocos dela em hooks/hooks.json, quando o
// Matheus declarar o método implementado.
// É chamado pelo Claude Code antes de Edit, Write e Bash (hooks/hooks.json).

import { spawnSync } from 'node:child_process';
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

// Tira as opções que vêm antes do subcomando do git (-C pasta, -c chave=valor)
function semOpcoesDoGit(palavras, pastaDoComando) {
  let pasta = pastaDoComando;
  const resto = palavras.slice(1);
  while (resto[0]?.texto.startsWith('-')) {
    const opcao = resto.shift().texto;
    const valor = opcao === '-C' || opcao === '-c' ? resto.shift() : null;
    if (opcao === '-C' && valor) pasta = resolve(pasta, valor.texto);
  }
  return { pasta, subcomando: resto[0]?.texto ?? '', argumentos: resto.slice(1) };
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
    let programa = palavras[0]?.texto;
    let resto = palavras.slice(1);
    if (programa === 'git') {
      const git = semOpcoesDoGit(palavras, pasta);
      ({ pasta, argumentos: resto } = git);
      programa = `git ${git.subcomando}`;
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

// O primeiro git push do comando num repositório do método: o trecho, a pasta e o que vai subir
function pushNoComando(comando, pastaInicial) {
  for (const { pasta: pastaDoComando, palavras } of lerComando(comando, { pasta: pastaInicial })) {
    if (palavras[0]?.texto !== 'git') continue;
    const { pasta, subcomando, argumentos } = semOpcoesDoGit(palavras, pastaDoComando);
    if (subcomando !== 'push' || !raizes(pasta).length) continue;
    const textos = argumentos.map(({ texto }) => texto);
    const posicionais = textos.filter((texto) => !texto.startsWith('-'));
    const opcoes = textos.filter((texto) => texto.startsWith('-'));
    return { trecho: palavras.map(({ texto }) => texto).join(' '), pasta, posicionais, opcoes };
  }
  return null;
}

// Ramos do remoto que o push altera; null quando não dá para saber (--all, --mirror, ou o ramo
// atual desconhecido)
function ramosDeDestino({ pasta, posicionais, opcoes }) {
  if (opcoes.some((opcao) => /^--(all|mirror|branches)$/.test(opcao))) return null;
  const ramoAtual = git(pasta, 'rev-parse', '--abbrev-ref', 'HEAD');
  const refspecs = posicionais.slice(1);
  if (!refspecs.length) return ramoAtual && ramoAtual !== 'HEAD' ? [ramoAtual] : null;
  // Um padrão com * manda vários ramos, inclusive o main: destino desconhecido
  if (refspecs.some((refspec) => refspec.includes('*'))) return null;
  const ramos = refspecs.map((refspec) => {
    const [origem, destino] = refspec.replace(/^\+/, '').split(':');
    const ramo = (destino ?? origem).replace(/^refs\/heads\//, '');
    // O @ é outro nome do HEAD no git
    return ramo === 'HEAD' || ramo === '@' || ramo === '' ? ramoAtual : ramo;
  });
  return ramos.every((ramo) => ramo && ramo !== 'HEAD') ? ramos : null;
}

const git = (pasta, ...argumentos) => {
  const resultado = spawnSync('git', ['-C', pasta, ...argumentos], { encoding: 'utf8' });
  return resultado.status === 0 ? resultado.stdout.trim() : '';
};

// Os commits que o push vai mandar: de origem (ou HEAD) até o ramo de destino no remoto
function commitsQueSobem({ pasta, posicionais }) {
  const [remoto = 'origin', refspec = ''] = posicionais;
  const [origem, destino] = refspec.replace(/^\+/, '').split(':');
  const ate = origem || 'HEAD';
  const ramo = destino || (origem && origem !== 'HEAD' ? origem : null);
  const base = ramo ? `${remoto}/${ramo}` : git(pasta, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}') || `${remoto}/main`;
  return git(pasta, 'log', '--oneline', `${base}..${ate}`);
}

const REGRA_DO_PLANO = { oQue: 'altera o plano do método e a árvore de cenários', depois: 'Proponha a mudança por comentário na issue da tarefa.' };
const REGRA_DO_PUSH = {
  oQue: 'faz push no main, e só dos commits que a revisão conferiu',
  depois: 'Faça o commit e avise na issue da tarefa; o push de um ramo próprio (que não seja o main), como o da worktree da issue, é permitido.',
};
// Ramos que só a sessão principal publica
const RAMOS_DA_PRINCIPAL = new Set(['main']);

function negar(oQue, nome, regra = REGRA_DO_PLANO) {
  const sessao = nome ? `se chama "${nome}"` : 'não tem nome (ou o arquivo da conversa não pôde ser lido)';
  const motivo =
    `${oQue}: só a sessão principal ("${SESSAO_PRINCIPAL}") ${regra.oQue} ` +
    `(núcleo provisório, "Várias sessões na mesma pasta"). Esta sessão ${sessao}. ${regra.depois}`;
  const resposta = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: motivo } };
  process.stdout.write(JSON.stringify(resposta));
  process.exit(0);
}

function pedirAprovacaoDoPush(push) {
  const commits = commitsQueSobem(push) || '(nenhum commit novo, ou não foi possível listar os commits)';
  const motivo =
    `Push na sessão principal (\`${push.trecho}\`). Confira se cada commit abaixo tem o aval da revisão ` +
    `("✅ Revisão sem pendências") antes de aprovar:\n${commits}`;
  const resposta = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: motivo } };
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

  const push = dados.tool_name === 'Bash' ? pushNoComando(dados.tool_input?.command ?? '', pastaInicial) : null;
  if (push) {
    const nome = nomeDaSessao(dados.transcript_path ?? '');
    if (nome === SESSAO_PRINCIPAL) pedirAprovacaoDoPush(push);
    // Fora da principal, o push de um ramo próprio passa; no main (ou para um destino desconhecido), não
    const ramos = ramosDeDestino(push);
    if (!ramos || ramos.some((ramo) => RAMOS_DA_PRINCIPAL.has(ramo))) negar(`O comando \`${push.trecho}\` foi barrado`, nome, REGRA_DO_PUSH);
  }
} catch {
  // Se a entrada do Claude Code não puder ser lida, não há o que conferir: segue o fluxo normal
}
process.exit(0);
