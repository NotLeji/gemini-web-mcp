import type { Request, Response } from "express";

export const DEFAULT_SSE_KEEPALIVE_MS = 20_000;

export interface SseStreamOptions {
  keepAliveMs?: number;
  initialComment?: string;
  onClose?: () => void;
}

export interface SseStreamHandle {
  write: (chunk: string) => boolean;
  close: () => void;
}

export function openSseStream(req: Request, res: Response, options: SseStreamOptions = {}): SseStreamHandle {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const rawComment = options.initialComment ?? " connected";
  const initialComment = rawComment.startsWith(":") ? rawComment : `:${rawComment}`;
  res.write(`${initialComment}\n\n`);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    options.onClose?.();
    if (!res.writableEnded) {
      res.end();
    }
  };

  const heartbeat = setInterval(() => {
    if (res.writableEnded || res.destroyed) {
      close();
      return;
    }
    res.write(": ping\n\n");
  }, options.keepAliveMs ?? DEFAULT_SSE_KEEPALIVE_MS);
  heartbeat.unref?.();

  req.on("close", close);
  res.on("close", close);
  res.on("error", close);

  return {
    write: (chunk: string) => {
      if (closed || res.writableEnded || res.destroyed) {
        return false;
      }
      return res.write(chunk);
    },
    close,
  };
}
