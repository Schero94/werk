/** The message from a failed `window.n8nLoop` call, without Electron's "Error invoking remote method" wrapper. */
export function ipcErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);

  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
