const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;

export const PTY_SHIM = `
import fcntl, os, pty, select, struct, subprocess, sys, termios
master, slave = pty.openpty()
fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", 24, 80, 0, 0))
shell = os.environ.get("SHELL", "/bin/bash")
if not os.path.exists(shell):
    shell = "/bin/sh"
proc = subprocess.Popen([shell, "-c", sys.argv[1]], stdin=slave, stdout=slave, stderr=slave, close_fds=True)
os.close(slave)
stdin_fd = sys.stdin.fileno()
stdin_open = True
while True:
    rfds = [master] + ([stdin_fd] if stdin_open else [])
    r, _, _ = select.select(rfds, [], [], 0.1)
    if master in r:
        try:
            data = os.read(master, 4096)
            if not data:
                break
            os.write(sys.stdout.fileno(), data)
        except OSError:
            break
    if stdin_open and stdin_fd in r:
        data = os.read(stdin_fd, 4096)
        if not data:
            stdin_open = False
        else:
            os.write(master, data)
    if proc.poll() is not None:
        while True:
            r2, _, _ = select.select([master], [], [], 0.05)
            if master not in r2:
                break
            try:
                data = os.read(master, 4096)
                if not data:
                    break
                os.write(sys.stdout.fileno(), data)
            except OSError:
                break
        break
os.close(master)
sys.exit(proc.wait())
`;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function capOutput(raw: string, maxBytes: number, logFile: string): string {
  const clean = stripAnsi(raw);
  const buf = Buffer.from(clean, "utf8");
  if (buf.length <= maxBytes) {
    return clean;
  }
  const half = Math.floor(maxBytes / 2);
  const head = buf.subarray(0, half).toString("utf8");
  const tail = buf.subarray(buf.length - half).toString("utf8");
  return `${head}\n... [truncated ${buf.length - maxBytes} bytes; full log: ${logFile}] ...\n${tail}`;
}
