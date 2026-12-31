/** Keeps the answer of `load` for `ms`; callers arriving while it loads share the same one. */
export function cached<T>(
  ms: number,
  load: () => Promise<T>,
): () => Promise<T> {
  let value: Promise<T> | undefined;
  let expiresAt = 0;
  return () => {
    if (!value || Date.now() >= expiresAt) {
      value = load();
      expiresAt = Number.POSITIVE_INFINITY;
      void value.then(
        () => (expiresAt = Date.now() + ms),
        () => (expiresAt = 0),
      );
    }
    return value;
  };
}
