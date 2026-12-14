// Gemini sometimes sends null for an optional tool field or leaves out a required
// text field it means to be empty ("list everything"). Tidy those two cases so the
// lookup runs instead of failing; anything else is left for normal validation.
export interface ToolJsonSchema {
  type?: string | string[];
  properties?: Record<string, ToolJsonSchema | boolean>;
  required?: string[];
  items?: ToolJsonSchema | boolean | (ToolJsonSchema | boolean)[];
  enum?: unknown[];
  minLength?: number;
  minItems?: number;
  anyOf?: (ToolJsonSchema | boolean)[];
  default?: unknown;
}

const types = (s: ToolJsonSchema): string[] => [
  ...(Array.isArray(s.type) ? s.type : s.type ? [s.type] : []),
  ...(s.anyOf || []).flatMap((a) => (typeof a === "object" ? types(a) : [])),
];

/** The empty value a missing required field may safely take, or undefined when none is safe. */
function emptyValue(s: ToolJsonSchema): unknown {
  if (s.default !== undefined) return s.default;
  const t = types(s);
  if (t.includes("string") && !s.enum && !s.minLength) return "";
  if (t.includes("array") && !s.minItems) return [];
  return undefined;
}

/**
 * Returns a tidied copy of a tool input: nulls the schema does not allow are dropped
 * (or emptied when required), and — only when `fillMissing` — required text/list
 * fields that are absent become empty.
 */
export function repairToolInput(input: unknown, schema: ToolJsonSchema, fillMissing: boolean): unknown {
  if (Array.isArray(input)) {
    const item = schema.items && !Array.isArray(schema.items) && typeof schema.items === "object" ? schema.items : null;
    return item ? input.map((v) => repairToolInput(v, item, fillMissing)) : input;
  }
  if (!input || typeof input !== "object" || !schema.properties) return input;
  const required = new Set(schema.required || []);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const prop = schema.properties[key];
    if (!prop || typeof prop !== "object") { out[key] = value; continue; }
    if (value === null && !types(prop).includes("null")) {
      const empty = required.has(key) && fillMissing ? emptyValue(prop) : undefined;
      if (empty !== undefined) out[key] = empty;
      else if (required.has(key)) out[key] = value;
      continue;
    }
    out[key] = repairToolInput(value, prop, fillMissing);
  }
  if (fillMissing) {
    for (const key of required) {
      if (key in out) continue;
      const prop = schema.properties[key];
      const empty = prop && typeof prop === "object" ? emptyValue(prop) : undefined;
      if (empty !== undefined) out[key] = empty;
    }
  }
  return out;
}

/** Proposals a person reviews must come complete from the model; only lookups get blanks filled. */
export const mayFillMissing = (toolName: string) => !/^propose/i.test(toolName);
