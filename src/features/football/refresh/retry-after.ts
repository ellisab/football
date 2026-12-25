export function retrySeconds(error: unknown) {
  const ms =
    error && typeof error === "object" && "retryAfterMs" in error
      ? error.retryAfterMs
      : undefined;
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0
    ? Math.ceil(ms / 1000)
    : undefined;
}
export function errorHeaders(error: unknown) {
  const headers = new Headers({ "Cache-Control": "no-store, max-age=0" });
  const seconds = retrySeconds(error);
  if (seconds) headers.set("Retry-After", String(seconds));
  return headers;
}
export function retryDeadline(value: unknown, now = Date.now()) {
  const seconds =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof seconds === "number" &&
    Number.isSafeInteger(seconds) &&
    seconds > 0 &&
    Number.isSafeInteger(now + seconds * 1000)
    ? now + seconds * 1000
    : undefined;
}
