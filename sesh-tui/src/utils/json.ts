import { type } from "arktype";

export const jsonValue = type("string | number | boolean | null | object.json");
export const jsonRecord = type({
  "[string]": "string | number | boolean | null | object.json",
}).narrow((value) => !Array.isArray(value));

export type JsonValue = typeof jsonValue.infer;
export type JsonRecord = typeof jsonRecord.infer;

export function decodeJson(content: string): JsonValue | undefined {
  try {
    const value = jsonValue(JSON.parse(content));
    return value instanceof type.errors ? undefined : value;
  } catch {
    return undefined;
  }
}
