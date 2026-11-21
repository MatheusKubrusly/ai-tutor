#!/usr/bin/env node
// Provisório, só para a implementação acelerada: avisa uma sessão já aberta quando o núcleo mudou
// depois que ela começou. O núcleo são os arquivos que o ~/.claude/CLAUDE.md importa: hoje o
// protocolo/nucleo-provisorio.md; depois da #3, o nucleo.md, o regras-de-trabalho.md e o
// implementacao-acelerada.md. O Claude Code lê esses arquivos só no início da sessão; com várias
// sessões abertas enquanto as regras mudam, uma regra nova não chegaria às outras (brecha #15).
// No início da sessão (inclusive depois de compactar), guarda uma cópia dos arquivos; a cada
// mensagem do Matheus, compara e, se mudou, diz ao Claude o que mudou: as linhas que saíram e as
// que entraram de cada arquivo, e os arquivos que deixaram de ser importados ou passaram a ser.
// Sai do plugin, junto com o resto desta pasta, quando o Matheus declarar o método implementado.
// É chamado pelo Claude Code no início da sessão e a cada mensagem do Matheus (hooks/hooks.json).

import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PASTA_DO_TUTOR } from './sessao-principal.mjs';

const PASTA_DAS_COPIAS = join(PASTA_DO_TUTOR, 'nucleo');
const UMA_SEMANA = 7 * 24 * 60 * 60 * 1000;
// Linha de importação de um arquivo de instruções (@caminho) e o limite de importações em cadeia
const IMPORTACAO = /^@(\S+)\s*$/gm;
const PROFUNDIDADE_MAXIMA = 5;

const ler = (caminho) => {
  try {
    return readFileSync(caminho, 'utf8');
  } catch {
    return null;
  }
};

// Arquivos que um arquivo de instruções importa, em cadeia, como o Claude Code faz; cada caminho
// vale a partir da pasta do arquivo que o importa
function importados(arquivo, profundidade = 0, vistos = new Set()) {
  const texto = ler(arquivo);
  if (texto === null || profundidade >= PROFUNDIDADE_MAXIMA) return [];
  const lista = [];
  for (const [, caminho] of texto.matchAll(IMPORTACAO)) {
    const importado = resolve(dirname(arquivo), caminho.replace(/^~(?=\/)/, homedir()));
    if (vistos.has(importado)) continue;
    vistos.add(importado);
    lista.push(importado, ...importados(importado, profundidade + 1, vistos));
  }
  return lista;
}

// O núcleo: os arquivos que o ~/.claude/CLAUDE.md importa (valem em qualquer projeto). Sem
// importação, a sessão não leu núcleo nenhum, e não há o que avisar
function arquivosDoNucleo() {
  const configuracao = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  return importados(join(configuracao, 'CLAUDE.md'));
}

// Linhas de um texto que não estão no outro, contando as repetidas; linhas vazias não contam
function sobra(linhas, outras) {
  const restantes = new Map();
  for (const linha of outras) restantes.set(linha, (restantes.get(linha) ?? 0) + 1);
  return linhas.filter((linha) => {
    const vezes = restantes.get(linha) ?? 0;
    if (vezes > 0) restantes.set(linha, vezes - 1);
    return vezes === 0 && linha.trim() !== '';
  });
}

function apagarCopiasAntigas() {
  try {
    for (const nome of readdirSync(PASTA_DAS_COPIAS)) {
      const caminho = join(PASTA_DAS_COPIAS, nome);
      if (Date.now() - statSync(caminho).mtimeMs > UMA_SEMANA) rmSync(caminho, { force: true });
    }
  } catch {
    // A pasta ainda não existe
  }
}

// O que mudou entre a cópia e os arquivos de agora, cada lado como { caminho: conteúdo }
function mudancas(antes, agora) {
  const lista = (caminhos) => caminhos.map((caminho) => `- ${caminho}`).join('\n');
  const sairam = Object.keys(antes).filter((caminho) => !(caminho in agora));
  const entraram = Object.keys(agora).filter((caminho) => !(caminho in antes));
  const partes = [];
  if (sairam.length) partes.push(`Deixaram de ser importados, e não valem mais:\n${lista(sairam)}`);
  if (entraram.length) partes.push(`Passaram a ser importados; leia cada um inteiro e siga o que ele diz:\n${lista(entraram)}`);
  for (const caminho of Object.keys(agora)) {
    if (!(caminho in antes) || antes[caminho] === agora[caminho]) continue;
    const linhasAntigas = (antes[caminho] ?? '').split('\n');
    const linhasNovas = (agora[caminho] ?? '').split('\n');
    const saiu = sobra(linhasAntigas, linhasNovas).map((linha) => `- ${linha}`);
    const entrou = sobra(linhasNovas, linhasAntigas).map((linha) => `+ ${linha}`);
    partes.push(
      [`Mudou ${caminho}.`, saiu.length ? `Linhas que saíram:\n${saiu.join('\n')}` : '', entrou.length ? `Linhas que entraram:\n${entrou.join('\n')}` : '']
        .filter(Boolean)
        .join('\n')
    );
  }
  return partes;
}

function avisar(partes) {
  const inicio = 'As instruções do núcleo mudaram depois que esta sessão começou. Siga a versão nova a partir de agora; se precisar do contexto, leia os arquivos inteiros.';
  const resposta = {
    systemMessage: 'O núcleo mudou desde o início desta sessão; o Claude recebeu o que mudou.',
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: [inicio, ...partes].join('\n\n') },
  };
  process.stdout.write(JSON.stringify(resposta));
}

function lerCopia(copia) {
  try {
    return JSON.parse(readFileSync(copia, 'utf8'));
  } catch {
    return null;
  }
}

try {
  const dados = JSON.parse(readFileSync(0, 'utf8'));
  const arquivos = arquivosDoNucleo();
  if (arquivos.length && dados.session_id) {
    const atual = Object.fromEntries(arquivos.map((caminho) => [caminho, ler(caminho)]));
    const copia = join(PASTA_DAS_COPIAS, `${String(dados.session_id).replace(/[^\w-]/g, '_')}.json`);
    const guardar = () => {
      mkdirSync(PASTA_DAS_COPIAS, { recursive: true });
      writeFileSync(copia, JSON.stringify(atual));
    };
    if (dados.hook_event_name === 'SessionStart') {
      // Abrir, retomar, limpar ou compactar: o Claude acabou de ler o núcleo, então só guarda
      apagarCopiasAntigas();
      guardar();
    } else if (dados.hook_event_name === 'UserPromptSubmit') {
      const guardado = lerCopia(copia);
      const partes = guardado ? mudancas(guardado, atual) : [];
      if (partes.length) avisar(partes);
      if (!guardado || partes.length) guardar();
    }
  }
} catch {
  // Se a entrada não puder ser lida, segue o fluxo normal: o gancho não pode travar o trabalho
}
process.exit(0);
