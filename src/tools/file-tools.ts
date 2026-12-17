import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { applyHashlineEdits, formatHashLines, type HashlineEdit } from "./hashline.js";

export type ToolResultBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource"; resource: { uri: string; mimeType: string; blob: string } };

const MAX_LINES = 800;
const MAX_BYTES = 46_080;
const fileLocks = new Map<string, Promise<unknown>>();

function detectEol(raw: string): "\r\n" | "\n" {
  const crlfMatches = raw.match(/\r\n/g)?.length ?? 0;
  const lfOnlyMatches = raw.replace(/\r\n/g, "").match(/\n/g)?.length ?? 0;
  return crlfMatches > 0 && crlfMatches >= lfOnlyMatches ? "\r\n" : "\n";
}

function splitFileLines(raw: string): { lines: string[]; hasTrailingNewline: boolean; eol: "\r\n" | "\n" } {
  const eol = detectEol(raw);
  const normalized = raw.replace(/\r\n/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  if (normalized.length === 0) {
    return { lines: [], hasTrailingNewline: false, eol };
  }
  const body = hasTrailingNewline ? normalized.slice(0, -1) : normalized;
  return { lines: body.split("\n"), hasTrailingNewline, eol };
}

function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const prev = fileLocks.get(filePath) ?? Promise.resolve();
  const next = prev.then(fn);
  const tail = next.then(
    () => undefined,
    () => undefined,
  );
  fileLocks.set(filePath, tail);
  void tail.then(() => {
    if (fileLocks.get(filePath) === tail) {
      fileLocks.delete(filePath);
    }
  });
  return next;
}

function sniffBinaryMime(buf: Buffer): { kind: "image" | "resource"; mimeType: string } | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return { kind: "image", mimeType: "image/png" };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: "image", mimeType: "image/jpeg" };
  }
  if (buf.length >= 4 && buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return { kind: "image", mimeType: "image/gif" };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { kind: "image", mimeType: "image/webp" };
  }
  if (buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { kind: "resource", mimeType: "application/pdf" };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WAVE") {
    return { kind: "resource", mimeType: "audio/wav" };
  }
  if (buf.length >= 8 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    return { kind: "resource", mimeType: "video/mp4" };
  }
  if (
    (buf.length >= 3 && buf.subarray(0, 3).toString("ascii") === "ID3") ||
    (buf.length >= 2 && buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2))
  ) {
    return { kind: "resource", mimeType: "audio/mpeg" };
  }
  return null;
}

function sliceUtf8Safe(buf: Buffer, start: number, maxLen: number): { text: string; nextOffset: number | null } {
  const clampedStart = Math.max(0, Math.min(start, buf.length));
  let end = Math.min(buf.length, clampedStart + maxLen);
  if (end < buf.length) {
    // Walk back while landing on a UTF-8 continuation byte (10xxxxxx)
    while (end > clampedStart && (buf[end]! & 0xc0) === 0x80) {
      end--;
    }
    if (end === clampedStart) {
      end = Math.min(buf.length, clampedStart + maxLen);
    }
  }
  const text = buf.subarray(clampedStart, end).toString("utf8");
  return { text, nextOffset: end < buf.length ? end : null };
}

export async function readFileTool(args: {
  Path: string;
  StartLine?: number;
  EndLine?: number;
  ByteOffset?: number;
}): Promise<ToolResultBlock[]> {
  const filePath = resolve(args.Path);
  const buf = readFileSync(filePath);
  const media = sniffBinaryMime(buf);
  if (media) {
    const base64 = buf.toString("base64");
    if (media.kind === "image") {
      return [{ type: "image", data: base64, mimeType: media.mimeType }];
    }
    return [{ type: "resource", resource: { uri: pathToFileURL(filePath).href, mimeType: media.mimeType, blob: base64 } }];
  }

  const rawText = buf.toString("utf8");
  const { lines: allLines } = splitFileLines(rawText);
  const totalLines = allLines.length;
  if (totalLines === 0) {
    return [{ type: "text", text: "Showing lines 0-0 of 0" }];
  }
  const startLine = Math.max(1, args.StartLine ?? 1);
  const requestedEnd = args.EndLine ?? startLine + MAX_LINES - 1;
  const endLine = Math.min(totalLines, Math.min(requestedEnd, startLine + MAX_LINES - 1));

  const numbered = formatHashLines(allLines.slice(startLine - 1, endLine), startLine);
  const numberedBuf = Buffer.from(numbered, "utf8");
  const { text, nextOffset } = sliceUtf8Safe(numberedBuf, args.ByteOffset ?? 0, MAX_BYTES);

  const header = `Showing lines ${startLine}-${endLine} of ${totalLines}`;
  const footer = nextOffset !== null ? `\n[Truncated at ${MAX_BYTES} bytes. Continue with ByteOffset: ${nextOffset}]` : "";
  return [{ type: "text", text: `${header}\n${text}${footer}` }];
}

export async function writeFileTool(args: {
  Path: string;
  Content: string;
  Overwrite?: boolean;
  Append?: boolean;
}): Promise<ToolResultBlock[]> {
  if (args.Overwrite && args.Append) {
    throw new Error("Cannot combine Overwrite=true with Append=true");
  }
  const filePath = resolve(args.Path);
  return withFileLock(filePath, async () => {
    mkdirSync(dirname(filePath), { recursive: true });
    const exists = existsSync(filePath);
    if (exists && !args.Overwrite && !args.Append) {
      throw new Error(`File already exists: ${filePath}. Pass Overwrite: true or Append: true.`);
    }
    const existingMode = exists ? statSync(filePath).mode & 0o777 : undefined;
    if (args.Append && exists) {
      const current = readFileSync(filePath, "utf8");
      const sep = current.length > 0 && !current.endsWith("\n") && !args.Content.startsWith("\n") ? "\n" : "";
      writeFileSync(filePath, `${current}${sep}${args.Content}`, "utf8");
    } else {
      writeFileSync(filePath, args.Content, "utf8");
    }
    if (existingMode !== undefined) {
      chmodSync(filePath, existingMode);
    }
    return [{ type: "text", text: `${args.Append ? "Appended" : "Wrote"} ${Buffer.byteLength(args.Content, "utf8")} bytes to ${filePath}` }];
  });
}

export interface EditFileArgs {
  Path: string;
  Edits?: HashlineEdit[];
  Target?: string;
  Replacement?: string;
}

export interface EditFileOptions {
  allowLegacyFallback?: boolean;
}

function applyLegacyReplace(
  filePath: string,
  raw: string,
  target: string,
  replacement: string,
): { finalContent: string; summary: string } {
  if (!target) {
    throw new Error("Target must be a non-empty string");
  }
  const eol = detectEol(raw);
  const normalizedRaw = raw.replace(/\r\n/g, "\n");
  const normalizedTarget = target.replace(/\r\n/g, "\n");
  const normalizedReplacement = replacement.replace(/\r\n/g, "\n");

  const parts = normalizedRaw.split(normalizedTarget);
  const occurrences = parts.length - 1;
  if (occurrences === 0) {
    throw new Error(`Target text not found in ${filePath}`);
  }

  const updatedLf = parts.join(normalizedReplacement);
  const finalContent = eol === "\r\n" ? updatedLf.replace(/\n/g, "\r\n") : updatedLf;
  const removedLines = normalizedTarget.split("\n").length * occurrences;
  const addedLines = normalizedReplacement.split("\n").length * occurrences;
  return {
    finalContent,
    summary: `Edited ${filePath} (${occurrences} replacement${occurrences === 1 ? "" : "s"}, +${addedLines}/-${removedLines})`,
  };
}

export async function editFileTool(args: EditFileArgs, options?: EditFileOptions): Promise<ToolResultBlock[]> {
  const hasEdits = args.Edits !== undefined;
  const hasLegacy = args.Target !== undefined || args.Replacement !== undefined;

  if (!hasEdits && !hasLegacy) {
    throw new Error("edit_file requires a non-empty Edits array of hashline operations.");
  }
  if (!hasEdits && hasLegacy && !options?.allowLegacyFallback) {
    throw new Error(
      'Legacy Target/Replacement edit fallback is disabled. Use hashline Edits with LINE#HASH anchors from read_file, or enable "Allow legacy Target/Replacement fallback" in Patch Desk Settings (increases token usage).',
    );
  }

  const filePath = resolve(args.Path);
  return withFileLock(filePath, async () => {
    const raw = readFileSync(filePath, "utf8");
    const existingMode = statSync(filePath).mode & 0o777;

    if (!hasEdits) {
      const { finalContent, summary } = applyLegacyReplace(filePath, raw, args.Target ?? "", args.Replacement ?? "");
      writeFileSync(filePath, finalContent, "utf8");
      chmodSync(filePath, existingMode);
      return [{ type: "text", text: summary }];
    }

    const { lines, hasTrailingNewline, eol } = splitFileLines(raw);
    const result = applyHashlineEdits(lines, args.Edits ?? []);
    const finalContent =
      result.lines.length === 0
        ? ""
        : `${result.lines.join(eol)}${hasTrailingNewline ? eol : ""}`;

    writeFileSync(filePath, finalContent, "utf8");
    chmodSync(filePath, existingMode);

    const summary = `Edited ${filePath} (${result.appliedCount} edit${result.appliedCount === 1 ? "" : "s"}, +${result.addedLines}/-${result.removedLines})`;
    const text = result.contextPreview ? `${summary}\n${result.contextPreview}` : summary;
    return [{ type: "text", text }];
  });
}
