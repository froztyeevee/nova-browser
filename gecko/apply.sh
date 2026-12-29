#!/bin/sh
# Turn a clean Firefox checkout into the Nova source tree.
# Usage: sh apply.sh <path to the Firefox checkout>
set -eu
here=$(cd "$(dirname "$0")" && pwd)
cd "${1:?usage: sh apply.sh <path to the Firefox checkout>}"
want=$(tr -d '\r\n' < "$here/UPSTREAM_COMMIT")
[ "$(git rev-parse HEAD)" = "$want" ] || { echo "Check out Firefox commit $want first." >&2; exit 1; }
[ ! -e mozconfig ] || { echo "mozconfig already exists; move it first." >&2; exit 1; }
git -c core.autocrlf=false apply --whitespace=nowarn "$here/nova.patch"
cp -R "$here/new-files/." .
cp "$here/mozconfig" mozconfig
echo "Nova source is ready."
