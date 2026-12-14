function utf8SafeEnd(buf: Buffer, end: number): number {
  let pos = Math.min(end, buf.length);
  while (pos > 0 && (buf[pos]! & 0xc0) === 0x80) {
    pos--;
  }
  return pos;
}

function utf8SafeStart(buf: Buffer, start: number): number {
  let pos = Math.max(0, start);
  while (pos < buf.length && (buf[pos]! & 0xc0) === 0x80) {
    pos++;
  }
  return pos;
}

export function cutMiddleUtf8(text: string, maxBytes: number, note: string): string {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= maxBytes) {
    return text;
  }
  const half = Math.max(1, Math.floor(maxBytes / 2));
  const headEnd = utf8SafeEnd(buf, half);
  const tailStart = utf8SafeStart(buf, buf.length - half);
  const head = buf.subarray(0, headEnd).toString("utf8");
  const tail = buf.subarray(tailStart).toString("utf8");
  return `${head}\n${note}\n${tail}`;
}
