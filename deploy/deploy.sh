#!/usr/bin/env bash
# [VPS/LINUX] Deploy/atualização: git pull -> build -> migração -> restart -> health check.
#   bash deploy/deploy.sh            # atualiza a partir do git
#   bash deploy/deploy.sh --no-pull  # só rebuild do código atual
#   bash deploy/deploy.sh --no-pull --no-build  # só reinicia (ex.: após editar .env.production)
set -euo pipefail
cd "$(dirname "$0")/.."

ENV_FILE=.env.production
[[ -f $ENV_FILE ]] || { echo "Falta $ENV_FILE. Rode: bash deploy/init-env.sh" >&2; exit 1; }
set -a; source $ENV_FILE; set +a

PROFILES=()
[[ "${PROXY:-caddy}" == "caddy" ]] && PROFILES+=(--profile caddy)
[[ -n "${EVOLUTION_DOMAIN:-}" ]] && PROFILES+=(--profile evolution)
dc() { docker compose --env-file "$ENV_FILE" "${PROFILES[@]}" "$@"; }

PULL=1; BUILD=1
for arg in "$@"; do
  case "$arg" in
    --no-pull) PULL=0 ;;
    --no-build) BUILD=0 ;;
    *) echo "Opção desconhecida: $arg" >&2; exit 1 ;;
  esac
done

if [[ $PULL -eq 1 ]]; then
  echo "==> git pull"
  git pull --ff-only
fi
echo "==> Versão: $(git rev-parse --short HEAD) - $(git log -1 --pretty=%s)"

if [[ $BUILD -eq 1 ]]; then
  echo "==> Build das imagens"
  dc build
fi

echo "==> Subindo serviços (a migração roda antes do app)"
dc up -d --remove-orphans $([[ $BUILD -eq 0 ]] && echo --no-build)

echo "==> Resultado da migração"
dc logs --no-log-prefix migrate | tail -5

echo "==> Aguardando o app responder"
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${APP_PORT:-3000}/ping" >/dev/null 2>&1; then
    echo "    app OK (local)"
    break
  fi
  [[ $i -eq 30 ]] && { echo "App não respondeu. Logs:"; dc logs --tail 80 app; exit 1; }
  sleep 2
done

if curl -fsS "https://$DOMAIN/ping" >/dev/null 2>&1; then
  echo "    https://$DOMAIN OK"
else
  echo "    AVISO: https://$DOMAIN ainda não responde (DNS propagando ou certificado sendo emitido)."
  echo "    Veja: docker compose --env-file $ENV_FILE logs caddy"
fi

docker image prune -f >/dev/null
dc ps
