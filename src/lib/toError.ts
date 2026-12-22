/**
 * Turn any thrown value into an Error.
 *
 * react-error-boundary v6 types caught values as `unknown`, because JS can
 * throw anything (strings, plain objects). Normalize before reading
 * `.message` / `.name` / `.stack`.
 */
export function toError(value: unknown): Error {
  if (value instanceof Error) return value;
  if (typeof value === 'string') return new Error(value);
  try {
    return new Error(JSON.stringify(value));
  } catch {
    return new Error(String(value));
  }
}
