const SECRET_NAME_RE = /TOKEN|SECRET|PASSW|API_?KEY|PRIVATE|CREDENTIAL|AUTH(?!OR)/i;
const SECRET_PREFIXES = ["GWMCP_", "NGROK_", "CLOUDFLARE_", "TAILSCALE_"];
const KEEP_KEYS = new Set(["SSH_AUTH_SOCK"]);

const SAFE_GIT_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ["core.fsmonitor", "false"],
  ["safe.bareRepository", "explicit"],
];

function isSecretEnvKey(name: string): boolean {
  const upper = name.toUpperCase();
  if (KEEP_KEYS.has(upper)) {
    return false;
  }
  return SECRET_NAME_RE.test(name) || SECRET_PREFIXES.some((prefix) => upper.startsWith(prefix));
}

export function sanitizeCommandEnv(
  env: NodeJS.ProcessEnv,
  stripSecretEnv = true,
): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) {
      continue;
    }
    if (stripSecretEnv && isSecretEnvKey(name)) {
      continue;
    }
    out[name] = value;
  }
  out.GWMCP = "1";
  out.TERM = "xterm-256color";
  return out;
}

export function withSafeGit(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  const parsedCount = Number(out.GIT_CONFIG_COUNT ?? 0);
  let count = Number.isFinite(parsedCount) && parsedCount > 0 ? Math.floor(parsedCount) : 0;
  for (const [key, value] of SAFE_GIT_CONFIG) {
    out[`GIT_CONFIG_KEY_${count}`] = key;
    out[`GIT_CONFIG_VALUE_${count}`] = value;
    count++;
  }
  out.GIT_CONFIG_COUNT = String(count);
  return out;
}
