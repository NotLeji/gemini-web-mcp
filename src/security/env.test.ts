import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sanitizeCommandEnv, withSafeGit } from "./env.js";

describe("sanitizeCommandEnv", () => {
  it("strips secret env vars and vendor prefixes while keeping SSH_AUTH_SOCK and GIT_AUTHOR_NAME", () => {
    const raw: NodeJS.ProcessEnv = {
      PATH: "/usr/bin:/bin",
      HOME: "/home/tester",
      OPENAI_API_KEY: "sk-secret",
      MY_APIKEY: "abc",
      GITHUB_TOKEN: "ghp_123",
      DB_PASSWORD: "pw",
      APP_SECRET: "shh",
      AWS_PRIVATE_KEY: "pem",
      GOOGLE_APPLICATION_CREDENTIALS: "/tmp/cred.json",
      CUSTOM_AUTH_HEADER: "Bearer x",
      GWMCP_OWNER_TOKEN: "owner-secret",
      NGROK_AUTHTOKEN: "ngrok-secret",
      CLOUDFLARE_ZONE: "cf-secret",
      TAILSCALE_KEY: "ts-secret",
      SSH_AUTH_SOCK: "/tmp/ssh-agent.sock",
      GIT_AUTHOR_NAME: "Test Author",
      GIT_AUTHOR_EMAIL: "test@example.com",
    };

    const sanitized = sanitizeCommandEnv(raw, true);

    assert.equal(sanitized.PATH, "/usr/bin:/bin");
    assert.equal(sanitized.HOME, "/home/tester");
    assert.equal(sanitized.SSH_AUTH_SOCK, "/tmp/ssh-agent.sock");
    assert.equal(sanitized.GIT_AUTHOR_NAME, "Test Author");
    assert.equal(sanitized.GIT_AUTHOR_EMAIL, "test@example.com");
    assert.equal(sanitized.GWMCP, "1");
    assert.equal(sanitized.TERM, "xterm-256color");

    for (const removed of [
      "OPENAI_API_KEY",
      "MY_APIKEY",
      "GITHUB_TOKEN",
      "DB_PASSWORD",
      "APP_SECRET",
      "AWS_PRIVATE_KEY",
      "GOOGLE_APPLICATION_CREDENTIALS",
      "CUSTOM_AUTH_HEADER",
      "GWMCP_OWNER_TOKEN",
      "NGROK_AUTHTOKEN",
      "CLOUDFLARE_ZONE",
      "TAILSCALE_KEY",
    ]) {
      assert.equal(sanitized[removed], undefined, `${removed} should be stripped`);
    }
  });

  it("preserves secrets when stripSecretEnv is false while still setting GWMCP and TERM", () => {
    const raw: NodeJS.ProcessEnv = {
      PATH: "/usr/bin",
      OPENAI_API_KEY: "sk-keep",
      GWMCP_DEBUG: "1",
    };

    const out = sanitizeCommandEnv(raw, false);
    assert.equal(out.OPENAI_API_KEY, "sk-keep");
    assert.equal(out.GWMCP_DEBUG, "1");
    assert.equal(out.GWMCP, "1");
    assert.equal(out.TERM, "xterm-256color");
  });
});

describe("withSafeGit", () => {
  it("sets core.fsmonitor=false and safe.bareRepository=explicit without clobbering existing GIT_CONFIG_COUNT", () => {
    const existing: NodeJS.ProcessEnv = {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "user.name",
      GIT_CONFIG_VALUE_0: "Tester",
    };

    const next = withSafeGit(existing);
    assert.equal(next.GIT_CONFIG_COUNT, "3");
    assert.equal(next.GIT_CONFIG_KEY_0, "user.name");
    assert.equal(next.GIT_CONFIG_VALUE_0, "Tester");
    assert.equal(next.GIT_CONFIG_KEY_1, "core.fsmonitor");
    assert.equal(next.GIT_CONFIG_VALUE_1, "false");
    assert.equal(next.GIT_CONFIG_KEY_2, "safe.bareRepository");
    assert.equal(next.GIT_CONFIG_VALUE_2, "explicit");
    assert.equal(existing.GIT_CONFIG_COUNT, "1");
  });
});
