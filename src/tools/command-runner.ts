import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface CommandRunnerOptions {
  defaultCwd: string;
  holdMs: number;
  maxOutputBytes: number;
}

export interface RunningTaskSummary {
  taskId: string;
  sessionId: string;
  command: string;
  cwd: string;
  startedAt: number;
  status: "running" | "done" | "canceled";
  exitCode: number | null;
  logFile: string;
}

interface ManagedTask extends RunningTaskSummary {
  child: ChildProcess;
  output: string;
  donePromise: Promise<void>;
}

const ANSI_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~]|\][^\x07\x1B]*(?:\x07|\x1B\\))/g;

const PTY_SHIM = `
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

function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function capOutput(raw: string, maxBytes: number, logFile: string): string {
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

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class CommandRunner {
  private readonly tasks = new Map<string, ManagedTask>();
  private readonly logDir: string;
  private readonly hasPython3: boolean;

  constructor(private readonly getOptions: () => CommandRunnerOptions) {
    this.logDir = join(tmpdir(), "gwmcp-logs");
    mkdirSync(this.logDir, { recursive: true });
    this.hasPython3 = spawnSync("python3", ["--version"], { stdio: "ignore" }).status === 0;
  }

  async runCommand(
    sessionId: string,
    args: { CommandLine: string; WaitMsBeforeAsync?: number; IsDaemon?: boolean; Cwd?: string },
  ): Promise<string> {
    const opts = this.getOptions();
    const cwd = args.Cwd || opts.defaultCwd;
    const taskId = `task-${randomBytes(4).toString("hex")}`;
    const logFile = join(this.logDir, `${taskId}.log`);
    writeFileSync(logFile, "", "utf8");

    const child = this.hasPython3
      ? spawn("python3", ["-u", "-c", PTY_SHIM, args.CommandLine], {
          cwd,
          detached: true,
          stdio: ["pipe", "pipe", "pipe"],
          env: { ...process.env, TERM: "xterm-256color" },
        })
      : spawn(process.env.SHELL || "/bin/sh", ["-c", args.CommandLine], {
          cwd,
          detached: true,
          stdio: ["pipe", "pipe", "pipe"],
        });

    let resolveDone!: () => void;
    const donePromise = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const task: ManagedTask = {
      taskId,
      sessionId,
      command: args.CommandLine,
      cwd,
      startedAt: Date.now(),
      status: "running",
      exitCode: null,
      logFile,
      child,
      output: "",
      donePromise,
    };
    this.tasks.set(taskId, task);

    child.stdin?.on("error", () => {
      // Prevent uncaught EPIPE if child exits while writing stdin
    });

    const maxMemChars = Math.max(opts.maxOutputBytes * 4, 32_768);
    const onChunk = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      task.output += text;
      if (task.output.length > maxMemChars) {
        task.output = task.output.slice(-maxMemChars);
      }
      try {
        appendFileSync(logFile, text, "utf8");
      } catch {
        // Ignore temp log append errors
      }
    };
    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.on("close", (code) => {
      if (task.status === "running") {
        task.status = "done";
      }
      task.exitCode = code ?? (task.status === "canceled" ? -1 : 0);
      this.pruneFinishedTasks();
      resolveDone();
    });
    child.on("error", (err) => {
      task.output += `\n[spawn error] ${err.message}\n`;
      if (task.status === "running") {
        task.status = "done";
        task.exitCode = 1;
      }
      resolveDone();
    });

    const holdWindow = args.IsDaemon
      ? Math.max(50, Math.min(args.WaitMsBeforeAsync ?? 500, 5000))
      : opts.holdMs;

    await Promise.race([donePromise, sleepMs(holdWindow)]);
    return this.formatTaskResult(task, opts.maxOutputBytes);
  }

  async manageTask(
    sessionId: string,
    args: { Action: "list" | "status" | "send_input" | "kill"; TaskId?: string; Input?: string },
  ): Promise<string> {
    const opts = this.getOptions();
    if (args.Action === "list") {
      const owned = [...this.tasks.values()].filter((t) => t.sessionId === sessionId);
      if (owned.length === 0) {
        return "No tasks in this session.";
      }
      return owned
        .map((t) => `${t.taskId} [${t.status}] exit=${t.exitCode ?? "-"} cmd=${t.command}`)
        .join("\n");
    }

    if (!args.TaskId) {
      throw new Error(`TaskId is required for Action=${args.Action}`);
    }
    const task = this.tasks.get(args.TaskId);
    if (!task || task.sessionId !== sessionId) {
      throw new Error(`Task not found in session: ${args.TaskId}`);
    }

    if (args.Action === "status") {
      if (task.status === "running") {
        await Promise.race([task.donePromise, sleepMs(opts.holdMs)]);
      }
      return this.formatTaskResult(task, opts.maxOutputBytes);
    }

    if (args.Action === "send_input") {
      if (task.status !== "running" || !task.child.stdin || !task.child.stdin.writable || task.child.stdin.destroyed) {
        throw new Error(`Task ${task.taskId} is not running`);
      }
      task.child.stdin.write(args.Input ?? "");
      return `Sent input to ${task.taskId}`;
    }

    if (args.Action === "kill") {
      this.killProcessGroup(task);
      await Promise.race([task.donePromise, sleepMs(1000)]);
      return `Task ${task.taskId} CANCELED.`;
    }

    throw new Error(`Unsupported Action: ${String(args.Action)}`);
  }

  listAllRunningTasks(): RunningTaskSummary[] {
    return [...this.tasks.values()]
      .filter((t) => t.status === "running")
      .map(({ taskId, sessionId, command, cwd, startedAt, status, exitCode, logFile }) => ({
        taskId,
        sessionId,
        command,
        cwd,
        startedAt,
        status,
        exitCode,
        logFile,
      }));
  }

  killTaskById(taskId: string): boolean {
    const task = this.tasks.get(taskId);
    if (!task || task.status !== "running") {
      return false;
    }
    this.killProcessGroup(task);
    return true;
  }

  async shutdownAll(): Promise<void> {
    const running = [...this.tasks.values()].filter((t) => t.status === "running");
    for (const task of running) {
      this.killProcessGroup(task);
    }
    await Promise.race([Promise.all(running.map((t) => t.donePromise)), sleepMs(1500)]);
  }

  private pruneFinishedTasks(): void {
    if (this.tasks.size <= 100) return;
    for (const [id, task] of this.tasks) {
      if (task.status !== "running") {
        this.tasks.delete(id);
        if (this.tasks.size <= 100) break;
      }
    }
  }

  private killProcessGroup(task: ManagedTask): void {
    task.status = "canceled";
    if (task.child.pid) {
      try {
        process.kill(-task.child.pid, "SIGKILL");
      } catch {
        // Ignore ESRCH if group already exited
      }
    }
    try {
      task.child.kill("SIGKILL");
    } catch {
      // Ignore already exited
    }
  }

  private formatTaskResult(task: ManagedTask, maxOutputBytes: number): string {
    const body = capOutput(task.output, maxOutputBytes, task.logFile).trimEnd();
    if (task.status === "running") {
      return `Status: RUNNING\nTaskId: ${task.taskId}\nLog: ${task.logFile}\n${body}`.trimEnd();
    }
    const statusLabel = task.status === "canceled" ? "CANCELED" : "DONE";
    return `Status: ${statusLabel}\nExit code: ${task.exitCode ?? 0}\nTaskId: ${task.taskId}\n${body}`.trimEnd();
  }
}
