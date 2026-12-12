// SPDX-License-Identifier: GPL-3.0-only

/**
 * Retries transient dynamic `import()` failures (e.g., Windows Portable SFX `%TEMP%` AV scan locks
 * or brief filesystem contention) before propagating an error to React ErrorBoundary.
 */
export async function retryLazyImport<T>(
  loader: () => Promise<T>,
  attempts = 4,
  baseDelayMs = 120
): Promise<T> {
  const maxAttempts = Math.max(1, Math.floor(attempts));
  let lastError: unknown;
  for (let i = 0; i < maxAttempts; i += 1) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (i + 1 < maxAttempts) {
        const waitMs = Math.max(0, Math.round(baseDelayMs * Math.pow(2, i)));
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }
  }
  throw lastError;
}
