import type {McpRequest, McpSignInClient, McpView} from '@n8n-werk/protocol';

/** The clients from the n8n sign-in file the host has, and how to import the file. */
export interface SignInFile {
  imported: McpSignInClient[];
  /** Sends the file's contents to the host; throws when it isn't a sign-in file. */
  import: (file: string) => Promise<void>;
}

/** The sign-in file as the view has it, importing through `send` so the view updates. */
export function signInFileOf(
  view: McpView,
  send: (req: McpRequest) => Promise<void>,
): SignInFile {
  return {
    imported: view.clients,
    import: file => send({type: 'mcp.importClients', file}),
  };
}

export type N8nOnlyClient = 'google' | 'slack' | 'github';

/** Built-in OAuth clients whose apps are not yet verified/published for external users. */
export function isN8nOnlyClient(
  client: McpSignInClient | undefined,
): client is N8nOnlyClient {
  return client === 'google' || client === 'slack' || client === 'github';
}

/** What signing in looks like for a server with a client from the file. */
export function signInNote(client: McpSignInClient, name: string): string {
  return client === 'google'
    ? `Once it's added, sign in with your n8n Google account. One sign-in covers Gmail, Drive, Calendar, Docs and Sheets.`
    : `Once it's added, sign in to ${name} with your n8n account.`;
}
