#!/usr/bin/env bash
# Use the five local compiler builds. Never change the source between backends.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
backend=${1:?backend}
repo=$(cd "${2:?compiler checkout}" && pwd -P)
out=$(cd "${3:?generated corpus directory}" && pwd -P)
scratch=$(mktemp -d)
scratch=$(cd "$scratch" && pwd -P)
export TMPDIR="$scratch"
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$scratch"' EXIT
git -C "$repo" rev-parse HEAD > "$scratch/revision"
if [[ -n $(git -C "$repo" status --porcelain --untracked-files=no) ]]; then
    echo "Compiler tree has uncommitted changes, recording diff hash" >&2
    git -C "$repo" diff HEAD --binary | git hash-object --stdin >> "$scratch/revision"
fi
guests=("$out"/*.atto)
case "$backend" in
  java)
    cp="$repo/target/classes:${JAVA_DEPS:?Java runtime dependency classpath}"
    javac --release 22 -proc:none -d "$scratch" -cp "$cp" "$here/JavaMatrix.java"
    java -Dpolyglot.engine.WarnInterpreterOnly=false -cp "$scratch:$cp" JavaMatrix "${guests[@]}" >"$scratch/results"
    ;;
  net)
    lib="$repo/verification/Ores.Net.Tests/bin/Release/net10.0"
    cp "$here/Program.cs" "$here/Matrix.csproj" "$lib/Ores.Net.Compiler.Core.dll" "$lib/Ores.Net.Runtime.dll" "$lib/Mono.Cecil.dll" "$scratch/"
    dotnet build "$scratch/Matrix.csproj" -c Release >&2
    dotnet "$scratch/bin/Release/net10.0/Matrix.dll" "${guests[@]}" >"$scratch/results"
    ;;
  rs)
    node "$here/wasm.mjs" "$repo/target/debug/attoc" "$scratch" "${guests[@]}" >"$scratch/results"
    ;;
  llvm|cranelift)
    bin=orescranelift
    if [[ $backend == llvm ]]; then
        repo="$repo/nominal-compiler"
        bin=atto-llvm
    fi
    cp "$here/native.rs" "$scratch/"
    cp "$repo/tests/support/nominal_guest.rs" "$scratch/"
    env "CARGO_BIN_EXE_$bin=$repo/target/debug/$bin" CARGO_TARGET_TMPDIR="$scratch" CARGO_MANIFEST_DIR="$repo" \
        rustc --edition 2024 "$scratch/native.rs" -o "$scratch/native"
    "$scratch/native" "${guests[@]}" >"$scratch/results"
    ;;
  *) echo "unknown backend $backend" >&2; exit 2 ;;
esac
mv "$scratch/revision" "$out/$backend.revision"
mv "$scratch/results" "$out/$backend.tsv"
