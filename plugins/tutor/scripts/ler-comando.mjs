// Lê um comando de terminal como o terminal faria, para os ganchos do plugin conferirem o que ele
// faz. Separa os comandos simples (&&, ||, ;, |, &, quebra de linha, parênteses), junta os pedaços
// de cada palavra (aspas simples, aspas duplas, barra invertida), ignora o corpo dos heredocs,
// troca as variáveis definidas no próprio comando pelo valor, expande as chaves {a,b}, marca os
// padrões (*, ? e [...]), acompanha o cd e lê como comandos o texto de bash -c, sh -c, zsh -c e eval.
// É usado pelo gancho de bloqueio da edição por script, pelo de proteção do trabalho não gravado e
// pela trava provisória do plano.

import { resolve } from 'node:path';

// Corpo de um heredoc (do fim da linha com <<MARCA até a linha MARCA): ali o texto não é comando
const HEREDOC = /(<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\2)([^\n]*)\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/g;
const SEPARADORES = ['&&', '||', '|&', ';', '|', '&', '\n', '(', ')'];
// Redirecionamentos: >&2 e 2>&1 só duplicam uma saída; os demais têm um alvo na palavra seguinte
const DUPLICACAO = /^[<>]&(\d+|-)/;
const OPERADOR = /^(&>>|&>|>>|>\||<<<|<<-|<<|<>|[<>]&|>|<)/;
// Trecho de palavra sem aspas, sem variável e sem caractere especial
const TRECHO_SOLTO = /^[^\s\\'"$`<>&|;()]+/;
const ATRIBUICAO = /^([A-Za-z_]\w*)=/;
// Limite para comandos dentro de comandos (bash -c 'eval "sh -c ..."')
const PROFUNDIDADE_MAXIMA = 3;

export const semCorpoDosHeredocs = (comando) => comando.replace(HEREDOC, '$1$4');

// Expande {a,b} como o terminal: docs/plano.md{,.bak} vira docs/plano.md e docs/plano.md.bak
export function expandirChaves(texto) {
  let profundidade = 0;
  let inicio = -1;
  let virgulas = [];
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] === '{' && profundidade++ === 0) {
      inicio = i;
      virgulas = [];
    } else if (texto[i] === ',' && profundidade === 1) {
      virgulas.push(i);
    } else if (texto[i] === '}' && profundidade > 0 && --profundidade === 0 && virgulas.length) {
      const limites = [inicio, ...virgulas, i];
      const partes = limites.slice(0, -1).map((limite, k) => texto.slice(limite + 1, limites[k + 1]));
      return partes.flatMap((parte) => expandirChaves(texto.slice(0, inicio) + parte + texto.slice(i + 1)));
    }
  }
  return [texto];
}

// Converte um padrão do terminal (*, ? e [...]) numa expressão regular
export function paraRegex(padrao) {
  let regex = '';
  for (let i = 0; i < padrao.length; i++) {
    const fim = padrao[i] === '[' ? padrao.indexOf(']', i + 2) : -1;
    if (padrao[i] === '*') {
      regex += '[^/]*';
    } else if (padrao[i] === '?') {
      regex += '[^/]';
    } else if (fim > 0) {
      const classe = padrao.slice(i + 1, fim).replace(/^!/, '^').replace(/\\/g, '\\\\');
      regex += `[${classe}]`;
      i = fim;
    } else {
      regex += padrao[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${regex}$`);
}

// Fim do trecho que começa em $( ou $((, contando os parênteses
function fimDosParenteses(texto, inicio) {
  let profundidade = 0;
  for (let i = inicio; i < texto.length; i++) {
    if (texto[i] === '(') profundidade++;
    else if (texto[i] === ')' && --profundidade === 0) return i + 1;
  }
  return texto.length;
}

// Devolve os comandos simples, cada um com a pasta onde roda, as palavras (texto, texto original,
// se é padrão e se usa variável desconhecida) e os redirecionamentos (operador e alvo)
export function lerComando(comando, { pasta = process.cwd(), variaveis = {}, profundidade = 0 } = {}) {
  const texto = semCorpoDosHeredocs(comando);
  const valores = { HOME: process.env.HOME ?? '', ...variaveis };
  const comandos = [];
  let atual = { pasta, palavras: [], redirecionamentos: [] };
  let segmentos = null;
  let inicioDaPalavra = 0;
  let desconhecida = false;
  let pendente = null;
  let i = 0;

  const comecarPalavra = () => {
    if (segmentos) return;
    segmentos = [];
    inicioDaPalavra = i;
  };
  const juntar = (trecho, solto) => segmentos.push({ texto: trecho, solto });

  // $NOME, ${NOME}, $(...) e as variáveis especiais; i aponta para o $
  function lerVariavel(solto) {
    const resto = texto.slice(i + 1);
    const chaves = /^\{([A-Za-z_]\w*)\}/.exec(resto);
    const simples = /^[A-Za-z_]\w*/.exec(resto);
    const nome = chaves?.[1] ?? simples?.[0];
    if (resto.startsWith('(')) {
      desconhecida = true;
      i = fimDosParenteses(texto, i + 1);
    } else if (nome) {
      i += 1 + (chaves ? chaves[0].length : nome.length);
      if (valores[nome] === undefined || valores[nome] === null) desconhecida = true;
      else juntar(valores[nome], solto);
    } else if (/^[{0-9@*#?$!-]/.test(resto)) {
      desconhecida = true;
      i += 1 + (resto[0] === '{' ? resto.indexOf('}') + 1 || resto.length : 1);
    } else {
      juntar('$', false);
      i += 1;
    }
  }

  // Texto entre aspas duplas: as variáveis valem, os padrões e as chaves não; i aponta para a aspa
  function lerDuplas() {
    i++;
    while (i < texto.length && texto[i] !== '"') {
      if (texto[i] === '\\' && texto[i + 1] !== undefined && '"\\$`\n'.includes(texto[i + 1])) {
        juntar(texto[i + 1], false);
        i += 2;
      } else if (texto[i] === '$') {
        lerVariavel(false);
      } else if (texto[i] === '`') {
        desconhecida = true;
        i = texto.indexOf('`', i + 1) + 1 || texto.length;
      } else {
        juntar(texto[i], false);
        i++;
      }
    }
    i++;
  }

  function fecharPalavra() {
    if (!segmentos) return;
    if (segmentos[0]?.solto) segmentos[0].texto = segmentos[0].texto.replace(/^~(?=\/|$)/, valores.HOME);
    const inteiro = segmentos.map((segmento) => segmento.texto).join('');
    const soltos = segmentos.filter((segmento) => segmento.solto).map((segmento) => segmento.texto).join('');
    const bruto = texto.slice(inicioDaPalavra, i);
    const textos = /\{[^}]*,[^}]*\}/.test(soltos) ? expandirChaves(inteiro) : [inteiro];
    const palavras = textos.map((t) => ({ texto: t, bruto, padrao: /[*?[]/.test(soltos), desconhecida }));
    if (pendente) atual.redirecionamentos.push({ operador: pendente, alvo: palavras[0] });
    else atual.palavras.push(...palavras);
    segmentos = null;
    desconhecida = false;
    pendente = null;
  }

  function definir(palavra) {
    const [, nome] = ATRIBUICAO.exec(palavra.texto);
    valores[nome] = palavra.desconhecida ? null : palavra.texto.slice(nome.length + 1);
  }

  // bash -c, sh -c, zsh -c e eval: o texto interno vira mais comandos
  function lerInternos({ pasta: pastaDoComando, palavras }) {
    const [programa, ...argumentos] = palavras.map((palavra) => palavra.texto);
    if (profundidade >= PROFUNDIDADE_MAXIMA) return;
    let interno = null;
    if (programa === 'eval') {
      interno = argumentos.join(' ');
    } else if (['bash', 'sh', 'zsh'].includes(programa)) {
      const opcaoC = argumentos.findIndex((argumento) => /^-[a-z]*c[a-z]*$/.test(argumento));
      if (opcaoC >= 0) interno = argumentos[opcaoC + 1] ?? null;
    }
    if (interno) comandos.push(...lerComando(interno, { pasta: pastaDoComando, variaveis: valores, profundidade: profundidade + 1 }));
  }

  function fecharComando() {
    fecharPalavra();
    pendente = null;
    let inicio = 0;
    while (inicio < atual.palavras.length && ATRIBUICAO.test(atual.palavras[inicio].texto)) inicio++;
    const atribuicoes = atual.palavras.slice(0, inicio);
    atual.palavras = atual.palavras.slice(inicio);
    const [programa, ...argumentos] = atual.palavras;
    // VAR=valor sozinho define a variável; VAR=valor antes de um programa só vale para ele
    if (!programa) atribuicoes.forEach(definir);
    else if (programa.texto === 'export') argumentos.filter((argumento) => ATRIBUICAO.test(argumento.texto)).forEach(definir);
    if (atual.palavras.length || atual.redirecionamentos.length) comandos.push(atual);
    if (programa?.texto === 'cd' && !argumentos[0]?.desconhecida) pasta = argumentos[0] ? resolve(pasta, argumentos[0].texto) : valores.HOME;
    lerInternos(atual);
    atual = { pasta, palavras: [], redirecionamentos: [] };
  }

  while (i < texto.length) {
    const c = texto[i];
    if (c === '>' || c === '<' || (c === '&' && texto[i + 1] === '>')) {
      // Um número colado antes do > é o número da saída (2>), e não uma palavra
      if (segmentos?.length === 1 && segmentos[0].solto && /^\d+$/.test(segmentos[0].texto)) segmentos = null;
      else fecharPalavra();
      const duplicacao = DUPLICACAO.exec(texto.slice(i));
      if (duplicacao) {
        i += duplicacao[0].length;
      } else {
        const [operador] = OPERADOR.exec(texto.slice(i));
        pendente = operador;
        i += operador.length;
      }
      continue;
    }
    const separador = SEPARADORES.find((s) => texto.startsWith(s, i));
    if (separador) {
      fecharComando();
      i += separador.length;
    } else if (c === ' ' || c === '\t' || c === '\r') {
      fecharPalavra();
      i++;
    } else if (c === '#' && !segmentos) {
      while (i < texto.length && texto[i] !== '\n') i++;
    } else if (c === '\\' && texto[i + 1] === '\n') {
      i += 2;
    } else {
      comecarPalavra();
      if (c === '\\') {
        juntar(texto[i + 1] ?? '', false);
        i += 2;
      } else if (c === "'") {
        const fim = texto.indexOf("'", i + 1);
        juntar(texto.slice(i + 1, fim < 0 ? texto.length : fim), false);
        i = fim < 0 ? texto.length : fim + 1;
      } else if (c === '"') {
        lerDuplas();
      } else if (c === '$') {
        lerVariavel(true);
      } else if (c === '`') {
        desconhecida = true;
        i = texto.indexOf('`', i + 1) + 1 || texto.length;
      } else {
        const [trecho] = TRECHO_SOLTO.exec(texto.slice(i)) ?? [c];
        juntar(trecho, true);
        i += trecho.length;
      }
    }
  }
  fecharComando();
  return comandos;
}
