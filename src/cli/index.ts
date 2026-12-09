import { ConfigStore } from "../config/store.js";
import { getDaemonStatus, readRecentLogs, startDaemon, stopDaemon } from "./daemon.js";
import { openBrowser, runInteractiveMenu } from "./menu.js";

function parseFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < argv.length) {
    return argv[idx + 1];
  }
  return undefined;
}

function parsePortArg(argv: string[]): number | undefined {
  const raw = parseFlag(argv, "--port");
  if (!raw) return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : undefined;
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const store = new ConfigStore();
  const cmd = argv[0];

  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(
      [
        "Usage: gwmcp [command] [options]",
        "",
        "Commands:",
        "  (default)             Start daemon in background and open interactive menu",
        "  start [--port N]      Start daemon in background",
        "  stop                  Stop running daemon",
        "  restart [--port N]    Restart daemon",
        "  status                Show daemon status and URLs",
        "  web                   Open Web UI in default browser",
        "  logs [-n N]           Show recent daemon logs",
        "  init [--public-url U] [--port N]  Initialize config and print Owner Password",
      ].join("\n"),
    );
    return;
  }

  if (!cmd) {
    const started = await startDaemon(store);
    if (process.stdin.isTTY && process.stdout.isTTY) {
      await runInteractiveMenu(store, started.port, started.pid);
    } else {
      console.log(`gwmcp running (PID ${started.pid}) at http://127.0.0.1:${started.port}/web/`);
    }
    return;
  }

  if (cmd === "start") {
    const started = await startDaemon(store, { port: parsePortArg(argv) });
    console.log(
      started.alreadyRunning
        ? `gwmcp already running (PID ${started.pid}) at http://127.0.0.1:${started.port}/web/`
        : `gwmcp started (PID ${started.pid}) at http://127.0.0.1:${started.port}/web/`,
    );
    return;
  }

  if (cmd === "stop") {
    const res = await stopDaemon(store);
    console.log(res.stopped ? `Stopped gwmcp (PID ${res.pid})` : "gwmcp is not running");
    return;
  }

  if (cmd === "restart") {
    await stopDaemon(store);
    const started = await startDaemon(store, { port: parsePortArg(argv) });
    console.log(`gwmcp restarted (PID ${started.pid}) at http://127.0.0.1:${started.port}/web/`);
    return;
  }

  if (cmd === "status") {
    const status = await getDaemonStatus(store);
    const cfg = store.load();
    console.log(
      JSON.stringify(
        {
          running: status.running,
          pid: status.pid,
          port: status.port,
          webUrl: `http://127.0.0.1:${status.port}/web/`,
          localMcpUrl: `http://127.0.0.1:${status.port}/mcp`,
          publicMcpUrl: cfg.publicBaseUrl ? `${cfg.publicBaseUrl}/mcp` : "",
        },
        null,
        2,
      ),
    );
    return;
  }

  if (cmd === "web") {
    const status = await getDaemonStatus(store);
    const url = `http://127.0.0.1:${status.port}/web/`;
    if (!status.running) {
      await startDaemon(store);
    }
    openBrowser(url);
    console.log(`Opened ${url}`);
    return;
  }

  if (cmd === "logs") {
    const n = Number(parseFlag(argv, "-n") ?? 40) || 40;
    console.log(readRecentLogs(store.paths.logFile, n));
    return;
  }

  if (cmd === "init") {
    const current = store.load();
    const publicUrl = parseFlag(argv, "--public-url");
    const port = parsePortArg(argv);
    const saved = store.save({
      ...current,
      port: port ?? current.port,
      publicBaseUrl: publicUrl !== undefined ? publicUrl : current.publicBaseUrl,
    });
    const token = store.getOwnerToken();
    console.log(`Config:         ${store.paths.configFile}`);
    console.log(`Auth file:      ${store.paths.authFile}`);
    console.log(`Port:           ${saved.port}`);
    console.log(`Public URL:     ${saved.publicBaseUrl || "(not set)"}`);
    console.log(`Owner Password: ${token}`);
    return;
  }

  console.error(`Unknown command: ${cmd}. Run "gwmcp --help".`);
  process.exitCode = 1;
}
