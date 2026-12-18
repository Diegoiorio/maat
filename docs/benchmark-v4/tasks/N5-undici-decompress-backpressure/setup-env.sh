#!/bin/bash
# Prepares one copy of the task, with the network open: bash setup-env.sh <copy> <deps dir>
# Pinned: the packages by the project's own package-lock.json (`npm ci`, which refuses a lock that does not match
# package.json), with the npm and Node that the benchmark pins. Downloads go once into <deps dir>; node_modules is
# private to the copy and already excluded.
#   <deps dir>/npm-cache/   the npm cache (read-only during the run)
#   <deps dir>/pristine/    node_modules at the starting commit, untouched by the run
# Install scripts are not run (`--ignore-scripts`): the project's own `prepare` only installs git hooks, and the
# test suite needs no compiled package. The one script the suite needs is run by hand: the test package
# @metcoder95/https-pem writes a self-signed key and certificate at install time, without which every TLS test fails.
set -eu
copy=$(cd "$1" && pwd)
mkdir -p "$2"
deps=$(cd "$2" && pwd)

command -v node >/dev/null || { echo "node not found" >&2; exit 1; }
case "$(node -v)" in v22.*) ;; *) echo "Node 22 required, found $(node -v)" >&2; exit 1 ;; esac
[ -f "$copy/package-lock.json" ] || { echo "setup-env: $copy has no package-lock.json" >&2; exit 1; }

cd "$copy"
npm ci --ignore-scripts --no-audit --no-fund --cache "$deps/npm-cache" --prefer-offline
pem=node_modules/@metcoder95/https-pem
[ -f "$pem/install.js" ] || { echo "setup-env: $pem not installed" >&2; exit 1; }
(cd "$pem" && node install.js)
[ -s "$pem/cert.pem" ] && [ -s "$pem/key.pem" ] || { echo "setup-env: no test certificate" >&2; exit 1; }

if [ ! -d "$deps/pristine/node_modules" ]; then
  mkdir -p "$deps/pristine"
  rm -rf "$deps/pristine/node_modules.tmp"
  cp -a "$copy/node_modules" "$deps/pristine/node_modules.tmp"
  mv "$deps/pristine/node_modules.tmp" "$deps/pristine/node_modules"
fi
echo "setup-env: node $(node -v), npm $(npm -v), $(find node_modules -maxdepth 2 -name package.json | wc -l) packages"
