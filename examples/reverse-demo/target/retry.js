// Retry helpers: decide whether to retry, then run a function with retries.
export function shouldRetry(error, attempt, maxAttempts) {
  return attempt < maxAttempts && error.retryable !== false;
}

export function withRetries(fn, { maxAttempts = 3 } = {}) {
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      return fn();
    } catch (error) {
      if (!shouldRetry(error, attempt, maxAttempts)) throw error;
    }
  }
}