<!--
Obrigado por contribuir! Preencha todas as seções; escreva "n/a" quando uma não se aplicar.
Nunca cole dados reais de cliente, tokens, certificados ou senhas. Use o ambiente de teste
(homologação) e mascare CPF/CNPJ, nomes e e-mails em prints, logs e XML.

Thanks for contributing! Fill in every section; write "n/a" where one does not apply.
Never paste real customer data, tokens, certificates or passwords. Use the test environment
(homologação) and mask CPF/CNPJ, names and e-mails in screenshots, logs and XML.
-->

## Mudança / Change

Qual problema isto resolve e como a Corvo se comporta agora? Ligue a issue, se houver (`Closes #123`).
What problem does this solve, and how does Corvo behave now? Link the issue if there is one.

## Tipo / Type

- [ ] Correção de bug / Bug fix
- [ ] Nova funcionalidade / New feature
- [ ] Regra fiscal ou leiaute / Fiscal rule or layout (NFS-e, NF-e, NFC-e)
- [ ] Conector de integração / Integration connector
- [ ] Refatoração, docs ou ferramentas, sem mudar comportamento / Refactor, docs or tooling, no behavior change

## Como testar / How to test

Passos para quem revisa ver a mudança funcionando, a partir do ambiente local limpo.
Steps a reviewer can follow to see the change working, starting from a clean local stack.

1.
2.
3.

## Evidências / Evidence

Mostre a mudança funcionando: quem revisa não deveria precisar rodar para acreditar. Anexe o que fizer sentido.
Show the change working; a reviewer should not need to run it to believe it. Attach what fits.

- **Tela / Screen (web):** print ou gravação curta, antes e depois / screenshot or short recording, before and after.
- **API:** a requisição e a resposta (`curl` e a saída), sem segredos / the request and the response, with secrets removed.
- **Fiscal:** o resultado em homologação (status, protocolo ou chave de acesso, ou o código de rejeição quando testar uma) e o XML mascarado se o leiaute mudou / the homologação result and the masked XML when the layout changed.
- **Integração / Integration:** o webhook recebido e a venda ou nota gerada / the webhook received and the sale or invoice it produced.
- **Testes / Tests:** o comando e o resumo do resultado / the command and its summary (`yarn jest src/modules/x` → `12 passed`).

## Checagens / Checks

- [ ] `yarn check` passa em `api/` e/ou `web/` / passes in `api/` and/or `web/`
- [ ] Testes cobrem o novo comportamento (ou explique por que não) / Tests cover the new behavior (or explain why not)
- [ ] OpenAPI regenerado (`yarn openapi:generate`) se um controller ou DTO mudou / regenerated if a controller or DTO changed
- [ ] Docs atualizadas se a mudança as deixou desatualizadas / Docs updated if this change makes them stale
- [ ] Sem dados de cliente, tokens ou certificados em código, testes, prints ou logs / No customer data, tokens or certificates anywhere

## Operação / Operations

Migrations, variáveis de ambiente, mudanças no contrato HTTP, flags e como reverter. Escreva "n/a" se não houver.
Database migrations, environment variables, HTTP contract changes, feature flags, and how to roll back. Write "n/a" if none.
