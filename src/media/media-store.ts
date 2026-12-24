import { randomBytes } from "node:crypto";
import { Router } from "express";
import { MediaConfigSchema, type MediaConfig } from "../config/schema.js";
import type { ToolResultBlock } from "../tools/file-tools.js";
import {
  optimizeImage,
  readImageDimensions,
  type CompressorName,
  type ImageDimensions,
  type OptimizedImage,
  type OptimizeImageOptions,
} from "./image-optimizer.js";

export {
  optimizeImage,
  readImageDimensions,
  type CompressorName,
  type ImageDimensions,
  type OptimizedImage,
  type OptimizeImageOptions,
};

export interface StoredMedia {
  token: string;
  ext: string;
  buf: Buffer;
  mimeType: string;
  createdAt: number;
  expiresAt: number;
}

const DEFAULT_MEDIA_CONFIG: MediaConfig = MediaConfigSchema.parse({});
const FILE_PARAM_RE = /^([A-Za-z0-9_-]{16,64})(?:\.([a-z0-9]{1,8}))?$/;

const MIME_EXT_MAP: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "video/mp4": "mp4",
};

function mimeToExt(mimeType: string): string {
  const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
  return MIME_EXT_MAP[normalized] ?? "bin";
}

export class MediaStore {
  private readonly entries = new Map<string, StoredMedia>();
  private totalBytes = 0;
  private ttlMs: number;
  private maxItems: number;
  private maxTotalBytes: number;

  constructor(config: Partial<MediaConfig> = {}) {
    this.ttlMs = config.ttlMs ?? DEFAULT_MEDIA_CONFIG.ttlMs;
    this.maxItems = config.maxItems ?? DEFAULT_MEDIA_CONFIG.maxItems;
    this.maxTotalBytes = config.maxTotalBytes ?? DEFAULT_MEDIA_CONFIG.maxTotalBytes;
  }

  configure(config: Partial<MediaConfig>): void {
    if (typeof config.ttlMs === "number") this.ttlMs = config.ttlMs;
    if (typeof config.maxItems === "number") this.maxItems = config.maxItems;
    if (typeof config.maxTotalBytes === "number") this.maxTotalBytes = config.maxTotalBytes;
    this.evict(Date.now());
  }

  put(buf: Buffer, mimeType: string, now = Date.now()): StoredMedia {
    const token = randomBytes(16).toString("base64url");
    const ext = mimeToExt(mimeType);
    const entry: StoredMedia = {
      token,
      ext,
      buf,
      mimeType,
      createdAt: now,
      expiresAt: now + this.ttlMs,
    };
    this.entries.set(token, entry);
    this.totalBytes += buf.length;
    this.evict(now);
    return entry;
  }

  get(fileParam: string, now = Date.now()): StoredMedia | null {
    const match = FILE_PARAM_RE.exec(fileParam);
    if (!match) return null;
    const token = match[1]!;
    const reqExt = match[2];
    const entry = this.entries.get(token);
    if (!entry) return null;
    if (reqExt !== undefined && reqExt !== entry.ext) return null;
    if (now >= entry.expiresAt) {
      this.deleteEntry(token, entry);
      return null;
    }
    return entry;
  }

  size(): number {
    this.pruneExpired(Date.now());
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  private deleteEntry(token: string, entry: StoredMedia): void {
    this.entries.delete(token);
    this.totalBytes = Math.max(0, this.totalBytes - entry.buf.length);
  }

  private pruneExpired(now: number): void {
    for (const [token, entry] of this.entries) {
      if (now >= entry.expiresAt) {
        this.deleteEntry(token, entry);
      }
    }
  }

  private evict(now: number): void {
    this.pruneExpired(now);
    for (const [token, entry] of this.entries) {
      if (this.entries.size <= this.maxItems && this.totalBytes <= this.maxTotalBytes) {
        break;
      }
      // Keep the most recently inserted entry even if it alone exceeds maxTotalBytes
      if (this.entries.size <= 1) {
        break;
      }
      this.deleteEntry(token, entry);
    }
  }
}

export function createMediaRouter(store: MediaStore): Router {
  const router = Router();

  router.get("/:file", (req, res) => {
    const entry = store.get(String(req.params.file ?? ""));
    if (!entry) {
      res.status(404).type("text/plain").send("Not Found");
      return;
    }
    const inline = entry.mimeType.startsWith("image/") || entry.mimeType === "application/pdf";
    res.setHeader("Content-Type", entry.mimeType);
    res.setHeader("Content-Length", String(entry.buf.length));
    res.setHeader("Cache-Control", "private, no-store, max-age=0");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", inline ? "inline" : "attachment");
    res.status(200).send(entry.buf);
  });

  return router;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTtl(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) {
    return `${ms / 60_000}m`;
  }
  return `${Math.round(ms / 1000)}s`;
}

function sanitizeAlt(label: string): string {
  return label.replace(/[\[\]\r\n]/g, "_").trim() || "image";
}

export async function materializeMediaBlocks(
  blocks: ToolResultBlock[],
  store: MediaStore,
  baseUrl: string,
  mediaConfig: MediaConfig,
  label = "media",
): Promise<ToolResultBlock[]> {
  const hasMedia = blocks.some((b) => b.type === "image" || b.type === "resource");
  if (!hasMedia) {
    return blocks;
  }

  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const ttlText = formatTtl(mediaConfig.ttlMs);
  const result: ToolResultBlock[] = [];

  for (const block of blocks) {
    if (block.type === "text") {
      result.push(block);
      continue;
    }

    if (block.type === "image") {
      const deliveryMode = mediaConfig.deliveryMode ?? "url";
      const rawBuf = Buffer.from(block.data, "base64");
      const origDims = readImageDimensions(rawBuf, block.mimeType);
      const opt = await optimizeImage(rawBuf, block.mimeType, {
        maxWidth: mediaConfig.maxWidth,
        jpegQuality: mediaConfig.jpegQuality,
      });

      const parts: string[] = [`Image: ${label}`];
      if (origDims && opt.width && opt.height) {
        parts.push(
          origDims.width !== opt.width || origDims.height !== opt.height
            ? `${origDims.width}x${origDims.height} -> ${opt.width}x${opt.height}`
            : `${origDims.width}x${origDims.height}`,
        );
      } else if (origDims) {
        parts.push(`${origDims.width}x${origDims.height}`);
      } else if (opt.width && opt.height) {
        parts.push(`${opt.width}x${opt.height}`);
      }
      parts.push(opt.mimeType);
      parts.push(
        opt.buf.length !== rawBuf.length
          ? `${formatBytes(opt.buf.length)} (was ${formatBytes(rawBuf.length)})`
          : formatBytes(opt.buf.length),
      );
      if (deliveryMode !== "inline") {
        parts.push(`expires in ${ttlText}`);
      }

      if (deliveryMode === "inline") {
        result.push({
          type: "text",
          text: `[${parts.join(" | ")}]`,
        });
        result.push({
          type: "image",
          data: opt.buf.toString("base64"),
          mimeType: opt.mimeType,
        });
        continue;
      }

      const stored = store.put(opt.buf, opt.mimeType);
      const url = `${normalizedBase}/media/${stored.token}.${stored.ext}`;
      const alt = sanitizeAlt(label);

      if (deliveryMode === "both") {
        result.push({
          type: "text",
          text: `[${parts.join(" | ")}]\nURL: ${url}\n![${alt}](${url})`,
        });
        result.push({
          type: "image",
          data: opt.buf.toString("base64"),
          mimeType: opt.mimeType,
        });
        continue;
      }

      const tmpPath = `/tmp/gwmcp-img.${stored.ext}`;
      result.push({
        type: "text",
        text: `[${parts.join(" | ")}]\nURL: ${url}\n![${alt}](${url})\nNote: This /media/ URL is text-only. To see pixels, run in sandbox execute_bash:\ncurl -fsSL "${url}" -o ${tmpPath}\nThen open ${tmpPath} with sandbox view_file. Never infer visual contents from metadata alone.`,
      });
      continue;
    }

    const buf = Buffer.from(block.resource.blob, "base64");
    const stored = store.put(buf, block.resource.mimeType);
    const url = `${normalizedBase}/media/${stored.token}.${stored.ext}`;
    result.push({
      type: "text",
      text: `[Resource: ${label} | ${block.resource.mimeType} | ${formatBytes(buf.length)} | expires in ${ttlText}]\nURL: ${url}`,
    });
  }

  return result;
}
