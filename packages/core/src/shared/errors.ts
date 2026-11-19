/** What went wrong, as text: an error's message, a thrown string as it is, anything else as JSON. */
export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;

  return JSON.stringify(err) ?? String(err);
}
