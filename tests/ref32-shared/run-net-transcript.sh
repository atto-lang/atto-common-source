#!/usr/bin/env bash
set -euo pipefail
source="$1"
work="$2"
mkdir -p "$work"
cp tests/ref32-shared/net/Program.cs tests/ref32-shared/net/NetTranscript.csproj "$work/"
cp "$source/runtime/Ores.Net.Runtime/ActorArena.cs" "$source/runtime/Ores.Net.Runtime/ActorArenaBudget.cs" "$work/"
sha256sum "$work"/*.cs "$work"/*.csproj
dotnet --version
node tests/ref32-shared/oracle.mjs "$work/input" "$work/expected"
node tests/ref32-shared/portable-projection.mjs "$work/input" "$work/expected" "$work/portable.input" "$work/portable.expected"
for config in Debug Release; do
  dotnet build "$work/NetTranscript.csproj" -c "$config" --nologo
  dotnet "$work/bin/$config/net10.0/NetTranscript.dll" < "$work/portable.input" > "$work/$config.out" 2> "$work/$config.err"
  cat "$work/$config.err"
  grep -Fx 'NET_ARENA_LIFETIME_CONTROLS_PASS 9' "$work/$config.err"
  cmp "$work/portable.expected" "$work/$config.out"
  echo "NET_ARENA_TRANSCRIPT_PASS $config $(wc -l < "$work/$config.out")"
done
sha256sum "$work/portable.input" "$work/portable.expected" "$work/Debug.out" "$work/Release.out"
