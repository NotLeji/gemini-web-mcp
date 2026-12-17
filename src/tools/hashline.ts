const HASH_ALPHABET = "ZPMQVRWSNKTXJBYH";
const ANCHOR_RE = /^\s*([1-9]\d*)#([A-Za-z]{2})(?:\|.*)?\s*$/;
const HASHLINE_PREFIX_RE = /^\d+#[A-Z]{2}\|/;
const MAX_PREVIEW_LINES = 40;

export type HashlineOp = "replace" | "append" | "prepend";

export interface HashlineEdit {
  Op: HashlineOp;
  Pos?: string;
  End?: string;
  Lines?: string[];
}

export interface ParsedAnchor {
  line: number;
  hash: string;
}

export interface ApplyHashlineResult {
  lines: string[];
  addedLines: number;
  removedLines: number;
  appliedCount: number;
  contextPreview: string;
}

interface ResolvedEdit {
  op: HashlineOp;
  origIndex: number;
  anchorLine: number;
  startLine: number;
  endLine: number;
  insertLines: string[];
}

export function parseHashlineEdits(raw: unknown): HashlineEdit[] {
  if (!Array.isArray(raw)) {
    throw new Error("Edits must be an array of hashline edit objects.");
  }
  return raw.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new Error(`Edits[${idx}] must be an object.`);
    }
    const obj = item as Record<string, unknown>;
    const op = String(obj.Op ?? "") as HashlineOp;
    const pos = typeof obj.Pos === "string" && obj.Pos.trim().length > 0 ? obj.Pos : undefined;
    const end = typeof obj.End === "string" && obj.End.trim().length > 0 ? obj.End : undefined;
    let lines: string[] | undefined;
    if (obj.Lines !== undefined) {
      if (!Array.isArray(obj.Lines) || !obj.Lines.every((l) => typeof l === "string")) {
        throw new Error(`Edits[${idx}].Lines must be an array of strings.`);
      }
      lines = obj.Lines;
    }
    return { Op: op, Pos: pos, End: end, Lines: lines };
  });
}

export function computeLineHash(lineNum: number, line: string): string {
  const stripped = line.replace(/\r$/, "").replace(/\s+/g, "");
  const needsLineSeed = !/[\p{L}\p{N}]/u.test(stripped);

  let h = 0x811c9dc5;
  if (needsLineSeed) {
    h ^= lineNum & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (lineNum >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (lineNum >>> 16) & 0xff;
    h = Math.imul(h, 0x01000193);
  }
  for (let i = 0; i < stripped.length; i++) {
    h ^= stripped.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const byte = (h ^ (h >>> 8) ^ (h >>> 16)) & 0xff;
  return `${HASH_ALPHABET[(byte >>> 4) & 0xf]}${HASH_ALPHABET[byte & 0xf]}`;
}

export function formatHashLines(lines: readonly string[], startLine = 1): string {
  return lines
    .map((line, idx) => {
      const lineNum = startLine + idx;
      return `${lineNum}#${computeLineHash(lineNum, line)}|${line}`;
    })
    .join("\n");
}

export function parseAnchor(raw: string): ParsedAnchor {
  const match = raw.match(ANCHOR_RE);
  if (!match) {
    throw new Error(`Invalid anchor "${raw}". Expected LINE#HASH from read_file (e.g. "12#VR").`);
  }
  const line = Number.parseInt(match[1]!, 10);
  if (!Number.isSafeInteger(line) || line < 1) {
    throw new Error(`Invalid anchor "${raw}". Line number must be >= 1.`);
  }
  return { line, hash: match[2]!.toUpperCase() };
}

function normalizeInputLines(rawLines: readonly string[] | undefined): string[] {
  if (!rawLines || rawLines.length === 0) {
    return [];
  }
  const flattened: string[] = [];
  for (const entry of rawLines) {
    for (const part of entry.replace(/\r\n/g, "\n").split("\n")) {
      flattened.push(part);
    }
  }
  const nonEmpty = flattened.filter((l) => l.length > 0);
  if (nonEmpty.length > 0 && nonEmpty.every((l) => HASHLINE_PREFIX_RE.test(l))) {
    return flattened.map((l) => l.replace(HASHLINE_PREFIX_RE, ""));
  }
  return flattened;
}

function formatMismatchHints(sourceLines: readonly string[], mismatchLines: number[]): string {
  const mismatchSet = new Set(mismatchLines);
  const included = new Set<number>();
  for (const line of mismatchLines) {
    for (let n = Math.max(1, line - 2); n <= Math.min(sourceLines.length, line + 2); n++) {
      included.add(n);
    }
  }
  const sorted = [...included].sort((a, b) => a - b);
  const out: string[] = [];
  let prev = -1;
  for (const lineNum of sorted) {
    if (prev !== -1 && lineNum > prev + 1) {
      out.push("...");
    }
    const content = sourceLines[lineNum - 1] ?? "";
    const tag = `${lineNum}#${computeLineHash(lineNum, content)}|${content}`;
    out.push(mismatchSet.has(lineNum) ? `>>> ${tag}` : `    ${tag}`);
    prev = lineNum;
  }
  return out.join("\n");
}

function opRank(op: HashlineOp): number {
  if (op === "append") return 3;
  if (op === "replace") return 2;
  return 1;
}

function validateNoOverlaps(resolved: readonly ResolvedEdit[]): void {
  const replaces = resolved.filter((e) => e.op === "replace");
  for (let i = 0; i < replaces.length; i++) {
    for (let j = i + 1; j < replaces.length; j++) {
      const a = replaces[i]!;
      const b = replaces[j]!;
      if (a.startLine <= b.endLine && b.startLine <= a.endLine) {
        throw new Error(
          `Overlapping replace edits: lines ${a.startLine}-${a.endLine} and ${b.startLine}-${b.endLine}.`,
        );
      }
    }
  }
  for (const edit of resolved) {
    if (edit.op === "replace") continue;
    for (const r of replaces) {
      if (edit.anchorLine >= r.startLine && edit.anchorLine <= r.endLine) {
        throw new Error(
          `Overlapping ${edit.op} at line ${edit.anchorLine} conflicts with replace lines ${r.startLine}-${r.endLine}.`,
        );
      }
    }
  }
}

function buildPostEditPreview(
  finalLines: readonly string[],
  ranges: Array<{ start: number; end: number }>,
): string {
  if (finalLines.length === 0 || ranges.length === 0) {
    return "";
  }
  const windows = ranges
    .map((r) => ({
      start: Math.max(1, r.start - 1),
      end: Math.min(finalLines.length, Math.max(r.start, r.end) + 1),
    }))
    .sort((a, b) => a.start - b.start);

  const merged: Array<{ start: number; end: number }> = [];
  for (const w of windows) {
    const last = merged[merged.length - 1];
    if (last && w.start <= last.end + 1) {
      last.end = Math.max(last.end, w.end);
    } else {
      merged.push({ ...w });
    }
  }

  const chunks: string[] = [];
  let emitted = 0;
  for (const w of merged) {
    if (emitted >= MAX_PREVIEW_LINES) {
      chunks.push("...");
      break;
    }
    const allowedEnd = Math.min(w.end, w.start + (MAX_PREVIEW_LINES - emitted) - 1);
    chunks.push(formatHashLines(finalLines.slice(w.start - 1, allowedEnd), w.start));
    emitted += allowedEnd - w.start + 1;
    if (allowedEnd < w.end) {
      chunks.push("...");
      break;
    }
  }
  return chunks.join("\n...\n");
}

function resolveEdits(sourceLines: readonly string[], edits: readonly HashlineEdit[]): ResolvedEdit[] {
  const totalLines = sourceLines.length;
  const resolved: ResolvedEdit[] = [];
  const mismatchedLines: number[] = [];
  const mismatchDetails: string[] = [];

  const verifyAnchor = (raw: string): ParsedAnchor => {
    const parsed = parseAnchor(raw);
    if (parsed.line > totalLines) {
      throw new Error(`Anchor "${raw}" is out of range (file has ${totalLines} line${totalLines === 1 ? "" : "s"}).`);
    }
    const expected = computeLineHash(parsed.line, sourceLines[parsed.line - 1]!);
    if (parsed.hash !== expected) {
      mismatchedLines.push(parsed.line);
      mismatchDetails.push(`line ${parsed.line}: got #${parsed.hash}, expected #${expected}`);
    }
    return parsed;
  };

  for (let origIndex = 0; origIndex < edits.length; origIndex++) {
    const edit = edits[origIndex]!;
    const insertLines = normalizeInputLines(edit.Lines);

    if (edit.Op === "replace") {
      if (!edit.Pos) {
        throw new Error('replace edit requires "Pos" anchor.');
      }
      const start = verifyAnchor(edit.Pos);
      const end = edit.End ? verifyAnchor(edit.End) : start;
      if (end.line < start.line) {
        throw new Error(`End line (${end.line}) cannot be before Pos line (${start.line}).`);
      }
      resolved.push({
        op: "replace",
        origIndex,
        anchorLine: start.line,
        startLine: start.line,
        endLine: end.line,
        insertLines,
      });
    } else if (edit.Op === "append") {
      if (insertLines.length === 0) {
        throw new Error('append edit requires non-empty "Lines".');
      }
      const anchorLine = edit.Pos ? verifyAnchor(edit.Pos).line : totalLines + 1;
      resolved.push({
        op: "append",
        origIndex,
        anchorLine,
        startLine: anchorLine,
        endLine: anchorLine,
        insertLines,
      });
    } else if (edit.Op === "prepend") {
      if (insertLines.length === 0) {
        throw new Error('prepend edit requires non-empty "Lines".');
      }
      const anchorLine = edit.Pos ? verifyAnchor(edit.Pos).line : 0;
      resolved.push({
        op: "prepend",
        origIndex,
        anchorLine,
        startLine: anchorLine,
        endLine: anchorLine,
        insertLines,
      });
    } else {
      throw new Error(`Unsupported edit Op "${String(edit.Op)}". Expected replace, append, or prepend.`);
    }
  }

  if (mismatchedLines.length > 0) {
    const hints = formatMismatchHints(sourceLines, mismatchedLines);
    throw new Error(
      `Hash mismatch (${mismatchDetails.join("; ")}). File changed since last read. Updated anchors:\n${hints}`,
    );
  }

  validateNoOverlaps(resolved);
  return resolved;
}

export function applyHashlineEdits(
  sourceLines: readonly string[],
  edits: readonly HashlineEdit[],
): ApplyHashlineResult {
  if (edits.length === 0) {
    throw new Error("Edits must be a non-empty array.");
  }

  const totalLines = sourceLines.length;
  const resolved = resolveEdits(sourceLines, edits);

  // Top-down order for calculating final line windows
  const topDown = [...resolved].sort(
    (a, b) => a.anchorLine - b.anchorLine || opRank(a.op) - opRank(b.op) || a.origIndex - b.origIndex,
  );
  const finalRanges: Array<{ start: number; end: number }> = [];
  let delta = 0;
  for (const edit of topDown) {
    if (edit.op === "replace") {
      const removed = edit.endLine - edit.startLine + 1;
      const start = edit.startLine + delta;
      const end = edit.insertLines.length > 0 ? start + edit.insertLines.length - 1 : start;
      finalRanges.push({ start, end });
      delta += edit.insertLines.length - removed;
    } else if (edit.op === "append") {
      const insertAt = edit.anchorLine > totalLines ? totalLines + 1 + delta : edit.anchorLine + 1 + delta;
      finalRanges.push({ start: insertAt, end: insertAt + edit.insertLines.length - 1 });
      delta += edit.insertLines.length;
    } else {
      const insertAt = edit.anchorLine === 0 ? 1 + delta : edit.anchorLine + delta;
      finalRanges.push({ start: insertAt, end: insertAt + edit.insertLines.length - 1 });
      delta += edit.insertLines.length;
    }
  }

  // Bottom-up order for mutating lines without shifting earlier anchors
  const bottomUp = [...resolved].sort(
    (a, b) => b.anchorLine - a.anchorLine || opRank(b.op) - opRank(a.op) || b.origIndex - a.origIndex,
  );
  const out = [...sourceLines];
  let addedLines = 0;
  let removedLines = 0;

  for (const edit of bottomUp) {
    if (edit.op === "replace") {
      const count = edit.endLine - edit.startLine + 1;
      out.splice(edit.startLine - 1, count, ...edit.insertLines);
      removedLines += count;
      addedLines += edit.insertLines.length;
    } else if (edit.op === "append") {
      const idx = edit.anchorLine > totalLines ? out.length : edit.anchorLine;
      out.splice(idx, 0, ...edit.insertLines);
      addedLines += edit.insertLines.length;
    } else {
      const idx = edit.anchorLine === 0 ? 0 : edit.anchorLine - 1;
      out.splice(idx, 0, ...edit.insertLines);
      addedLines += edit.insertLines.length;
    }
  }

  return {
    lines: out,
    addedLines,
    removedLines,
    appliedCount: resolved.length,
    contextPreview: buildPostEditPreview(out, finalRanges),
  };
}
