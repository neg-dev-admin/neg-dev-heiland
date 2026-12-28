#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Error: please run as root (e.g. sudo ./scripts/readonly.sh status|enable|disable)" >&2
  exit 1
fi

if ! command -v raspi-config >/dev/null 2>&1; then
  echo "Error: raspi-config is required on Raspberry Pi OS." >&2
  exit 1
fi

ACTION="${1:-status}"

label_bool() {
  if [[ "$1" == "0" ]]; then
    echo "enabled (read-only)"
  elif [[ "$1" == "1" ]]; then
    echo "disabled (writable)"
  else
    echo "unknown ($1)"
  fi
}

case "${ACTION}" in
  status)
    overlay_now="$(raspi-config nonint get_overlay_now 2>/dev/null || echo "?")"
    overlay_conf="$(raspi-config nonint get_overlay_conf 2>/dev/null || echo "?")"
    bootro_now="$(raspi-config nonint get_bootro_now 2>/dev/null || echo "?")"
    bootro_conf="$(raspi-config nonint get_bootro_conf 2>/dev/null || echo "?")"
    echo "OverlayFS (current):   $(label_bool "${overlay_now}")"
    echo "OverlayFS (next boot): $(label_bool "${overlay_conf}")"
    echo "Boot RO   (current):   $(label_bool "${bootro_now}")"
    echo "Boot RO   (next boot): $(label_bool "${bootro_conf}")"
    ;;
  enable)
    echo "==> Enabling OverlayFS read-only root and write-protected boot partition..."
    raspi-config nonint do_overlayfs 0
    raspi-config nonint do_bootro 0
    echo "Done. Run 'sudo reboot' to enter read-only appliance mode."
    ;;
  disable)
    echo "==> Disabling write-protected boot partition and OverlayFS read-only root..."
    raspi-config nonint do_bootro 1
    raspi-config nonint do_overlayfs 1
    echo "Done. Run 'sudo reboot' to return to writable mode for updates."
    ;;
  *)
    echo "Usage: sudo $0 {status|enable|disable}" >&2
    exit 1
    ;;
esac
