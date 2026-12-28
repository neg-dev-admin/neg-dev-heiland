#!/usr/bin/env bash
set -euo pipefail

main() {
REPO_URL="${REPO_URL:-https://github.com/neg-dev-admin/neg-dev-heiland.git}"
INSTALL_DIR="${INSTALL_DIR:-/opt/neg-dev-heiland}"
BRANCH="${BRANCH:-main}"
KEEP_LED="${KEEP_LED:-0}"
KEEP_BT="${KEEP_BT:-0}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Error: please run as root (e.g. sudo ./scripts/install.sh)" >&2
  exit 1
fi

if [[ "${ALLOW_OVERLAYFS:-0}" != "1" ]] && command -v raspi-config >/dev/null 2>&1; then
  if [[ "$(raspi-config nonint get_overlay_now 2>/dev/null || echo 1)" == "0" ]]; then
    echo "Error: Read-only OverlayFS is currently active; changes would be lost on reboot." >&2
    echo "Run: sudo ${INSTALL_DIR}/scripts/readonly.sh disable && sudo reboot" >&2
    echo "Then re-run this script, and re-enable read-only mode afterwards." >&2
    exit 1
  fi
fi

if [[ -n "${SERVICE_USER:-}" ]]; then
  TARGET_USER="${SERVICE_USER}"
elif [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
  TARGET_USER="${SUDO_USER}"
elif id -u john >/dev/null 2>&1; then
  TARGET_USER="john"
elif id -u pi >/dev/null 2>&1; then
  TARGET_USER="pi"
else
  TARGET_USER="root"
fi

if ! id -u "${TARGET_USER}" >/dev/null 2>&1; then
  echo "Error: service user '${TARGET_USER}' does not exist." >&2
  exit 1
fi

if [[ -f /boot/firmware/config.txt ]]; then
  BOOT_DIR="/boot/firmware"
elif [[ -f /boot/config.txt ]]; then
  BOOT_DIR="/boot"
else
  echo "Error: could not find Raspberry Pi config.txt in /boot/firmware or /boot." >&2
  exit 1
fi

CONFIG_TXT="${BOOT_DIR}/config.txt"
CMDLINE_TXT="${BOOT_DIR}/cmdline.txt"
BRIDGE_CONFIG="${BOOT_DIR}/negdev-bridge.json"
REBOOT_REQUIRED=0

echo "==> neg-dev-heiland installer"
echo "    Repo:       ${REPO_URL} (${BRANCH})"
echo "    Install:    ${INSTALL_DIR}"
echo "    User:       ${TARGET_USER}"
echo "    Boot dir:   ${BOOT_DIR}"

echo "==> Installing system dependencies..."
export DEBIAN_FRONTEND=noninteractive
export PATH="/usr/local/bin:${PATH}"
NODE_MAJOR_LINE="${NODE_MAJOR_LINE:-v22.x}"
apt-get update -y
apt-get install -y --no-install-recommends git curl ca-certificates avahi-daemon xz-utils
systemctl enable --now avahi-daemon >/dev/null 2>&1 || true

NEED_NODE=1
if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
  if [[ "${NODE_MAJOR}" -ge 20 ]]; then
    NEED_NODE=0
    echo "    Found Node.js $(node -v) and npm $(npm -v), skipping Node.js download."
  fi
fi

if [[ "${NEED_NODE}" -eq 1 ]]; then
  case "$(uname -m)" in
    aarch64|arm64) NODE_ARCH="arm64" ;;
    x86_64|amd64)  NODE_ARCH="x64" ;;
    armv7l)        NODE_ARCH="armv7l" ;;
    *)
      echo "Error: unsupported architecture '$(uname -m)' for official Node.js tarball." >&2
      exit 1
      ;;
  esac

  NODE_BASE_URL="https://nodejs.org/dist/latest-${NODE_MAJOR_LINE}"
  NODE_TMP="$(mktemp -d)"
  echo "==> Downloading official Node.js ${NODE_MAJOR_LINE} (${NODE_ARCH})..."
  curl -fsSL "${NODE_BASE_URL}/SHASUMS256.txt" -o "${NODE_TMP}/SHASUMS256.txt"
  SHA_LINE="$(grep -E "  node-v[0-9]+\.[0-9]+\.[0-9]+-linux-${NODE_ARCH}\.tar\.xz$" "${NODE_TMP}/SHASUMS256.txt" | head -n 1 || true)"
  if [[ -z "${SHA_LINE}" ]]; then
    rm -rf "${NODE_TMP}"
    echo "Error: could not locate linux-${NODE_ARCH}.tar.xz in ${NODE_BASE_URL}/SHASUMS256.txt" >&2
    exit 1
  fi
  TARBALL="$(awk '{print $2}' <<< "${SHA_LINE}")"
  NODE_DIR_NAME="${TARBALL%.tar.xz}"
  curl -fsSL "${NODE_BASE_URL}/${TARBALL}" -o "${NODE_TMP}/${TARBALL}"
  (cd "${NODE_TMP}" && echo "${SHA_LINE}" | sha256sum -c -)
  rm -rf "/usr/local/lib/nodejs/${NODE_DIR_NAME}"
  mkdir -p /usr/local/lib/nodejs
  tar -xJf "${NODE_TMP}/${TARBALL}" -C /usr/local/lib/nodejs
  ln -sf "/usr/local/lib/nodejs/${NODE_DIR_NAME}/bin/node" /usr/local/bin/node
  ln -sf "/usr/local/lib/nodejs/${NODE_DIR_NAME}/bin/npm" /usr/local/bin/npm
  ln -sf "/usr/local/lib/nodejs/${NODE_DIR_NAME}/bin/npx" /usr/local/bin/npx
  rm -rf "${NODE_TMP}"
fi

# Double-check Node version after install
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [[ "${NODE_MAJOR}" -lt 20 ]]; then
  echo "Error: Node.js >= 20 is required (found $(node -v))." >&2
  exit 1
fi

NODE_BIN="$(command -v node)"
echo "    Using Node.js $(node -v) at ${NODE_BIN}"

echo "==> Fetching source into ${INSTALL_DIR}..."
if [[ -d "${INSTALL_DIR}/.git" ]]; then
  git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" fetch origin "${BRANCH}"
  git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" checkout -B "${BRANCH}" "origin/${BRANCH}"
  git -c safe.directory="${INSTALL_DIR}" -C "${INSTALL_DIR}" reset --hard "origin/${BRANCH}"
else
  mkdir -p "$(dirname "${INSTALL_DIR}")"
  git clone --branch "${BRANCH}" --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
fi

echo "==> Installing npm dependencies, building, and testing..."
chown -R "${TARGET_USER}:${TARGET_USER}" "${INSTALL_DIR}"
cd "${INSTALL_DIR}"
NODE_OPTIONS="--max-old-space-size=256" npm ci
NODE_OPTIONS="--max-old-space-size=256" npm test
npm prune --omit=dev
chown -R "${TARGET_USER}:${TARGET_USER}" "${INSTALL_DIR}"

echo "==> Configuring user groups (${TARGET_USER})..."
for grp in dialout gpio; do
  if getent group "${grp}" >/dev/null 2>&1; then
    usermod -aG "${grp}" "${TARGET_USER}"
  fi
done

echo "==> Configuring ${CONFIG_TXT}..."
MARKER_START="# >>> neg-dev-heiland managed >>>"
MARKER_END="# <<< neg-dev-heiland managed <<<"
MANAGED_BLOCK="${MARKER_START}
[all]
enable_uart=1"
if [[ "${KEEP_BT}" != "1" ]]; then
  MANAGED_BLOCK="${MANAGED_BLOCK}
dtoverlay=disable-bt"
fi
if [[ "${KEEP_LED}" != "1" ]]; then
  MANAGED_BLOCK="${MANAGED_BLOCK}
dtparam=act_led_trigger=none
dtparam=act_led_activelow=off"
fi
MANAGED_BLOCK="${MANAGED_BLOCK}
dtparam=watchdog=on
${MARKER_END}"

TMP_CFG="$(mktemp)"
awk -v start="${MARKER_START}" -v end="${MARKER_END}" '
  $0 == start { skip = 1; next }
  $0 == end { skip = 0; next }
  !skip { print }
' "${CONFIG_TXT}" > "${TMP_CFG}"
printf '\n%s\n' "${MANAGED_BLOCK}" >> "${TMP_CFG}"

if ! cmp -s "${CONFIG_TXT}" "${TMP_CFG}"; then
  cp "${CONFIG_TXT}" "${CONFIG_TXT}.bak.negdev"
  cat "${TMP_CFG}" > "${CONFIG_TXT}"
  REBOOT_REQUIRED=1
  echo "    Updated ${CONFIG_TXT} (backup saved to ${CONFIG_TXT}.bak.negdev)."
else
  echo "    ${CONFIG_TXT} already up to date."
fi
rm -f "${TMP_CFG}"

echo "==> Disabling Linux serial console on UART..."
if command -v raspi-config >/dev/null 2>&1; then
  raspi-config nonint do_serial_cons 1 || true
fi
if [[ -f "${CMDLINE_TXT}" ]]; then
  TMP_CMD="$(mktemp)"
  sed -E 's/console=(serial0|ttyAMA0|ttyS0),[0-9]+[[:space:]]*//g' "${CMDLINE_TXT}" > "${TMP_CMD}"
  if ! cmp -s "${CMDLINE_TXT}" "${TMP_CMD}"; then
    cp "${CMDLINE_TXT}" "${CMDLINE_TXT}.bak.negdev"
    cat "${TMP_CMD}" > "${CMDLINE_TXT}"
    REBOOT_REQUIRED=1
    echo "    Removed serial console from ${CMDLINE_TXT}."
  else
    echo "    ${CMDLINE_TXT} already clean."
  fi
  rm -f "${TMP_CMD}"
fi
for svc in serial-getty@ttyAMA0.service serial-getty@serial0.service hciuart.service; do
  if systemctl list-unit-files "${svc}" >/dev/null 2>&1; then
    systemctl disable --now "${svc}" >/dev/null 2>&1 || true
  fi
done

echo "==> Configuring volatile journald logs, watchdog, and swap..."
mkdir -p /etc/systemd/journald.conf.d /etc/systemd/system.conf.d
cat > /etc/systemd/journald.conf.d/neg-dev-heiland.conf <<'EOF'
[Journal]
Storage=volatile
RuntimeMaxUse=16M
EOF

cat > /etc/systemd/system.conf.d/neg-dev-heiland-watchdog.conf <<'EOF'
[Manager]
RuntimeWatchdogSec=15
RebootWatchdogSec=2min
EOF

if systemctl list-unit-files dphys-swapfile.service >/dev/null 2>&1; then
  systemctl disable --now dphys-swapfile.service >/dev/null 2>&1 || true
fi

if [[ ! -f "${BRIDGE_CONFIG}" ]]; then
  echo "{}" > "${BRIDGE_CONFIG}"
  echo "    Initialized persistent config at ${BRIDGE_CONFIG}."
fi

mkdir -p /var/lib/neg-dev-heiland
chown "${TARGET_USER}:${TARGET_USER}" /var/lib/neg-dev-heiland
chmod 700 /var/lib/neg-dev-heiland

echo "==> Installing systemd service (neg-dev-heiland.service)..."
sed \
  -e "s|__SERVICE_USER__|${TARGET_USER}|g" \
  -e "s|__INSTALL_DIR__|${INSTALL_DIR}|g" \
  -e "s|/usr/bin/node|${NODE_BIN}|g" \
  "${INSTALL_DIR}/systemd/neg-dev-heiland.service" \
  > /etc/systemd/system/neg-dev-heiland.service

systemctl daemon-reload
systemctl restart systemd-journald >/dev/null 2>&1 || true
systemctl enable neg-dev-heiland.service

chmod +x "${INSTALL_DIR}/scripts/install.sh" "${INSTALL_DIR}/scripts/readonly.sh"

HOSTNAME_SHORT="$(hostname -s)"
echo ""
echo "==> Install complete!"
echo "    Service:    neg-dev-heiland.service (enabled)"
echo "    Config:     /var/lib/neg-dev-heiland/config.json (seed: ${BRIDGE_CONFIG})"
echo "    Logs:       sudo journalctl -u neg-dev-heiland -f"
echo "    Read-only:  sudo ${INSTALL_DIR}/scripts/readonly.sh status"
echo "    mDNS host:  ${HOSTNAME_SHORT}.local"
echo "    Admin UI:   http://${HOSTNAME_SHORT}.local:3030"

if [[ "${REBOOT_REQUIRED}" -eq 1 ]]; then
  echo ""
  echo "    NOTE: Hardware config changed (PL011 UART / LED / watchdog)."
  echo "    Run 'sudo reboot' now to activate changes and start the bridge."
else
  systemctl restart neg-dev-heiland.service
  echo "    Service restarted and running."
fi
}

main "$@"
