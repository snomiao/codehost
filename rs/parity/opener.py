"""What the stand-ins for xdg-open and open write (rs/parity/run.sh):

    python3 -I rs/parity/opener.py <log> <name> <SIGPIPE: ignored|default> [args...]

how the opener was started, as far as `openBrowser` of src/cli/open-url.ts
decides it: each argument on its own, three variables by name, whether it
leads a session of its own (`detached: true`), what its standard streams are
(`stdio: "ignore"`), and which other descriptors, ignored and blocked signals
it was given. One write, so that a reader sees all of it or nothing.
"""

import os
import signal
import sys

log, name, sigpipe, *args = sys.argv[1:]
lines = [name] + [f"  argument: {arg}" for arg in args]
for variable in ("BROWSER", "FORCE_COLOR", "CODEHOST_PACKAGE_ROOT"):
    lines.append(f"  {variable}: {os.environ.get(variable, '(not set)')}")
lines.append(f"  leads its session: {os.getsid(0) == os.getpid()}")
null = os.stat("/dev/null").st_rdev
for fd, stream in enumerate(("stdin", "stdout", "stderr")):
    try:
        lines.append(f"  {stream} is /dev/null: {os.fstat(fd).st_rdev == null}")
    except OSError:
        lines.append(f"  {stream}: closed")
others = []
for fd in range(3, 256):
    try:
        os.fstat(fd)
        others.append(fd)
    except OSError:
        pass
lines.append(f"  other descriptors: {others or 'none'}")
# Not SIGPIPE and SIGXFSZ here: python ignores them itself.
own = (signal.SIGPIPE, signal.SIGXFSZ)
ignored = [s.name for s in signal.Signals if s not in own and signal.getsignal(s) == signal.SIG_IGN]
lines.append(f"  ignored signals: {ignored or 'none'}, SIGPIPE: {sigpipe}")
lines.append(f"  blocked signals: {sorted(int(s) for s in signal.pthread_sigmask(signal.SIG_BLOCK, [])) or 'none'}")
out = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
os.write(out, ("\n".join(lines) + "\n").encode("utf-8", "surrogateescape"))
