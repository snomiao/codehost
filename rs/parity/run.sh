#!/bin/sh
# Runs one implementation for a parity case:
#
#   sh rs/parity/run.sh <command> [args...]
#
# in front of both (`bun src/cli/index.ts` and the binary). In the case's own
# temp directory ($TMPDIR, which the runner makes for every run) it puts
# stand-ins first on PATH:
#
#   git              writes its arguments to $TMPDIR/git.log and runs the
#                    real git, so that a case can compare what each
#                    implementation asked git
#   xdg-open, open   write to $TMPDIR/browser.log how they were started
#                    (rs/parity/opener.py) and do nothing: no case means to
#                    open a browser, and the cases of `open` print that log
#                    to show none was asked to
#
# These variables of the case steer it, and are not passed on:
#
#   PARITY_CD=<dir>    start the command in that directory below the case's
#                      directory (which the runner cannot choose)
#   PARITY_NO_GIT=1    no git at all: PATH holds only a link to bun
#   PARITY_PATH_PREFIX=<dir>  put <dir> (relative, say) first on PATH
#   PARITY_PRINTF_ENV=<name>=<format>  set <name> to what printf makes of
#                      <format>: a value that is not UTF-8 (`\377`), which
#                      the cases file, being JSON, cannot hold
#   PARITY_NO_OPENER=1 no stand-ins for xdg-open and open (with
#                      PARITY_NO_GIT=1: no opener at all on PATH)
#   PARITY_BROKEN_OPENER=1  xdg-open and open are there and cannot be
#                      started: their #! line names no program
#   PARITY_DESCRIPTOR=1  descriptor 7 is open when the command starts; the
#                      git stand-in adds a line to its log if it gets it
#   PARITY_GIT_ENV=1   the git stand-in also writes the environment it was
#                      given to $TMPDIR/git.env, sorted, once per command,
#                      without what the shell sets (PWD, OLDPWD, SHLVL,
#                      _): what bun's .env files gave git, and that git does
#                      not see CODEHOST_PACKAGE_ROOT, which only the binary
#                      is started with
#
# On Windows (Git Bash) the runner writes TMPDIR as C:/…, while PATH there is
# a list of POSIX paths, so the stand-ins' directory goes on it as /c/….
# There both runtimes look git up as git.exe, git.cmd or git.bat, so the
# stand-in is a program, rs/parity/git_stand_in.rs, which proof.sh builds
# (without it the cases show no git commands); the opener stand-ins are not
# used there (no case starts one).
set -eu

here=$(cd "$(dirname "$0")" && pwd)

shims="$TMPDIR/shims"
mkdir -p "$shims"
shims_on_path=$shims
windows=
if command -v cygpath > /dev/null 2>&1; then
  windows=1
  shims_on_path=$(cygpath -u "$shims")
fi
for opener in xdg-open open; do
  [ "${PARITY_NO_OPENER:-}" = 1 ] && break
  if [ "${PARITY_BROKEN_OPENER:-}" = 1 ]; then
    printf '#!/nonexistent/interpreter\n' > "$shims/$opener"
  else
    # A child of its own says whether SIGPIPE is ignored: python ignores it.
    cat > "$shims/$opener" << EOF
#!/bin/sh
pipe=\$(sh -c 'kill -PIPE \$\$; echo ignored')
exec python3 -I "$here/opener.py" "$TMPDIR/browser.log" "$opener" "\${pipe:-default}" "\$@"
EOF
  fi
  chmod +x "$shims/$opener"
done

if [ "${PARITY_NO_GIT:-}" = 1 ]; then
  bun=$(command -v bun)
  if [ -n "$windows" ]; then
    # A Windows program finds bun only as bun.exe, and Git Bash's ln -s
    # would copy it: a hard link, or a copy where that cannot be made.
    case $bun in *.exe) ;; *) bun=$bun.exe ;; esac
    ln "$bun" "$shims/bun.exe" 2> /dev/null || cp "$bun" "$shims/bun.exe"
  else
    ln -s "$bun" "$shims/bun"
  fi
  PATH="$shims_on_path"
else
  real_git=$(command -v git)
  record_env=
  if [ "${PARITY_GIT_ENV:-}" = 1 ]; then
    record_env="{ printf 'git %s\\n' \"\$*\"; env | grep -Ev '^(PWD|OLDPWD|SHLVL|_)=' | LC_ALL=C sort; } >> \"$TMPDIR/git.env\""
  fi
  cat > "$shims/git" << EOF
#!/bin/sh
printf 'git %s\n' "\$*" >> "$TMPDIR/git.log"
if (: <&7) 2> /dev/null; then echo "  with descriptor 7" >> "$TMPDIR/git.log"; fi
$record_env
exec "$real_git" "\$@"
EOF
  chmod +x "$shims/git"
  if [ -n "$windows" ] && [ -f "$here/../target/parity/git.exe" ]; then
    case $real_git in *.exe) ;; *) real_git=$real_git.exe ;; esac
    cp "$here/../target/parity/git.exe" "$shims/git.exe"
    printf '%s\n%s\n%s\n' "$(cygpath -m "$real_git")" "$(cygpath -m "$TMPDIR")" "${PARITY_GIT_ENV:-0}" > "$shims/git.exe.conf"
  fi
  PATH="$shims_on_path:$PATH"
fi
if [ -n "${PARITY_PATH_PREFIX:-}" ]; then
  PATH="$PARITY_PATH_PREFIX:$PATH"
fi
export PATH
unset PARITY_NO_GIT PARITY_PATH_PREFIX PARITY_GIT_ENV PARITY_NO_OPENER PARITY_BROKEN_OPENER

if [ -n "${PARITY_PRINTF_ENV:-}" ]; then
  name=${PARITY_PRINTF_ENV%%=*}
  value=$(printf "${PARITY_PRINTF_ENV#*=}")
  export "$name=$value"
fi
unset PARITY_PRINTF_ENV

if [ "${PARITY_DESCRIPTOR:-}" = 1 ]; then
  exec 7< /dev/null
fi
unset PARITY_DESCRIPTOR

if [ -n "${PARITY_CD:-}" ]; then
  cd "$PARITY_CD"
fi
unset PARITY_CD

exec "$@"
