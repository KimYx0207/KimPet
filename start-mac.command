#!/bin/bash

fail() {
  local status="$1"
  shift
  printf '\nKimPet: %s\n' "$*" >&2
  if [ -t 0 ] && [ -z "${CI:-}" ]; then
    read -r -p "Press Enter to close... " kimpet_reply
  fi
  exit "$status"
}

cd "$(dirname "$0")" || fail 1 "Cannot open the project directory."
command -v node >/dev/null 2>&1 || fail 1 "Node.js is missing. Install Node.js 22.12 or later, then reopen this launcher."
command -v npm >/dev/null 2>&1 || fail 1 "npm is missing. Install Node.js 22.12 or later, then reopen this launcher."

if [ ! -f "node_modules/electron/package.json" ]; then
  fail 1 "Dependencies are missing. Run npm ci in this project directory, then reopen this launcher."
fi

# The Electron package's public CLI checks its version and cached binary.
# --no prevents npm from installing an unrelated package if the local CLI is missing.
echo "Preparing Electron binary..."
npm exec --no -- install-electron || fail "$?" "Electron installation failed. See the error above."

# npm start builds the current source, then launches the entry declared in package.json.
echo "Building and starting KimPet..."
npm start || fail "$?" "Build or startup failed. See the error above."
