#!/usr/bin/env python3
"""Fallback PTY bridge for macOS/Linux when node-pty is not installed.
Runs a command inside a real pseudo-terminal and relays bytes over stdin/stdout.
Resize requests arrive in-band as ESC ] BFRESIZE;cols;rows BEL."""
import os, sys, pty, select, signal, fcntl, termios, struct, re

cmd = sys.argv[1:] or [os.environ.get('SHELL', '/bin/sh')]
pid, fd = pty.fork()
if pid == 0:
    try:
        os.execvp(cmd[0], cmd)
    except Exception as e:
        sys.stderr.write(str(e) + '\n')
        os._exit(127)

def set_size(cols, rows):
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        os.kill(pid, signal.SIGWINCH)
    except Exception:
        pass

set_size(int(os.environ.get('BF_COLS', 100)), int(os.environ.get('BF_ROWS', 30)))
RESIZE = re.compile(rb'\x1b\]BFRESIZE;(\d+);(\d+)\x07')
stdin = sys.stdin.fileno()

def handle_resize(m):
    set_size(int(m.group(1)), int(m.group(2)))
    return b''

while True:
    try:
        r, _, _ = select.select([fd, stdin], [], [])
    except InterruptedError:
        continue
    if fd in r:
        try:
            data = os.read(fd, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(1, data)
    if stdin in r:
        data = os.read(stdin, 65536)
        if not data:
            try: os.kill(pid, signal.SIGHUP)
            except Exception: pass
            break
        data = RESIZE.sub(handle_resize, data)
        if data:
            os.write(fd, data)

try:
    _, status = os.waitpid(pid, 0)
    sys.exit(os.waitstatus_to_exitcode(status) if hasattr(os, 'waitstatus_to_exitcode') else 0)
except Exception:
    sys.exit(0)
