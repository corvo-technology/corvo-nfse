# Lista de municípios atualizada todo dia: concluído

- **PR:** #685 (rascunho, sem merge): https://github.com/corvo-technology/corvo-nfse/pull/685
- **Commit final:** 5550a1df952a2247360ac6e215779753db92f1ec
- **CI:** verde (Check api, Check web, E2E api, Docker/Compose, Gitleaks, Semgrep)
- **Prints:** branch `tmp/prints-municipios-diario`

## O que mudou
- API: job diário às 02:40 (São Paulo, só na nuvem), validação, tabela `nfse_municipality_list` (migration 1798800000000), rota `GET /v1/public/nfse-municipalities` e aviso após 3 dias sem atualizar.
- Site: página, busca, FAQ, llms.txt e aviso de município usam a lista da API, com o arquivo do repositório de reserva.
- Gitleaks: a chave do link público do painel foi marcada como falso positivo (`gitleaks:allow` e `.gitleaksignore`).

## Pendências
- **Não testado ao vivo:** a nuvem não alcança o painel da Receita (proxy 403). Conferir a primeira execução em um lugar que alcance, antes de contar com a atualização.
- Publicar a API (migration, API e worker) antes do site.
- O worker precisa de saída para `wabi-brazil-south-b-primary-api.analysis.windows.net`; o aviso depende de `MONITOR_ENABLED` e `MONITOR_ALERT_EMAILS`.
- Risco: a fonte não é uma API oficial e pode mudar.
- O Claude GitHub App não está instalado no repositório, então esta sessão não recebe eventos do PR (revisões e comentários não serão acompanhados).
