#!/usr/bin/env bash
# Builds the app and assembles release/kol-dashboard.tar.gz, ready to upload to the host.
set -euo pipefail
cd "$(dirname "$0")/.."

npm ci
npm run build

rm -rf release
mkdir -p release/app
cp -R .next/standalone/. release/app/
mkdir -p release/app/.next
cp -R .next/static release/app/.next/static
[ -d public ] && cp -R public release/app/public || true

tar -czf release/kol-dashboard.tar.gz -C release/app .
echo "Built release/kol-dashboard.tar.gz"
