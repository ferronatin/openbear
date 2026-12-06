#!/usr/bin/env bash
# OpenBear installer for a Linux server (VPS).
#   curl -fsSL https://raw.githubusercontent.com/ferronatin/openbear/main/install.sh | sudo bash
#
# Installs Docker if needed, starts OpenBear and, with a domain, HTTPS (Caddy + Let's Encrypt).
# Everything else (password, AI, WhatsApp QR) is done in the panel, in the browser.
# Without questions: OPENBEAR_DOMAIN=bot.example.com OPENBEAR_EMAIL=me@example.com bash install.sh
set -euo pipefail

DIR="${OPENBEAR_DIR:-/opt/openbear}"
IMAGE="${OPENBEAR_IMAGE:-ghcr.io/ferronatin/openbear:latest}"
PORT="${OPENBEAR_PORT:-3000}"
DOMAIN="${OPENBEAR_DOMAIN:-}"
EMAIL="${OPENBEAR_EMAIL:-}"

purple() { printf '\033[38;2;139;109;255m%s\033[0m\n' "$1"; }
bold() { printf '\033[1m%s\033[0m\n' "$1"; }
ok() { printf '\033[32m✔\033[0m  %s\n' "$1"; }
fail() { printf '\033[31m✖  %s\033[0m\n' "$1" >&2; exit 1; }
ask() { # ask "question" default -> answer (reads the keyboard even when piped from curl)
  local answer=""
  if [ -r /dev/tty ]; then read -r -p "$1 " answer </dev/tty || true; fi
  printf '%s' "${answer:-$2}"
}

echo
purple '  ▄▀▀█▄▄▄▄▄▄▄▄█▀▀▄'
purple '  ▀█▀██████████▀█▀   OpenBear'
purple '   ███▀▀████▀▀███    Instalador para servidor / server installer'
purple '   ███▀▀▀▀▀▀▀▀███'
purple '    ▀██████████▀'
echo

[ "$(id -u)" -eq 0 ] || fail "Rode como root (sudo) / run as root (sudo)."
command -v curl >/dev/null || { apt-get update -qq && apt-get install -y -qq curl >/dev/null; }

if ! command -v docker >/dev/null; then
  echo "Instalando o Docker / installing Docker…"
  curl -fsSL https://get.docker.com | sh >/dev/null
  systemctl enable --now docker >/dev/null 2>&1 || true
fi
docker compose version >/dev/null 2>&1 || fail "Docker Compose não encontrado / not found."
ok "Docker $(docker --version | awk '{print $3}' | tr -d ,)"

if [ -z "$DOMAIN" ] && [ -z "${OPENBEAR_NO_DOMAIN:-}" ]; then
  DOMAIN="$(ask 'Domínio para o painel com HTTPS (ex.: bot.seusite.com), ou Enter para usar o IP:' '')"
fi
if [ -n "$DOMAIN" ] && [ -z "$EMAIL" ]; then
  EMAIL="$(ask 'E-mail para o certificado HTTPS (Let'"'"'s Encrypt):' '')"
fi

mkdir -p "$DIR"
cd "$DIR"

if [ -n "$DOMAIN" ]; then
  cat > Caddyfile <<CADDY
{
  ${EMAIL:+email $EMAIL}
}
$DOMAIN {
  encode gzip
  reverse_proxy openbear:3000
}
CADDY
  cat > docker-compose.yml <<COMPOSE
services:
  openbear:
    image: $IMAGE
    container_name: openbear
    restart: unless-stopped
    volumes:
      - openbear_data:/data
    environment:
      - TZ=${TZ:-America/Sao_Paulo}
  caddy:
    image: caddy:2
    container_name: openbear-caddy
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - openbear
volumes:
  openbear_data:
  caddy_data:
  caddy_config:
COMPOSE
  URL="https://$DOMAIN"
else
  cat > docker-compose.yml <<COMPOSE
services:
  openbear:
    image: $IMAGE
    container_name: openbear
    restart: unless-stopped
    ports:
      - "$PORT:3000"
    volumes:
      - openbear_data:/data
    environment:
      - TZ=${TZ:-America/Sao_Paulo}
volumes:
  openbear_data:
COMPOSE
  IP="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
  URL="http://$IP:$PORT"
fi
ok "Configuração em $DIR"

echo "Baixando e iniciando o OpenBear / pulling and starting…"
docker compose pull -q
docker compose up -d >/dev/null

for _ in $(seq 1 30); do
  if docker exec openbear node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null; then break; fi
  sleep 2
done
ok "OpenBear rodando / running"

echo
bold "  Abra o painel / open the panel:  $URL"
echo
echo "  • Crie a senha, escolha a IA e leia o QR code do WhatsApp, tudo no navegador."
if [ -n "$DOMAIN" ]; then
  echo "  • O domínio $DOMAIN precisa apontar (DNS, registro A) para o IP deste servidor."
else
  echo "  • Sem domínio o painel fica sem HTTPS: libere a porta $PORT no firewall, ou rode de novo com um domínio."
fi
echo "  • Atualizar / update:  cd $DIR && docker compose pull && docker compose up -d"
echo "  • Logs:                docker logs -f openbear"
echo
