#!/bin/sh
# Everything that shows the binary behaves like the TypeScript, in one go:
#
#   sh rs/parity/proof.sh <rustify's templates/parity/parity.mjs> <the codehost binary>
#
# from anywhere, after `bun install` in the repository (node-datachannel's
# install script fetches its prebuilt addon, which every command loads). The
# CI workflow runs this against the binary it has just built, on Linux,
# macOS and Windows (its parity-platforms), in bash; on Windows that is Git
# for Windows' bash.
#
#   1. rs/parity.json is what rs/parity.gen.mjs writes, and the smoke lines
#      of the two workflows are the same (rs/parity/smoke.mjs);
#   2. every case, TypeScript (`bun src/cli/index.ts`) against the binary,
#      both behind rs/parity/run.sh;
#   2b. the same with a pseudo-terminal as standard input, output and error
#      (rs/parity/terminal.py): there bun prints console.error in red, and
#      the binary hands back what writes to standard error. The hand-back
#      check below is not repeated on a terminal, where those cases go back.
#      Not on Windows, which has no pseudo-terminal for python's pty;
#   3. the binary alone against the runner's stand-in package, which fails
#      unless exactly the cases marked "handback" for this system reach the
#      JavaScript. The binary hands back when node-datachannel's addon is
#      not where `require` would find it, so a stub of that package is put
#      in the directory the runner makes its stand-in in (its temp
#      directory);
#   4. `cargo test`: the unit tests, and the comparisons with bun
#      (rs/src/compare.rs): the helpers against the TypeScript's own
#      functions, what the binary takes for a quiet project file, what it
#      loads from some thousand generated sets of .env files, and the
#      win32 paths against path.win32 (on Windows only the unit tests: the
#      comparisons start bun with POSIX paths). This builds the crate again
#      from the same sources and Cargo.lock.
#
# Each run gets a temp directory of its own, removed afterwards.
set -u
usage="usage: proof.sh <parity.mjs> <binary>"

# Git Bash on Windows: paths go to Windows programs (node, the binary) as
# C:/…, the one spelling that both they and the shell read.
windows=false
case "${RUSTIFY_PLATFORM:-$(uname -s)}" in
  win32*|MINGW*|MSYS*|CYGWIN*) windows=true ;;
esac
spelt() {
  if $windows; then cygpath -m "$1"; else printf '%s\n' "$1"; fi
}
absolute() {
  case "$1" in
    /*|[A-Za-z]:[\\/]*) spelt "$1" ;;
    *) spelt "$PWD/$1" ;;
  esac
}
runner=$(absolute "${1:?$usage}")
binary=$(absolute "${2:?$usage}")
cd "$(dirname "$0")/../.." || exit 1
repo=$(spelt "$PWD")

node rs/parity.gen.mjs --check || exit 1
node rs/parity/smoke.mjs || exit 1

# The git stand-in for Windows, where only a git.exe is found: run.sh puts it
# on PATH when it is there.
if $windows; then
  mkdir -p rs/target/parity
  rustc --edition 2021 -o rs/target/parity/git.exe rs/parity/git_stand_in.rs || exit 1
fi

# The cases compare what the git stand-in logged. Where neither
# implementation reached it, their logs would be alike too: see here that
# each of them does.
for implementation in "bun $repo/src/cli/index.ts" "env CODEHOST_PACKAGE_ROOT=$repo $binary"; do
  probe=$(spelt "$(mktemp -d)")
  (cd "$probe" && TMPDIR=$probe CODEHOST_NO_SELF_UPDATE=1 sh "$repo/rs/parity/run.sh" $implementation open --print --anon > /dev/null 2>&1)
  if ! grep -q 'rev-parse --is-inside-work-tree' "$probe/git.log" 2> /dev/null; then
    echo "proof.sh: the git stand-in was not started by: $implementation"
    rm -rf "$probe"
    exit 1
  fi
  rm -rf "$probe"
done
echo "proof.sh: both implementations start the git stand-in"

# One run of the runner, in a temp directory of its own: TMPDIR, and TEMP
# and TMP, which node reads on Windows.
run_in() {
  dir=$1
  shift
  TMPDIR=$dir TEMP=$dir TMP=$dir node "$runner" "$@"
}

failed=0
plain=$(spelt "$(mktemp -d)")
run_in "$plain" --cases rs/parity.json \
  --ts "sh rs/parity/run.sh bun src/cli/index.ts" \
  --rs "env CODEHOST_PACKAGE_ROOT=$repo sh rs/parity/run.sh $binary" || failed=1
rm -rf "$plain"

if $windows; then
  echo "proof.sh: not run on a terminal: Windows has no pseudo-terminal for rs/parity/terminal.py"
else
  terminal=$(mktemp -d)
  run_in "$terminal" --cases rs/parity.json \
    --ts "python3 rs/parity/terminal.py sh rs/parity/run.sh bun src/cli/index.ts" \
    --rs "env CODEHOST_PACKAGE_ROOT=$repo python3 rs/parity/terminal.py sh rs/parity/run.sh $binary" || failed=1
  rm -rf "$terminal"
fi

handback=$(spelt "$(mktemp -d)")
stub="$handback/node_modules/node-datachannel"
mkdir -p "$stub/build/Release"
printf '{"name": "node-datachannel"}\n' > "$stub/package.json"
: > "$stub/build/Release/node_datachannel.node"
run_in "$handback" --cases rs/parity.json \
  --rs "sh rs/parity/run.sh $binary" \
  --handback CODEHOST_PACKAGE_ROOT=src/cli/index.ts || failed=1
rm -rf "$handback"

cargo test --locked --manifest-path rs/Cargo.toml || failed=1
exit $failed
