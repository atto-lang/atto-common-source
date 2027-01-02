#!/usr/bin/env bash
# Compare whole stdout for the same hosted guests across execution modes.
# The normal atto-guests witness is a single integer returned by main.
set -euo pipefail

if (( $# < 2 )); then
    echo "usage: $0 {cranelift|forge|forge-native|llvm|graal|java-jar|java-native} COMPILER [ARGS...]" >&2
    exit 2
fi
mode=$1
shift
compiler=("$@")
case $mode in
    cranelift|forge|graal|java-jar|java-native) ;;
    llvm|forge-native)
        : "${COUNTER_RUNTIME:?set COUNTER_RUNTIME to the backend runtime archive}"
        [[ -f $COUNTER_RUNTIME ]] || { echo "missing counter runtime" >&2; exit 2; } ;;
    *) echo "unknown backend $mode" >&2; exit 2 ;;
esac
corpus=$(cd "$(dirname "$0")/../fixtures/sharded-counter" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/atto-counter.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
export ATTO_COUNTER_WORKERS=${ATTO_COUNTER_WORKERS:-2}

# Run build-only commands separately. A failed compiler or linker cannot be
# mistaken for a guest with empty output. No shell evaluation of command strings.
build_or_run() {
    case $mode in
        cranelift|forge) "${compiler[@]}" run "$src" ;;
        graal) "${compiler[@]}" "$src" ;;
        java-jar) "${compiler[@]}" build --counter-jar "$src" "$bin.jar" ;;
        java-native) "${compiler[@]}" build --counter-native "$src" "$bin" ;;
        forge-native) "${compiler[@]}" emit-counter-rust-v1 "$src" ;;
        llvm) "${compiler[@]}" "$src" ;;
    esac
}

for name in tasks resize growth regrowth u64 unsigned; do
    src="$corpus/$name.atto"
    bin="$work/$name"
    # Outputs in this corpus are decimal numbers separated by pipes. Reject
    # unrecognised expectation syntax instead of silently checking an empty file.
    expected=$(sed -n 's@^// expect-stdout-json: "\([0-9.|-][0-9.|-]*\)"$@\1@p' "$src")
    [[ -n $expected && $expected != *$'\n'* ]] || { echo "bad expectation in $src" >&2; exit 1; }
    printf '%s' "$expected" > "$work/want"
    case $mode in
        cranelift|forge|graal) build_or_run > "$work/got" ;;
        java-jar)
            build_or_run
            "${JAVA:-java}" --limit-modules java.base -jar "$bin.jar" > "$work/got" ;;
        java-native)
            build_or_run
            "$bin" > "$work/got" ;;
        llvm)
            build_or_run > "$bin.ll"
            "${CXX:-clang++}" -O2 -Wno-override-module "$bin.ll" "$COUNTER_RUNTIME" -pthread -o "$bin"
            "$bin" > "$work/got" ;;
        forge-native)
            build_or_run > "$bin.rs"
            "${RUSTC:-rustc}" --edition=2024 --extern "forge_counter_runtime=$COUNTER_RUNTIME" \
                -Dwarnings -O "$bin.rs" -o "$bin"
            "$bin" > "$work/got" ;;
    esac
    if ! cmp -s "$work/want" "$work/got"; then
        echo "$mode $name output differs from $expected" >&2
        diff -u "$work/want" "$work/got" >&2 || true
        exit 1
    fi
    echo "PASS $mode $name $expected"
done

for name in neg_counter_delta neg_counter_width neg_u64_delta neg_u64_overflow; do
    src="$corpus/$name.atto"
    bin="$work/$name"
    status=0
    build_or_run > "$work/out" 2> "$work/err" || status=$?
    case $name in
        neg_counter_width) reason="invalid counter parallelism" ;;
        neg_u64_overflow) reason="invalid u64 literal" ;;
        *) reason="argument" ;;
    esac
    if (( status == 0 || status >= 126 )) || [[ -s $work/out || -e $bin || -e $bin.jar ]] ||
        ! grep -Fq "$reason" "$work/err"; then
        echo "unexpected $mode rejection for $name (exit $status)" >&2
        cat "$work/err" >&2
        exit 1
    fi
    echo "PASS $mode $name rejected"
done
