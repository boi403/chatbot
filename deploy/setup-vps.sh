#!/usr/bin/env bash
# [VPS/LINUX] Preparação inicial de uma VPS Ubuntu 22.04/24.04 (rodar UMA vez, como root).
#   sudo bash deploy/setup-vps.sh
# Instala Docker (script oficial), configura firewall e swap. Não mexe em Nginx existente.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Execute como root: sudo bash deploy/setup-vps.sh" >&2
  exit 1
fi

echo "==> Atualizando pacotes"
apt-get update -y
apt-get install -y ca-certificates curl git ufw openssl cron

if ! command -v docker >/dev/null 2>&1; then
  echo "==> Instalando Docker (get.docker.com)"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker

DEPLOY_USER="${SUDO_USER:-}"
if [[ -n "$DEPLOY_USER" && "$DEPLOY_USER" != "root" ]]; then
  usermod -aG docker "$DEPLOY_USER"
  echo "==> Usuário $DEPLOY_USER adicionado ao grupo docker (faça logout/login)."
fi

echo "==> Firewall: SSH, HTTP e HTTPS"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable
# Atenção: portas publicadas pelo Docker ignoram o UFW. Por isso o compose
# só publica app/Evolution em 127.0.0.1 e o banco/Redis não publicam nada.

if ! swapon --show | grep -q .; then
  MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
  if (( MEM_MB < 4096 )); then
    echo "==> Criando swap de 2GB (VPS com ${MEM_MB}MB de RAM; o build do Next precisa de memória)"
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
    echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi
fi

echo "==> Pronto. Próximo passo: bash deploy/init-env.sh"
