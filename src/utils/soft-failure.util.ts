// Runs a best-effort action and keeps the failure visible without failing the test flow.
export async function warnOnFailure(context: string, action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action();
    return true;
  } catch (error) {
    console.warn(`${context}. Cause: ${formatError(error)}`);
    return false;
  }
}

// Returns null on an expected timeout branch, but warns for other unexpected failures.
export async function optionalOnTimeout<T>(context: string, action: () => Promise<T>): Promise<T | null> {
  try {
    return await action();
  } catch (error) {
    if (!isTimeoutError(error)) {
      console.warn(`${context}. Cause: ${formatError(error)}`);
    }
    return null;
  }
}

export function formatError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    return /timeout/i.test(error.name) || /timeout/i.test(error.message);
  }
  return /timeout/i.test(String(error));
}
