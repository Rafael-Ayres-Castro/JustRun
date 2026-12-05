# JustRun

## Git: commit e push automáticos

Depois de concluir qualquer alteração em arquivos deste projeto, faça o commit e o push para `origin` sem pedir confirmação.

1. Rode `git status` e `git diff` para revisar o que mudou.
2. Adicione os arquivos pelo nome (não use `git add -A` nem `git add .`).
3. Faça o commit na branch atual, inclusive na `main`, com uma mensagem curta em português que descreva a mudança.
4. Rode `git push` e informe o hash do commit.

### Autoria

- Os commits usam somente o autor já configurado no git do usuário.
- Nunca adicione `Co-Authored-By`, "Generated with Claude Code" ou qualquer outra menção ao Claude em mensagens de commit ou em pull requests.
- Não altere `user.name` nem `user.email`.

### Quando parar e perguntar

O repositório é público. Não faça commit nem push, e avise o usuário, se:

- houver API key, token, senha ou outro segredo nos arquivos a enviar;
- houver dados pessoais, como trajetos GPS (`trajetos/`, `*.gpx`, `*.fit`) ou dados de saúde;
- o push for rejeitado ou houver conflito. Nunca use `--force`.
