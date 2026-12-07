<!--
Thanks for contributing! Fill in every section; write "n/a" where one does not apply.
Never paste real customer data, tokens, certificates or passwords. Use the test environment
(homologação) and mask CPF/CNPJ, names and e-mails in screenshots, logs and XML.
-->

## Change

What problem does this solve, and how does Corvo behave now? Link the issue if there is one (`Closes #123`).

## Type

- [ ] Bug fix
- [ ] New feature
- [ ] Fiscal rule or layout (NFS-e, NF-e, NFC-e)
- [ ] Integration connector
- [ ] Refactor, docs or tooling (no behavior change)

## How to test

Steps a reviewer can follow to see the change working, starting from a clean local stack.

1.
2.
3.

## Evidence

Show the change working; a reviewer should not need to run it to believe it. Attach what fits the change:

- **Screen (web):** screenshot or short recording, before and after.
- **API:** the request and the response (`curl` and its output), with secrets removed.
- **Fiscal:** the result in homologação: status, protocol or access key, and the rejection code when testing one. Attach the XML (masked) when the layout changed.
- **Integration:** the webhook received and the sale or invoice it produced.
- **Tests:** the command you ran and its summary (for example `yarn jest src/modules/x` → `12 passed`).

## Checks

- [ ] `yarn check` passes in `api/` and/or `web/`
- [ ] Tests cover the new behavior (or explain why not)
- [ ] OpenAPI regenerated (`yarn openapi:generate`) if a controller or DTO changed
- [ ] Docs updated if this change makes them stale
- [ ] No customer data, tokens or certificates in code, tests, screenshots or logs

## Operations

Database migrations, environment variables, HTTP contract changes, feature flags, and how to roll back. Write "n/a" if none.
