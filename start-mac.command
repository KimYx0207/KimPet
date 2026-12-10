#!/bin/bash
cd "$(dirname "$0")"
if [ ! -f "dist-electron/main.js" ]; then
  echo "Building MossPuff..."
  npm run build
fi
if [ ! -d "node_modules/electron/dist" ]; then
  echo "Installing Electron binary..."
  node node_modules/electron/install.js
fi
npx electron . >/dev/null 2>&1 &
