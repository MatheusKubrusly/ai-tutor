#!/usr/bin/env node
// Provisório, só para a implementação acelerada: avisa uma sessão já aberta quando o núcleo
// provisório (protocolo/nucleo-provisorio.md) mudou depois que ela começou. O Claude Code lê o
// núcleo, importado pelo ~/.claude/CLAUDE.md, só no início da sessão; com várias sessões abertas
// enquanto as regras mudam, uma regra nova não chegaria às outras (brecha #15).
// No início da sessão (inclusive depois de compactar), guarda uma cópia do núcleo; a cada mensagem
// do Matheus, compara e, se mudou, entrega ao Claude as linhas que saíram e as que entraram.
// Sai do plugin, junto com o resto desta pasta, quando o Matheus declarar o método implementado.
// É chamado pelo Claude Code no início da sessão e a cada mensagem do Matheus (hooks/hooks.json).

import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { PASTA_DO_TUTOR, raizes } from './sessao-principal.mjs';

const PASTA_DAS_COPIAS = join(PASTA_DO_TUTOR, 'nucleo');
const UMA_SEMANA = 7 * 24 * 60 * 60 * 1000;

const ler = (caminho) => {
  try {
    return readFileSync(caminho, 'utf8');
  } catch {
    return null;
  }
};

// O núcleo que o ~/.claude/CLAUDE.md importa (vale em qualquer projeto); sem ele, o do repositório
function caminhoDoNucleo(dados) {
  const configuracao = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const importacao = ler(join(configuracao, 'CLAUDE.md'))?.match(/^@(\S*nucleo-provisorio\.md)\s*$/m);
  if (importacao) return resolve(configuracao, importacao[1].replace(/^~(?=\/)/, homedir()));
  const [raiz] = raizes(dados.cwd, process.env.CLAUDE_PROJECT_DIR);
  return raiz ? join(raiz, 'protocolo', 'nucleo-provisorio.md') : null;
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

function avisar(nucleo, antigo, novo) {
  const linhasAntigas = antigo.split('\n');
  const linhasNovas = novo.split('\n');
  const saiu = sobra(linhasAntigas, linhasNovas).map((linha) => `- ${linha}`);
  const entrou = sobra(linhasNovas, linhasAntigas).map((linha) => `+ ${linha}`);
  const contexto = [
    `O núcleo provisório (${nucleo}) mudou depois que esta sessão começou. Siga a versão nova a partir de agora; se precisar do contexto, leia o arquivo inteiro.`,
    saiu.length ? `\nLinhas que saíram:\n${saiu.join('\n')}` : '',
    entrou.length ? `\nLinhas que entraram:\n${entrou.join('\n')}` : '',
  ].join('\n');
  const resposta = {
    systemMessage: 'O núcleo provisório mudou desde o início desta sessão; o Claude recebeu o trecho novo.',
    hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: contexto },
  };
  process.stdout.write(JSON.stringify(resposta));
}

try {
  const dados = JSON.parse(readFileSync(0, 'utf8'));
  const nucleo = caminhoDoNucleo(dados);
  const atual = nucleo ? ler(nucleo) : null;
  if (atual !== null && dados.session_id) {
    const copia = join(PASTA_DAS_COPIAS, `${String(dados.session_id).replace(/[^\w-]/g, '_')}.md`);
    const guardar = () => {
      mkdirSync(PASTA_DAS_COPIAS, { recursive: true });
      writeFileSync(copia, atual);
    };
    if (dados.hook_event_name === 'SessionStart') {
      // Abrir, retomar, limpar ou compactar: o Claude acabou de ler o núcleo, então só guarda
      apagarCopiasAntigas();
      guardar();
    } else if (dados.hook_event_name === 'UserPromptSubmit') {
      const guardado = ler(copia);
      if (guardado !== null && guardado !== atual) avisar(nucleo, guardado, atual);
      if (guardado !== atual) guardar();
    }
  }
} catch {
  // Se a entrada não puder ser lida, segue o fluxo normal: o gancho não pode travar o trabalho
}
process.exit(0);
