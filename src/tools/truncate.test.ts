import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cutMiddleUtf8 } from "./truncate.js";

describe("cutMiddleUtf8", () => {
  it("returns original text unchanged when byte length is within limit", () => {
    assert.equal(cutMiddleUtf8("hello world", 64, "note"), "hello world");
  });

  it("preserves head and tail with middle note without splitting multibyte UTF-8 characters", () => {
    const chunk = "é".repeat(80); // 2 bytes per char -> 160 bytes
    const input = `HEAD:${chunk}:TAIL`;
    const result = cutMiddleUtf8(input, 31, "truncated");
    assert.ok(result.startsWith("HEAD:"));
    assert.ok(result.endsWith(":TAIL"));
    assert.match(result, /truncated/);
    assert.equal(result.includes("\uFFFD"), false, "must not produce replacement character");
  });
});
