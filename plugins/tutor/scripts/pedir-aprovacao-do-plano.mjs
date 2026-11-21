#!/usr/bin/env node
// Pede a aprovação do Matheus antes de cada edição num plano ou nas regras do método,
// para que ele veja a comparação mesmo quando o modo de planejamento ou o modo
// automático gravariam o arquivo sem perguntar.
// É chamado pelo Claude Code antes de Edit e Write (hooks/hooks.json).

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';

const pastaDeConfiguracao = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
const pastaDosPlanos = join(pastaDeConfiguracao, 'plans') + sep;
// O plano do método, a árvore de cenários e as regras, a partir da raiz do repositório ai-tutor
const ARQUIVOS_DO_METODO = /^(docs[\\/](plano-do-metodo|cenarios-de-interacao)\.md|protocolo[\\/].+)$/;

// Raiz do repositório ai-tutor que contém o caminho: a pasta com o marketplace do plugin
// (.claude-plugin/marketplace.json, de nome "ai-tutor"), e não a pasta chamada ai-tutor, para
// valer em qualquer clone ou cópia de trabalho do git (worktree)
function raizDoMetodo(caminho) {
  for (let pasta = dirname(caminho); ; pasta = dirname(pasta)) {
    try {
      const marketplace = JSON.parse(readFileSync(join(pasta, '.claude-plugin', 'marketplace.json'), 'utf8'));
      if (marketplace.name === 'ai-tutor') return pasta;
    } catch {
      // Sem o marketplace nesta pasta: sobe para a de cima
    }
    if (dirname(pasta) === pasta) return null;
  }
}

try {
  const dados = JSON.parse(readFileSync(0, 'utf8'));
  const arquivo = resolve(dados.tool_input?.file_path ?? '');
  const raiz = raizDoMetodo(arquivo);

  if (arquivo.startsWith(pastaDosPlanos) || (raiz && ARQUIVOS_DO_METODO.test(relative(raiz, arquivo)))) {
    const resposta = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'ask',
        permissionDecisionReason: 'Edição num plano ou nas regras do método: aprove ou rejeite antes de gravar.',
      },
    };
    process.stdout.write(JSON.stringify(resposta));
  }
} catch {
  // Se a entrada não puder ser lida, segue o fluxo normal: o hook não pode travar o trabalho
}
