#!/usr/bin/env bash
# Vigia as páginas oficiais onde saem notas técnicas, adiamentos e cronogramas da reforma tributária.
# Lê docs/fiscal/watched-sources.json, extrai a LISTA DE ITENS de cada página (títulos e links, não o
# hash da página inteira) e abre UMA issue por fonte quando aparece item que ainda não conhecemos.
#
# "Já conhecido" = está em docs/fiscal/watched-sources-seen.json (estado inicial, commitado)
# OU já foi citado numa issue (aberta ou fechada) com o label `fonte-fiscal`.
# Assim o CI não precisa commitar nada: a própria issue é o registro.
#
# Uso: scripts/check-fiscal-sources.sh [--dry-run] [--baseline]
#   --dry-run   não abre issue, só mostra o que abriria
#   --baseline  (re)gera docs/fiscal/watched-sources-seen.json com o que as páginas mostram hoje.
#               Rode depois de adicionar uma fonte nova em watched-sources.json e commite o arquivo.
# Precisa de: bash, curl, jq, perl, gh (autenticado; só para issues).
set -euo pipefail

dry_run=false
baseline=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) dry_run=true ;;
    --baseline) baseline=true ;;
    *) echo "Argumento desconhecido: $arg" >&2; exit 1 ;;
  esac
done

cd "$(dirname "$0")/.."
sources_file="docs/fiscal/watched-sources.json"
seen_file="docs/fiscal/watched-sources-seen.json"
repo_url="https://github.com/corvo-technology/corvo-nfse/blob/main"
assignee="${FISCAL_SOURCES_ASSIGNEE:-pedrohrod}"
label="fonte-fiscal"
max_listed=30
[ -f "$seen_file" ] || baseline=true

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
jar="$tmp/cookies"

# --- extratores: leem o HTML no stdin e escrevem "chave<TAB>título<TAB>link" -------------------------
# Ajuste do HTML (entidades e espaços) comum a todos.
perl_prelude='
use strict; use warnings;
sub clean { my $s = shift; $s =~ s/<[^>]+>/ /g; $s =~ s/&nbsp;/ /g; $s =~ s/&amp;/&/g; $s =~ s/&quot;/"/g;
  $s =~ s/&#39;/\x27/g; $s =~ s/&lt;/</g; $s =~ s/&gt;/>/g; $s =~ s/&#(\d+);/chr($1)/ge;
  $s =~ s/\s+/ /g; $s =~ s/^ | $//g; return $s; }
sub out { my ($k, $t, $u) = @_; $k =~ s/\t/ /g; $t =~ s/\t/ /g; print "$k\t$t\t$u\n"; }
local $/; my $h = <STDIN>;
'

extract() { # $1 = modo, $2 = url da página
  local mode="$1" url="$2"
  case "$mode" in
    nfe-conteudo) # listas do Portal da NF-e: <span class="tituloConteudo">Nota Técnica 2026.008 v1.01 - Publicada em ...</span>
      perl -CSD -e "$perl_prelude"'
        my $base = "https://www.nfe.fazenda.gov.br/portal/"; my %v;
        while ($h =~ m{(?:<a [^>]*?href="([^"]*)"[^>]*>\s*)?<span class="tituloConteudo">([^<]*)</span>}g) {
          my ($href, $t) = ($1 // "", clean($2)); next if $t eq "" || $v{$t}++;
          $href =~ s/ /+/g; $href =~ s/&amp;/&/g;
          out($t, $t, $href ? $base.$href : $base); }' ;;
    nfe-avisos) # quadro "Avisos" da página inicial: data e título em links com o mesmo Informe=<id>
      perl -CSD -e "$perl_prelude"'
        my (%d, %t, @ord);
        while ($h =~ m{Informe=([^"&]+)">([^<]*)</a>}g) {
          my ($id, $x) = ($1, clean($2)); push @ord, $id unless exists $d{$id} || exists $t{$id}; $d{$id} //= ""; $t{$id} //= "";
          if ($x =~ m{^\d\d/\d\d/\d{4}$}) { $d{$id} = $x } elsif ($x ne "" && $x !~ /Leia mais/) { $t{$id} = $x } }
        for my $id (@ord) { next if $t{$id} eq "";
          my $u = "https://www.nfe.fazenda.gov.br/portal/informe.aspx?ehCTG=false&Informe=$id";
          out("$d{$id} $t{$id}", "$d{$id} - $t{$id}", $u); }' ;;
    govbr-links) # páginas gov.br (Plone): links com texto dentro do conteúdo, até o "Compartilhe"
      perl -CSD -e "$perl_prelude"'
        $h =~ m{id="content-core"(.*)}s or exit 0; my $c = $1; $c =~ s/Compartilhe.*//s; my %v;
        while ($c =~ m{<a\s[^>]*?href="([^"]*)"[^>]*>(.*?)</a>}gs) {
          my ($u, $t) = ($1, clean($2)); $u =~ s/&amp;/&/g;
          next if $t eq "" || $u !~ m{^https?://} || $t =~ /^(link|aqui)$/i || $v{$u}++;
          out($u, $t, $u); }' ;;
    govbr-tabela) # tabela com uma linha por data ("27/11/2026 — Nova versão ...")
      perl -CSD -e "$perl_prelude"'
        my $page = shift @ARGV; $h =~ m{id="content-core"(.*)}s or exit 0; my $c = $1; my %v;
        while ($c =~ m{<tr[ >](.*?)</tr>}gs) {
          my $t = clean($1); next unless $t =~ m{^\d\d/\d\d/\d{4}}; my $k = substr($t, 0, 110);
          next if $v{$k}++; out($k, substr($t, 0, 220), $page); }' "$2" ;;
    govbr-noticias) # lista de notícias gov.br: <h2 class="titulo"><a href=...>título</a> ... <span class="descricao">...</span>
      perl -CSD -e "$perl_prelude"'
        my %v;
        while ($h =~ m{<h2 class="titulo">\s*<a href="([^"]*)"[^>]*>(.*?)</a>(.*?)</li>}gs) {
          my ($u, $t, $rest) = ($1, clean($2), $3); next if $v{$u}++;
          my $d = $rest =~ m{<span class="descricao">(.*?)</span>\s*(?:</div>|$)}s ? clean($1) : "";
          out($u, "$t - $d", $u); }' ;;
    rss) # feed RSS 2.0
      perl -CSD -e "$perl_prelude"'
        while ($h =~ m{<item>(.*?)</item>}gs) { my $i = $1;
          my ($t) = $i =~ m{<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</title>}s;
          my ($l) = $i =~ m{<link>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?</link>}s;
          my ($d) = $i =~ m{<dc:date>(.*?)</dc:date>}s;
          next unless $t && $l; $d = defined $d ? substr($d, 0, 10) : "";
          out($l, clean("$d $t"), $l); }' ;;
    *) echo "Modo desconhecido: $mode" >&2; return 1 ;;
  esac
}

fetch() { # $1 = url, $2 = arquivo de saída; o portal da NF-e exige cookie (redireciona uma vez)
  curl -sSL --fail --max-time 45 --retry 2 --retry-delay 3 -A 'Mozilla/5.0 (corvo-fiscal-sources)' \
    -c "$jar" -b "$jar" -o "$2" "$1"
}

# --- issues já abertas (ou fechadas) citam os itens que já avisamos --------------------------------
cited="$tmp/cited.txt"
: > "$cited"
if ! $baseline; then
  if ! gh issue list --label "$label" --state all --limit 1000 --json body --jq '.[].body' > "$cited" 2>/dev/null; then
    echo "AVISO: não consegui ler as issues com o label $label; só o arquivo de estado vale." >&2
    : > "$cited"
  fi
fi

failed=()
ok_count=0
new_state="$tmp/new-state.json"
echo '{}' > "$new_state"
opened=0

while IFS= read -r src; do
  id="$(jq -r '.id' <<<"$src")"
  name="$(jq -r '.nome' <<<"$src")"
  url="$(jq -r '.url' <<<"$src")"
  mode="$(jq -r '.modo' <<<"$src")"
  filtro="$(jq -r '.filtro // empty' <<<"$src")"
  look="$(jq -r '.olhar' <<<"$src")"

  if ! fetch "$url" "$tmp/$id.html"; then
    echo "AVISO: não consegui baixar $name ($url)." >&2
    failed+=("$name: erro ao baixar $url")
    continue
  fi
  extract "$mode" "$url" < "$tmp/$id.html" > "$tmp/$id.all.tsv" || true
  total="$(wc -l < "$tmp/$id.all.tsv" | tr -d ' ')"
  if [ "$total" -eq 0 ]; then
    echo "AVISO: $name: 0 itens extraídos (o layout da página mudou?)." >&2
    failed+=("$name: 0 itens extraídos de $url (layout mudou?)")
    continue
  fi
  if [ -n "$filtro" ]; then
    grep -iE -- "$filtro" "$tmp/$id.all.tsv" > "$tmp/$id.tsv" || true
  else
    cp "$tmp/$id.all.tsv" "$tmp/$id.tsv"
  fi
  ok_count=$((ok_count + 1))
  count="$(wc -l < "$tmp/$id.tsv" | tr -d ' ')"
  jq --arg id "$id" --rawfile k <(cut -f1 "$tmp/$id.tsv") '. + {($id): ($k | split("\n") | map(select(. != "")))}' "$new_state" > "$new_state.next"
  mv "$new_state.next" "$new_state"

  if $baseline; then
    echo "baseline: $id: $count itens (de $total na página)"
    continue
  fi

  if ! jq -e --arg id "$id" 'has($id)' "$seen_file" >/dev/null; then
    echo "AVISO: $id não está em $seen_file; rode --baseline e commite o arquivo." >&2
    failed+=("$name: fonte nova sem estado inicial (rode scripts/check-fiscal-sources.sh --baseline)")
    continue
  fi
  jq -r --arg id "$id" '.[$id][]' "$seen_file" > "$tmp/$id.seen"

  # novo = fora do estado inicial E nunca citado numa issue
  : > "$tmp/$id.new"
  while IFS=$'\t' read -r key title link; do
    grep -qxF -- "$key" "$tmp/$id.seen" && continue
    grep -qF -- "$key" "$cited" && continue
    printf '%s\t%s\t%s\n' "$key" "$title" "$link" >> "$tmp/$id.new"
  done < "$tmp/$id.tsv"
  n="$(wc -l < "$tmp/$id.new" | tr -d ' ')"
  echo "ok: $id: $count itens, $n novo(s)"
  [ "$n" -gt 0 ] || continue

  if [ "$n" -eq 1 ]; then plural="novidade"; else plural="novidades"; fi
  title="Fonte fiscal: $name publicou $n $plural"
  list="$(head -n "$max_listed" "$tmp/$id.new" | awk -F'\t' '{ printf "- %s\n  %s\n", $2, $3 }')"
  [ "$n" -le "$max_listed" ] || list="$list
- ... e mais $((n - max_listed)) (veja a página)"
  body="A página \"$name\" mostra $n item(ns) que ainda não tínhamos visto:

$list

Página vigiada: $url
O que olhar nela: $look

O que conferir:
- Se algum item muda data ou prazo: atualizar docs/fiscal/fiscal-dates.json ($repo_url/docs/fiscal/fiscal-dates.json).
- Se mudou leiaute (campos novos ou regras de validação): ver o gerador de DPS/NFS-e e, na NF-e, o leiaute de api/src/modules/invoice.
- Se mexe em alíquota ou cálculo de IBS/CBS: ver a Calculadora RTC (docs/fiscal/runbooks/rtc-update.md).
- Se não muda nada para nós: pode fechar a issue (os itens daqui não avisam de novo).

Lista de fontes vigiadas: $repo_url/$sources_file"

  if $dry_run; then
    printf 'DRY-RUN: abriria o issue:\n  %s\n%s\n\n' "$title" "$body"
    continue
  fi
  gh label create "$label" --color 1D76DB --description "Novidade em página oficial vigiada" >/dev/null 2>&1 || true
  gh issue create --title "$title" --body "$body" --label "$label" --assignee "$assignee"
  opened=$((opened + 1))
done < <(jq -c '.[]' "$sources_file")

if $baseline; then
  if [ "${#failed[@]}" -gt 0 ]; then
    printf 'ERRO: baseline incompleto, nada gravado:\n' >&2
    printf '  - %s\n' "${failed[@]}" >&2
    exit 1
  fi
  if $dry_run; then
    echo "DRY-RUN: não gravei $seen_file"
  else
    jq -S . "$new_state" > "$seen_file"
    echo "gravado: $seen_file"
  fi
  exit 0
fi

if [ "${#failed[@]}" -gt 0 ]; then
  {
    echo "### Fontes fiscais que não consegui ler"
    printf -- '- %s\n' "${failed[@]}"
  } | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}" >&2
  if [ -n "${GITHUB_ACTIONS:-}" ]; then
    printf '::warning::%s fonte(s) fiscal(is) sem leitura; veja o resumo do job\n' "${#failed[@]}"
  fi
fi
echo "fontes lidas: $ok_count; issues abertas: $opened"
# se NENHUMA fonte foi lida, o problema é nosso (rede, bloqueio): falha o job para aparecer
[ "$ok_count" -gt 0 ]
