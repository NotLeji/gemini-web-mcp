import { spawn } from "node:child_process";
import { MediaConfigSchema } from "../config/schema.js";

export interface ImageDimensions {
  width: number;
  height: number;
}

export interface OptimizedImage {
  buf: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
}

export type CompressorName = "magick" | "ffmpeg";

export interface OptimizeImageOptions {
  maxWidth?: number;
  jpegQuality?: number;
  compressors?: CompressorName[];
}

const DEFAULT_MEDIA = MediaConfigSchema.parse({});
const SMALL_NON_PNG_MAX_BYTES = 150_000;
const COMPRESS_TIMEOUT_MS = 10_000;

function readPngDimensions(buf: Buffer): ImageDimensions | null {
  if (
    buf.length < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a ||
    buf.subarray(12, 16).toString("ascii") !== "IHDR"
  ) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function readGifDimensions(buf: Buffer): ImageDimensions | null {
  if (buf.length < 10 || buf.subarray(0, 4).toString("ascii") !== "GIF8") {
    return null;
  }
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function readJpegDimensions(buf: Buffer): ImageDimensions | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }
  let pos = 2;
  while (pos + 1 < buf.length) {
    while (pos < buf.length && buf[pos] === 0xff) {
      pos++;
    }
    if (pos >= buf.length) return null;
    const marker = buf[pos]!;
    pos++;
    // Standalone markers without length field
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      continue;
    }
    // Start of Scan: image header is over
    if (marker === 0xda) {
      return null;
    }
    if (pos + 2 > buf.length) return null;
    const segLen = buf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buf.length) return null;
    if ((marker === 0xc0 || marker === 0xc1 || marker === 0xc2) && segLen >= 7) {
      const height = buf.readUInt16BE(pos + 3);
      const width = buf.readUInt16BE(pos + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    pos += segLen;
  }
  return null;
}

function readWebpDimensions(buf: Buffer): ImageDimensions | null {
  if (
    buf.length < 24 ||
    buf.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buf.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return null;
  }
  const chunkType = buf.subarray(12, 16).toString("ascii");
  const dataOffset = 20;
  if (chunkType === "VP8 " && buf.length >= dataOffset + 10) {
    if (buf[dataOffset + 3] !== 0x9d || buf[dataOffset + 4] !== 0x01 || buf[dataOffset + 5] !== 0x2a) {
      return null;
    }
    const width = buf.readUInt16LE(dataOffset + 6) & 0x3fff;
    const height = buf.readUInt16LE(dataOffset + 8) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === "VP8L" && buf.length >= dataOffset + 5 && buf[dataOffset] === 0x2f) {
    const bits = buf.readUInt32LE(dataOffset + 1);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === "VP8X" && buf.length >= dataOffset + 10) {
    const width = 1 + buf.readUIntLE(dataOffset + 4, 3);
    const height = 1 + buf.readUIntLE(dataOffset + 7, 3);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

export function readImageDimensions(buf: Buffer, mimeType: string): ImageDimensions | null {
  try {
    const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? "";
    if (normalized === "image/png") return readPngDimensions(buf);
    if (normalized === "image/jpeg") return readJpegDimensions(buf);
    if (normalized === "image/gif") return readGifDimensions(buf);
    if (normalized === "image/webp") return readWebpDimensions(buf);
    return null;
  } catch {
    return null;
  }
}

function mapQualityToFfmpegQ(jpegQuality: number): number {
  const clamped = Math.max(20, Math.min(95, jpegQuality));
  const ratio = (95 - clamped) / (95 - 20);
  return Math.max(2, Math.min(31, Math.round(2 + ratio * 16)));
}

function runPipeCompressor(bin: string, args: string[], input: Buffer): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, args, { stdio: ["pipe", "pipe", "ignore"] });
    } catch {
      finish(null);
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // Process already exited
      }
      finish(null);
    }, COMPRESS_TIMEOUT_MS);

    const chunks: Buffer[] = [];
    child.stdout?.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
    });
    child.on("error", () => finish(null));
    child.stdin?.on("error", () => {
      // Ignore EPIPE when child exits before consuming all stdin
    });
    child.on("close", (code) => {
      if (code === 0 && chunks.length > 0) {
        const out = Buffer.concat(chunks);
        finish(out.length > 0 ? out : null);
      } else {
        finish(null);
      }
    });

    child.stdin?.end(input);
  });
}

export async function optimizeImage(
  buf: Buffer,
  mimeType: string,
  opts: OptimizeImageOptions = {},
): Promise<OptimizedImage> {
  const maxWidth = opts.maxWidth ?? DEFAULT_MEDIA.maxWidth;
  const jpegQuality = opts.jpegQuality ?? DEFAULT_MEDIA.jpegQuality;
  const compressors = opts.compressors ?? ["magick", "ffmpeg"];
  const normalized = mimeType.toLowerCase().split(";")[0]?.trim() ?? mimeType;
  const origDims = readImageDimensions(buf, normalized);

  // Preserve animated GIFs and skip already-small non-PNG images
  if (
    normalized === "image/gif" ||
    (normalized !== "image/png" &&
      origDims !== null &&
      origDims.width <= maxWidth &&
      buf.length <= SMALL_NON_PNG_MAX_BYTES)
  ) {
    return {
      buf,
      mimeType: normalized,
      width: origDims?.width ?? null,
      height: origDims?.height ?? null,
    };
  }

  for (const bin of compressors) {
    const args =
      bin === "magick"
        ? [
            "-",
            "-auto-orient",
            "-resize",
            `${maxWidth}x${maxWidth}>`,
            "-strip",
            "-quality",
            String(jpegQuality),
            "jpeg:-",
          ]
        : [
            "-v",
            "error",
            "-i",
            "pipe:0",
            "-vf",
            `scale='min(${maxWidth},iw)':-2`,
            "-frames:v",
            "1",
            "-q:v",
            String(mapQualityToFfmpegQ(jpegQuality)),
            "-f",
            "image2",
            "-c:v",
            "mjpeg",
            "pipe:1",
          ];
    const compressed = await runPipeCompressor(bin, args, buf);
    if (!compressed) continue;

    const resizedNeeded = origDims !== null && origDims.width > maxWidth;
    if (compressed.length < buf.length || resizedNeeded) {
      const outDims = readImageDimensions(compressed, "image/jpeg");
      return {
        buf: compressed,
        mimeType: "image/jpeg",
        width: outDims?.width ?? null,
        height: outDims?.height ?? null,
      };
    }
    // Compressor ran cleanly but output wasn't smaller; keep original
    break;
  }

  return {
    buf,
    mimeType: normalized,
    width: origDims?.width ?? null,
    height: origDims?.height ?? null,
  };
}
