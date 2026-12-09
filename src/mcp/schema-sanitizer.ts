const STRIPPED_KEYS = new Set([
  "$schema",
  "additionalProperties",
  "$defs",
  "definitions",
  "propertyNames",
  "$id",
  "const",
]);

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;

function clampInt32(value: number): number {
  if (!Number.isFinite(value)) return INT32_MAX;
  if (value > INT32_MAX) return INT32_MAX;
  if (value < INT32_MIN) return INT32_MIN;
  return Math.trunc(value);
}

export function sanitizeGeminiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item) => sanitizeGeminiSchema(item));
  }
  if (!schema || typeof schema !== "object") {
    return schema;
  }
  const input = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const isInteger = input.type === "integer";

  for (const [key, value] of Object.entries(input)) {
    if (STRIPPED_KEYS.has(key)) {
      continue;
    }
    if (isInteger && (key === "minimum" || key === "maximum") && typeof value === "number") {
      out[key] = clampInt32(value);
      continue;
    }
    out[key] = sanitizeGeminiSchema(value);
  }
  return out;
}
