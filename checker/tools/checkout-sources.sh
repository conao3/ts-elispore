#!/bin/sh
# Check out the pinned sources that the rules in a checks report cite.
# Usage: checkout-sources.sh <checks.json> <directory>
set -eu
report=$1
directory=$2

checkout() {
  name=$1 url=$2 ref=$3 path=$4
  [ -n "$ref" ] || { echo "no pinned revision for $name in $report" >&2; exit 1; }
  git init --quiet "$directory/$name"
  git -C "$directory/$name" sparse-checkout set --no-cone "$path"
  git -C "$directory/$name" fetch --quiet --depth 1 --filter=blob:none "$url" "$ref"
  git -C "$directory/$name" remote remove origin 2>/dev/null || true
  git -C "$directory/$name" remote add origin "$url"
  git -C "$directory/$name" config remote.origin.promisor true
  git -C "$directory/$name" config remote.origin.partialclonefilter blob:none
  git -C "$directory/$name" checkout --quiet --detach FETCH_HEAD
}

pinned() {
  grep -o "github\.com/$1/blob/[0-9a-f]\{40\}" "$report" | sed 's|.*/||' | sort -u | head -n 1
}
emacs=$(grep -o 'Reference Manual (Emacs [0-9.]*)' "$report" | sed 's/.*Emacs \([0-9.]*\))/\1/' | sort -u | head -n 1)

checkout melpa https://github.com/melpa/melpa "$(pinned melpa/melpa)" /CONTRIBUTING.org
checkout melpazoid https://github.com/riscy/melpazoid "$(pinned riscy/melpazoid)" /melpazoid/
checkout emacs https://github.com/emacs-mirror/emacs "${emacs:+refs/tags/emacs-$emacs}" /doc/lispref/
