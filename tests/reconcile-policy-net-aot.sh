#!/usr/bin/env bash
# Exact shared fixture; both compiler and app are released Native AOT binaries.
set -euo pipefail
source_file="$(realpath "$1")"
test "$(git hash-object --no-filters "$source_file")" = bc4eee426239a579468023066c6d5cf3690f577a
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
test ! -e artifacts/reconcile-policy
bash scripts/publish-linux.sh "$source_file" artifacts/reconcile-policy
compiler="$PWD/artifacts/compiler/linux-x64/oresnet"
cil="$PWD/artifacts/generated/linux-x64/OresGenerated.dll"
app="$PWD/artifacts/reconcile-policy/linux-x64/oreslang-app"
bash verification/assert-linux-native-release.sh "$compiler"
bash verification/assert-linux-native-release.sh "$app"
test -s "$cil"
timeout 10s "$app" >"$work/stdout" 2>"$work/stderr"
printf '42\n' >"$work/expected"
cmp "$work/stdout" "$work/expected"
test ! -s "$work/stderr"
sha256sum "$source_file" "$compiler" "$cil" "$app" | tee "$work/release.sha"
sed 's/reconcile_action(2, 1, 0, 0, 2)/reconcile_action(true, 1, 0, 0, 2)/' "$source_file" >"$work/wrong-type.atto"
! cmp -s "$source_file" "$work/wrong-type.atto"
status=0
timeout 20s "$compiler" compile "$work/wrong-type.atto" --out "$work/rejected.dll" >"$work/negative.stdout" 2>"$work/negative.stderr" || status=$?
test "$status" = 1
test ! -s "$work/negative.stdout"
test ! -e "$work/rejected.dll"
grep -Ei 'type|bool|scalar identifier|expected integer' "$work/negative.stderr"
sha256sum -c "$work/release.sha"
git diff --quiet
git diff --cached --quiet
echo 'RECONCILE_NET_NATIVE_AOT_PASS value=42 exit=0 negative=1'
