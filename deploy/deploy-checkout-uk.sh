#!/usr/bin/env bash
# Deploy do checkout UK (Dr.Online Plus) no VPS.
# Instalar em /home/armenio-plus/bin/deploy-checkout-uk.sh (chmod 755) e usar como
# command="..." forçado em ~/.ssh/authorized_keys. Ignora SSH_ORIGINAL_COMMAND:
# faz sempre e só isto: git pull --ff-only do main (deploy key só de leitura,
# sem mudar o remote do clone) + rebuild do serviço checkout-uk.
set -euo pipefail

COMPOSE_DIR=/home/hermes/dronline-plus
REPO_DIR="$COMPOSE_DIR/checkout-uk"
SERVICE=checkout-uk
BRANCH=main
HEALTH_TIMEOUT=90
# Fora de /tmp: essa pasta é partilhada e um symlink no lugar do lock
# fazia o bash truncar o ficheiro apontado.
LOCK_FILE="${HOME:?}/.deploy-checkout-uk.lock"

unset SSH_ORIGINAL_COMMAND || true
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

log() { printf '[deploy-checkout-uk] %s\n' "$*"; }
fail() { log "ERRO: $*"; exit 1; }

# Um deploy de cada vez.
exec 9>>"$LOCK_FILE"
flock -w 300 9 || fail "não obtive o lock em 5 min (outro deploy a correr, ou flock em falta)"

cd "$REPO_DIR" || fail "não encontro $REPO_DIR"

current_branch=$(git rev-parse --abbrev-ref HEAD)
[ "$current_branch" = "$BRANCH" ] || fail "o clone está no branch '$current_branch', esperado '$BRANCH'"

before=$(git rev-parse HEAD)
log "commit antes: $(git rev-parse --short "$before")"

# O origin do clone é HTTPS (a palavra-passe falha) e não se altera.
# A deploy key só de leitura já está em ~/.ssh/github_checkout_ro.
GIT_TERMINAL_PROMPT=0 \
  GIT_SSH_COMMAND="ssh -i ${HOME}/.ssh/github_checkout_ro -o IdentitiesOnly=yes" \
  git pull --ff-only "git@github.com:armeniovganga/dronline-plus-checkout.git" "$BRANCH" \
  || fail "git pull --ff-only falhou (alterações locais ou a deploy key não leu o main?)"

fetched=$(git rev-parse FETCH_HEAD)
after=$(git rev-parse HEAD)
[ "$after" = "$fetched" ] || fail "HEAD ($(git rev-parse --short "$after")) não coincide com o main obtido ($(git rev-parse --short "$fetched"))"
log "commit depois: $(git rev-parse --short "$after")"

cd "$COMPOSE_DIR" || fail "não encontro $COMPOSE_DIR"
docker compose up -d --build "$SERVICE" || fail "docker compose up falhou"

cid=$(docker compose ps -q "$SERVICE")
[ -n "$cid" ] || fail "o container de $SERVICE não está a correr"

has_hc=$(docker inspect -f '{{if .State.Health}}yes{{else}}no{{end}}' "$cid")
deadline=$(( $(date +%s) + HEALTH_TIMEOUT ))
status=unknown
while :; do
  if [ "$has_hc" = yes ]; then
    status=$(docker inspect -f '{{.State.Health.Status}}' "$cid")
    [ "$status" = healthy ] && break
    [ "$status" = unhealthy ] && break
  else
    # Sem HEALTHCHECK no compose: testa /healthz dentro do container (busybox wget do node:alpine).
    body=$(docker exec "$cid" wget -qO- http://127.0.0.1:3000/healthz 2>/dev/null || true)
    if [[ "$body" == *'"ok":true'* || "$body" == *'"ok": true'* ]]; then
      status=healthy
      break
    fi
    status=starting
  fi
  [ "$(date +%s)" -ge "$deadline" ] && break
  sleep 3
done

if [ "$status" != healthy ]; then
  log "últimas linhas do log:"
  docker compose logs --tail 40 "$SERVICE" || true
  fail "$SERVICE não ficou healthy em ${HEALTH_TIMEOUT}s (estado: $status). Rollback: cd $REPO_DIR && git reset --hard $before && cd .. && docker compose up -d --build $SERVICE"
fi

log "OK: $before -> $after, $SERVICE healthy"

# Irlanda e Portugal usam o mesmo código (outro .env): reconstruir os que existirem no compose.
for extra in checkout-ie checkout-pt; do
  if docker compose config --services | grep -qx "$extra"; then
    docker compose up -d --build "$extra" || fail "docker compose up falhou para $extra"
    log "OK: $extra reconstruído"
  fi
done
