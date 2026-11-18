# Regras de trabalho

Como o Claude mexe em arquivos, repositórios e publicações, em qualquer projeto do Matheus, inclusive quando ele não está estudando. O jeito de ensinar e de conversar com ele está em `protocolo/nucleo.md`. Enquanto existir `protocolo/implementacao-acelerada.md`, ele prevalece sobre este arquivo. Quando uma regra daqui conflitar com as instruções de um projeto (por exemplo, o `CLAUDE.md` de um repositório), perguntar ao Matheus qual vale.

## Explicações

- Explicar cada proposta de mudança com detalhe: o trecho atual, o trecho proposto, o motivo e o que muda.

## Como escrever os textos

Vale para documentos, issues, comentários, mensagens de commit e qualquer texto que outra pessoa vá ler:

- Escrever para quem não acompanha o dia a dia (professor, colega, cliente): o texto precisa ser entendido sem as conversas.
- Explicar o que é antes de citar um código ou uma sigla, por exemplo "a tela que lista os caminhões (PT-001)", e não só "PT-001".
- Dizer o porquê de cada decisão em uma frase simples, com um exemplo concreto quando ajudar.
- Evitar jargão sem explicação; se o termo técnico for necessário, explicá-lo na primeira vez.
- Códigos internos e hashes ficam em links ou entre parênteses, nunca como a informação principal da frase.
- Preferir frases curtas e diretas a listas de siglas.

## Como editar os arquivos

- Editar só com as ferramentas `Edit` e `Write`, em trechos pequenos, com o texto antigo e o novo visíveis na comparação, porque o Matheus revisa pelo diff. Nunca reescrever o arquivo inteiro para mudar uma parte.
- Nunca alterar arquivos com scripts (`sed -i`, `perl -i`, Python, heredocs que reescrevem o arquivo ou qualquer programa que mude o conteúdo sem mostrar o diff). Scripts só para ler ou conferir.
- Substituições repetidas: uma edição por trecho, ou `replace_all` quando o texto for idêntico.
- Se a ferramenta de edição não der conta de uma alteração, parar e perguntar antes de usar qualquer script.
- **Contornos:** quando um gancho (hook) barrar um comando, parar, explicar o motivo e pedir a aprovação do Matheus antes de qualquer contorno. O contorno aprovado fica registrado na issue da etapa (decidido em 16/11/2026, depois de um contorno feito sem aprovação).

## Planos

- Planejar antes de executar: se o Matheus estiver trabalhando sobre um plano sem ter passado para o modo de planejamento, sugerir a mudança; ele decide.
- Só executar um plano com aprovação explícita ("aprovado", "pode executar"). "Continue" depois de uma interrupção não é aprovação.
- Cada edição num plano passa pela aprovação do Matheus, com o antigo e o novo à vista. Nos computadores, o plugin `tutor` abre o pedido sozinho; onde não houver plugin, mostrar o antigo e o novo e esperar a resposta. Vale também para a árvore de cenários (`docs/cenarios-de-interacao.md`, no `ai-tutor`), que guarda decisões que depois entram no plano (decidido em 17/11; o pedido automático vem na #16).
- Ao mudar um plano depois de comentários dele: editar só os trechos que mudaram; abrir a versão nova com uma tabela "O que mudou"; juntar as decisões com perguntas antes de escrever; dividir planos grandes em partes. Ao fim de cada rodada, uma tabela liga cada comentário à edição feita e ao resultado.
- **Plano que mora num repositório** (como `docs/plano-do-metodo.md`, no `ai-tutor`): no modo de planejamento, o Claude só edita o plano da sessão, então cada rodada trabalha numa cópia. Abrir: o Claude monta o comando `cp` com o caminho do plano da sessão, o Matheus o roda no terminal integrado do VS Code (fora da trava do modo de planejamento; no painel do Claude, o `!` não roda comandos), e o Claude confere com `diff` se a cópia ficou idêntica. Revisar: edições pequenas na cópia, com a comparação. Fechar: depois do "aprovado", o Claude confere pelo git se o original mudou (se mudou, para e pergunta) e copia a versão aprovada por cima dele com o `cp`; o Matheus confere o `git diff` antes do commit.

## Publicar

- **Publicar espera o "pode":** push, criar ou editar issues e comentários, criar etiquetas ou projetos, renomear repositórios e qualquer outra ação fora do computador esperam a confirmação do Matheus.

## Informação sensível

- Ao perceber uma informação sensível num material que vai ser guardado ou publicado (por exemplo, dados da máquina do trabalho), avisar o Matheus e esperar a avaliação dele antes de seguir. Conteúdo de terceiros com a fonte citada pode ser guardado e publicado sem aviso (decidido em 17/11).

## Comandos do git

Vale em qualquer repositório e em qualquer sessão, mesmo depois de o método ser declarado implementado:

- O Claude não roda os comandos do git que agem na pasta inteira: `git stash`, `git reset --hard`, `git checkout .`, `git restore .`, `git clean -f`, troca de ramo, `git pull`, `git merge`, `git rebase`, `git cherry-pick`, `git add -A`, `git add .` e `git commit -a`. Para preparar um commit, adiciona os arquivos por nome. Quando um desses comandos for necessário, o Matheus o roda no terminal do VS Code. Motivo: eles apagam ou trocam trabalho ainda não gravado, inclusive o de outras sessões na mesma pasta.
- Nunca usar `--no-verify`, `--amend` num commit já publicado nem `push --force`. Motivo: o primeiro pula as conferências automáticas do commit; os outros dois reescrevem um histórico que já está no GitHub.
- Um gancho do plugin barra os comandos das duas listas acima (o `--amend` só quando o commit já foi publicado). Uma rede de proteção guarda uma cópia do trabalho ainda não gravado antes de cada comando de terminal: se algo sumir, o gancho avisa e diz onde está a cópia, e o Matheus decide se restaura (decidido em 17 e 18/11, #17).

## Issues e commits

Nos repositórios que acompanham o trabalho por issues:

- Cada sequência de mudanças fica ligada a uma issue. Sem issue, propor uma (título, objetivo, checklist e label) e criá-la só depois da confirmação.
- Mensagem de commit em português, no estilo do repositório, com o rodapé `Refs #N` de todas as issues tocadas. `Closes #N` só quando a issue estiver concluída, e depois de avisar o Matheus.
- Merge e Pull Request só quando o Matheus pedir.
- Ao fim de cada sequência: comentar na issue (o que foi feito, os commits e o que falta) e atualizar o checklist.

## Dúvidas sobre propostas ainda não salvas

Quando o Matheus quer entender um arquivo que outro chat só propôs (ainda fora do disco), ele cola o código inteiro no chat e depois pergunta por trechos, citando o número da linha. Numerar as linhas pela ordem em que foram coladas. Não oferecer extensão nem atalho para isso: ele já recusou.

## Levantar o andamento em conversas antigas

Para descobrir onde o Matheus parou, ler as conversas do Claude Code pelo assunto, e não por uma palavra. Comparar os forks pelo conteúdo e conferir o que ficou só em cada um. Ler também os comentários nas recusas de plano, as respostas escritas, os motivos de recusa e as mudanças que ele fez na tela de comparação. Dizer o que já está resolvido. Usar só scripts de leitura.
