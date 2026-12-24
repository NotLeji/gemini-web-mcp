import { createHmac, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { ConfigStore } from "../config/store.js";

export const SESSION_COOKIE_NAME = "gwmcp_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const LOOPBACK_ADDRS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const PROXY_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "cf-connecting-ip",
  "x-real-ip",
] as const;

export interface LoopbackCheckRequest {
  socket?: { remoteAddress?: string };
  headers: Record<string, string | string[] | undefined>;
}

export function isDirectLoopback(req: LoopbackCheckRequest): boolean {
  const remote = req.socket?.remoteAddress ?? "";
  if (!LOOPBACK_ADDRS.has(remote)) {
    return false;
  }
  for (const header of PROXY_HEADERS) {
    if (req.headers[header] !== undefined) {
      return false;
    }
  }
  return true;
}

function parseCookies(headerValue: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headerValue) return result;
  for (const part of headerValue.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        // Ignore malformed percent-encoded cookie values
      }
    }
  }
  return result;
}

export function signSessionCookie(ownerToken: string, issuedAt = Date.now()): string {
  const payload = `v1.${issuedAt}`;
  const sig = createHmac("sha256", ownerToken).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionCookie(
  cookieValue: string | undefined,
  ownerToken: string,
  now = Date.now(),
): boolean {
  if (!cookieValue) return false;
  const parts = cookieValue.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const issuedAt = Number(parts[1]);
  if (!Number.isFinite(issuedAt) || issuedAt > now + 60_000 || now - issuedAt > SESSION_TTL_MS) {
    return false;
  }
  const payload = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", ownerToken).update(payload).digest("base64url");
  const a = Buffer.from(parts[2] ?? "", "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isRequestAuthenticated(req: Request, configStore: ConfigStore): boolean {
  if (isDirectLoopback(req)) {
    return true;
  }
  const cookies = parseCookies(req.headers.cookie);
  return verifySessionCookie(cookies[SESSION_COOKIE_NAME], configStore.getOwnerToken());
}

export function setSessionCookieHeader(req: Request, res: Response, ownerToken: string): void {
  const value = signSessionCookie(ownerToken);
  const protoHeader = req.headers["x-forwarded-proto"];
  const isHttps =
    req.protocol === "https" ||
    (typeof protoHeader === "string" && protoHeader.split(",")[0]?.trim().toLowerCase() === "https");
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push("Secure");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

export function clearSessionCookieHeader(res: Response): void {
  res.setHeader("Set-Cookie", `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

const PUBLIC_API_PATHS = new Set(["/auth/login", "/auth/logout", "/auth/status"]);

export function createWebAuthMiddleware(configStore: ConfigStore) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (PUBLIC_API_PATHS.has(req.path)) {
      next();
      return;
    }
    if (isRequestAuthenticated(req, configStore)) {
      next();
      return;
    }
    res.status(401).json({ error: "Authentication required" });
  };
}
