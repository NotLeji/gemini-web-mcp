import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import express from "express";
import {
  createMediaRouter,
  materializeMediaBlocks,
  MediaStore,
  optimizeImage,
  readImageDimensions,
} from "./media-store.js";

function makePngHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

function makeGifHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(10);
  buf.write("GIF89a", 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

function makeJpegHeader(width: number, height: number): Buffer {
  // SOI + APP0 (empty 2-byte len) + SOF0 segment + EOI
  const buf = Buffer.alloc(2 + 4 + 11 + 2);
  let pos = 0;
  buf[pos++] = 0xff;
  buf[pos++] = 0xd8;
  buf[pos++] = 0xff;
  buf[pos++] = 0xe0;
  buf.writeUInt16BE(2, pos);
  pos += 2;
  buf[pos++] = 0xff;
  buf[pos++] = 0xc0;
  buf.writeUInt16BE(9, pos);
  pos += 2;
  buf[pos++] = 8;
  buf.writeUInt16BE(height, pos);
  pos += 2;
  buf.writeUInt16BE(width, pos);
  pos += 2;
  buf[pos++] = 3;
  buf[pos++] = 0xff;
  buf[pos++] = 0xd9;
  return buf;
}

function makeWebpVp8xHeader(width: number, height: number): Buffer {
  const buf = Buffer.alloc(30);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(22, 4);
  buf.write("WEBP", 8, "ascii");
  buf.write("VP8X", 12, "ascii");
  buf.writeUInt32LE(10, 16);
  buf.writeUIntLE(width - 1, 24, 3);
  buf.writeUIntLE(height - 1, 27, 3);
  return buf;
}

describe("media-store", () => {
  it("parses PNG, JPEG, GIF, and WebP dimensions and rejects truncated buffers", () => {
    assert.deepEqual(readImageDimensions(makePngHeader(1920, 1080), "image/png"), { width: 1920, height: 1080 });
    assert.deepEqual(readImageDimensions(makeJpegHeader(1280, 720), "image/jpeg"), { width: 1280, height: 720 });
    assert.deepEqual(readImageDimensions(makeGifHeader(320, 240), "image/gif"), { width: 320, height: 240 });
    assert.deepEqual(readImageDimensions(makeWebpVp8xHeader(800, 600), "image/webp"), { width: 800, height: 600 });
    assert.equal(readImageDimensions(Buffer.from([0x89, 0x50, 0x4e]), "image/png"), null);
    assert.equal(readImageDimensions(Buffer.from([0xff, 0xd8, 0xff]), "image/jpeg"), null);
    assert.equal(readImageDimensions(Buffer.alloc(0), "image/webp"), null);
  });

  it("downscales large PNG via host compressor and falls back gracefully without compressors", async () => {
    const gen = spawnSync("magick", ["-size", "1600x900", "plasma:", "png:-"], { maxBuffer: 20 * 1024 * 1024 });
    assert.equal(gen.status, 0, "expected host magick to generate test PNG");
    const pngBuf = gen.stdout;

    const optimized = await optimizeImage(pngBuf, "image/png", { maxWidth: 1024, jpegQuality: 70 });
    assert.equal(optimized.mimeType, "image/jpeg");
    assert.ok(optimized.buf.length < pngBuf.length, "compressed JPEG must be smaller than plasma PNG");
    assert.ok(optimized.width !== null && optimized.width <= 1024, `expected width <= 1024, got ${optimized.width}`);

    const fallback = await optimizeImage(pngBuf, "image/png", { maxWidth: 1024, compressors: [] });
    assert.equal(fallback.mimeType, "image/png");
    assert.equal(fallback.buf.length, pngBuf.length);
    assert.equal(fallback.width, 1600);
  });

  it("enforces token validation, extension matching, TTL expiry, and FIFO eviction", () => {
    const store = new MediaStore({ ttlMs: 1000, maxItems: 2, maxTotalBytes: 100 });
    const first = store.put(Buffer.alloc(40, 1), "image/jpeg", 100);
    const second = store.put(Buffer.alloc(40, 2), "image/png", 200);

    assert.ok(store.get(`${first.token}.jpg`, 500));
    assert.equal(store.get(`${first.token}.png`, 500), null, "mismatched extension must be rejected");
    assert.equal(store.get("../etc/passwd", 500), null, "path traversal must be rejected");
    assert.equal(store.get("bad/token", 500), null);

    // Adding third item evicts oldest (first) due to maxItems=2
    const third = store.put(Buffer.alloc(40, 3), "image/webp", 300);
    assert.equal(store.get(`${first.token}.jpg`, 500), null);
    assert.ok(store.get(`${second.token}.png`, 500));
    assert.ok(store.get(`${third.token}.webp`, 500));

    // Expired entries are deleted on lookup
    assert.equal(store.get(`${second.token}.png`, 1200), null);
    assert.ok(store.get(`${third.token}.webp`, 1200));

    // Byte cap evicts older entry when totalBytes exceeds maxTotalBytes
    const big = store.put(Buffer.alloc(80, 4), "image/jpeg", 1250);
    assert.equal(store.get(`${third.token}.webp`, 1250), null);
    assert.ok(store.get(`${big.token}.jpg`, 1250));
  });

  it("serves stored media with security headers and returns 404 when missing or expired", async () => {
    const store = new MediaStore({ ttlMs: 60_000, maxItems: 8, maxTotalBytes: 1_048_576 });
    const blocks = await materializeMediaBlocks(
      [{ type: "image", data: makePngHeader(640, 480).toString("base64"), mimeType: "image/png" }],
      store,
      "http://127.0.0.1:7676",
      { deliveryMode: "url", maxWidth: 1280, jpegQuality: 72, ttlMs: 60_000, maxItems: 8, maxTotalBytes: 1_048_576 },
      "shot.png",
    );
    assert.equal(blocks[0]?.type, "text");
    const text = (blocks[0] as { type: "text"; text: string }).text;
    assert.match(text, /\[Image: shot\.png \|/);
    assert.match(text, /!\[shot\.png\]\(http:\/\/127\.0\.0\.1:7676\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+\)/);
    assert.match(text, /text-only/i);
    assert.match(text, /curl -fsSL "http:\/\/127\.0\.0\.1:7676\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+" -o \/tmp\/gwmcp-[A-Za-z0-9_-]{8}\.[a-z0-9]+/);
    assert.match(text, /view_file/);

    const fileName = text.match(/\/media\/([A-Za-z0-9_-]+\.[a-z0-9]+)/)?.[1];
    assert.ok(fileName, `expected /media/ file in:\n${text}`);

    const app = express();
    app.use("/media", createMediaRouter(store));
    const server = await new Promise<import("node:http").Server>((res) => {
      const s = app.listen(0, "127.0.0.1", () => res(s));
    });
    const port = (server.address() as import("node:net").AddressInfo).port;
    try {
      const okRes = await fetch(`http://127.0.0.1:${port}/media/${fileName}`);
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(okRes.headers.get("cache-control"), "private, no-store, max-age=0");
      assert.equal(okRes.headers.get("content-disposition"), "inline");
      assert.ok((await okRes.arrayBuffer()).byteLength > 0);

      const missRes = await fetch(`http://127.0.0.1:${port}/media/nonexistenttoken123456.jpg`);
      assert.equal(missRes.status, 404);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it("supports inline and both delivery modes for image blocks", async () => {
    const store = new MediaStore({ ttlMs: 60_000, maxItems: 8, maxTotalBytes: 1_048_576 });
    const imgBlock = { type: "image" as const, data: makePngHeader(640, 480).toString("base64"), mimeType: "image/png" };

    const inlineBlocks = await materializeMediaBlocks(
      [imgBlock],
      store,
      "http://127.0.0.1:7676",
      { deliveryMode: "inline", maxWidth: 1280, jpegQuality: 72, ttlMs: 60_000, maxItems: 8, maxTotalBytes: 1_048_576 },
      "inline.png",
    );
    assert.equal(inlineBlocks.length, 2);
    assert.equal(inlineBlocks[0]?.type, "text");
    assert.equal(inlineBlocks[1]?.type, "image");
    const inlineText = (inlineBlocks[0] as { type: "text"; text: string }).text;
    assert.match(inlineText, /\[Image: inline\.png \|/);
    assert.equal(inlineText.includes("URL:"), false);
    assert.equal(inlineText.includes("expires in"), false);
    const inlineImg = inlineBlocks[1] as { type: "image"; data: string; mimeType: string };
    assert.ok(inlineImg.data.length > 0);
    assert.ok(inlineImg.mimeType.startsWith("image/"));
    assert.equal(store.size(), 0, "inline mode must not populate MediaStore");

    const bothBlocks = await materializeMediaBlocks(
      [imgBlock],
      store,
      "http://127.0.0.1:7676",
      { deliveryMode: "both", maxWidth: 1280, jpegQuality: 72, ttlMs: 60_000, maxItems: 8, maxTotalBytes: 1_048_576 },
      "both.png",
    );
    assert.equal(bothBlocks.length, 2);
    assert.equal(bothBlocks[0]?.type, "text");
    assert.equal(bothBlocks[1]?.type, "image");
    const bothText = (bothBlocks[0] as { type: "text"; text: string }).text;
    assert.match(bothText, /URL: http:\/\/127\.0\.0\.1:7676\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+/);
    assert.match(bothText, /!\[both\.png\]\(http:\/\/127\.0\.0\.1:7676\/media\/[A-Za-z0-9_-]+\.[a-z0-9]+\)/);
    assert.equal(/text-only/i.test(bothText), false, "both mode should not include text-only warning");
    assert.equal(store.size(), 1, "both mode must store media for ephemeral URL");
  });
});
