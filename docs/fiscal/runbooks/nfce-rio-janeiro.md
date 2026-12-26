# NFC-e do Rio de Janeiro: configuração e aceite

RJ já usa a SVRS na tabela de UFs. Esta alteração acrescenta os serviços modelo 65
nos hosts próprios de NFC-e e as URLs de consulta do RJ, sem modificar NF-e/NFS-e,
regras tributárias ou o interruptor global de produção. Outras UFs da SVRS continuam
dependendo das suas próprias URLs de QR para serem habilitadas.

## Fontes consultadas em 14/12/2026

- [SVRS: relação oficial dos serviços](https://dfe-portal.svrs.rs.gov.br/NFCe/Servicos):
  seis operações, produção e homologação em hosts separados de NFC-e.
- [SEFAZ-RJ: manual NFC-e de 29/04/2025, seções 1.8, 1.16, 2.4 a 2.6](https://portal.fazenda.rj.gov.br/dfe/wp-content/uploads/sites/17/2023/01/DF-e_NFC-e.pdf):
  confirma o autorizador SVRS e publica o mesmo endereço de consulta QR nos dois
  ambientes.
- [ENCAT: consulta por chave](https://nfce.encat.org/consulte-sua-nota-qr-code-versao-2-0/) (26/12/2026):
  `www.fazenda.rj.gov.br/nfce/consulta`, nos dois ambientes, gravado sem esquema como publicado.
- [NT 2025.001 v1.02, leiaute QR v3](https://www.nfe.fazenda.gov.br/portal/exibirArquivo.aspx?AspxAutoDetectCookieSupport=1&conteudo=3NLMgy80wTE%3D):
  o Corvo mantém o construtor v3 existente, com tpAmb no conteúdo do QR.

O manual estadual também descreve CSC e QR antigo. Não presumir que configuração
de URLs dispensa requisitos cadastrais ou que o QR v3 já foi aceito para este emitente.
O portal estadual devolveu aviso de bloqueio por origem IP durante a consulta desta
data; a leitura indexada do documento não equivale a teste de disponibilidade.
As consultas públicas de WSDL de autorização da SVRS retornaram HTTP 403 nos dois
ambientes sem certificado. Não foi feita chamada fiscal nem contornado o bloqueio.

## Aceite pendente

Em 16/12/2026, a tentativa direta de ler o PDF oficial retornou HTTP 200 com HTML
de bloqueio por origem IP, e não um PDF. A busca indexada no domínio oficial ainda
identifica a capa como 29/04/2025 e a seção 2.5 com a URL de QR acima. Não foi
possível confirmar diretamente a revisão de julho/2026 mencionada na revisão do PR;
por isso a data dessa edição e seu conteúdo não são tratados como verificados.

O proxy de saída precisa permitir `nfce-homologacao.svrs.rs.gov.br` e
`nfce.svrs.rs.gov.br`, presentes em `DEFAULT_HOSTS` e no roteiro `proxy-governo.md`.
Instalações que definem `ALLOWED_HOSTS` manualmente também precisam incluir esses
dois hosts exatos. Os testes verificam a igualdade com `GOV_FISCAL_HOSTS`.

1. Conferir IE habilitada, credenciamento e certificado A1 próprio do emitente RJ.
   Confirmar com a SEFAZ-RJ as regras vigentes de CSC/QR para o leiaute escolhido.
2. Usar chave de teste e NFE_TEST_PROVIDER=sefaz; na instalação própria manter
   NFE_PRODUCTION_ENABLED=false até concluir a validação.
3. Da infraestrutura definitiva, validar TLS/mTLS, WSDL e status da SVRS de homologação.
4. Emitir vendas anônima e identificada; conferir cUF 33, protocolo e cStat 100.
5. Ler o QR em celular e conferir ambiente, XML autorizado, DANFCE e consulta por chave.
6. Validar consulta, cancelamento e inutilização. Se usar contingência, testar QR
   assinado, leitura e transmissão posterior, respeitando o prazo estadual vigente.
7. Guardar evidências sem certificado, senha ou dados pessoais e revisar a tributação
   antes da liberação de produção.

## Verificações locais

Os testes cobrem seis serviços nos dois ambientes, separação dos hosts NF-e/NFC-e,
URLs públicas, limites do XSD, XML/QR v3 para RJ e monitoramento por autorizador.
Também verificam que compartilhar a SVRS não habilita automaticamente outra UF.
São testes locais com dados fictícios: não há emissão real ou homologação SEFAZ
comprovada nesta contribuição.
