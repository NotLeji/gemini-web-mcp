import { spawn } from "node:child_process";
import { intro, isCancel, note, outro, select } from "@clack/prompts";
import type { ConfigStore } from "../config/store.js";
import { getDaemonStatus, readRecentLogs, stopDaemon } from "./daemon.js";

export function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

export async function runInteractiveMenu(store: ConfigStore, port: number, pid: number): Promise<void> {
  const cfg = store.load();
  const webUrl = `http://127.0.0.1:${port}/web/`;
  const localMcp = `http://127.0.0.1:${port}/mcp`;
  const publicMcp = cfg.publicBaseUrl ? `${cfg.publicBaseUrl}/mcp` : "(not configured)";

  intro("gwmcp (Gemini Web MCP Gateway)");
  note(
    [
      `Status:     Running (PID ${pid})`,
      `Web UI:     ${webUrl}`,
      `Local MCP:  ${localMcp}`,
      `Public MCP: ${publicMcp}`,
    ].join("\n"),
    "Daemon Ready",
  );

  while (true) {
    const choice = await select({
      message: "Choose an action",
      options: [
        { value: "web", label: "Open Web UI", hint: webUrl },
        { value: "logs", label: "Status & Recent Logs" },
        { value: "stop", label: "Stop Server" },
        { value: "exit", label: "Exit Menu (keep running in background)" },
      ],
    });

    if (isCancel(choice) || choice === "exit") {
      outro(`gwmcp continues running in background (PID ${pid}).`);
      return;
    }

    if (choice === "web") {
      openBrowser(webUrl);
      note(`Opened ${webUrl}`, "Browser");
      continue;
    }

    if (choice === "logs") {
      const status = await getDaemonStatus(store);
      const logs = readRecentLogs(store.paths.logFile, 25);
      note(`Running: ${status.running} (PID ${status.pid ?? "-"})\n\n${logs}`, "Status & Recent Logs");
      continue;
    }

    if (choice === "stop") {
      const res = await stopDaemon(store);
      outro(res.stopped ? `Stopped gwmcp daemon (PID ${res.pid}).` : "Daemon was not running.");
      return;
    }
  }
}
