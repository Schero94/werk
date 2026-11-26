import type {McpSignInClient} from '@n8n-loop/protocol';
import {z} from 'zod';

import type {AuthStore, PresetClient} from './oauth.ts';

/** An OAuth client made for n8n colleagues: a Google Desktop client, or an internal Slack app. */
export interface ImportedClient {
  client_id: string;
  client_secret?: string;
}

const Client = z.looseObject({
  client_id: z.string().min(1).max(500),
  client_secret: z.string().min(1).max(500).optional(),
});

/**
 * The n8n sign-in file: `{"google": {client_id, client_secret}, "slack": {client_id, client_secret}}`, either part
 * optional. A client file downloaded from Google Cloud (`{"installed": {…}}`) works too, as the Google part.
 */
const SignInFile = z.looseObject({
  google: Client.optional(),
  slack: Client.optional(),
});

const GoogleFile = z.looseObject({installed: Client});

/** The clients in a sign-in file; throws a message for people when it isn't one. */
export function parseSignInFile(
  text: string,
): Partial<Record<McpSignInClient, ImportedClient>> {
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("That isn't the n8n sign-in file: it isn't JSON.");
  }

  const google = GoogleFile.safeParse(value);
  const parsed = SignInFile.safeParse(value);
  const data = parsed.success ? parsed.data : undefined;
  const clients: Partial<Record<McpSignInClient, ImportedClient>> =
    google.success
      ? {google: pick(google.data.installed)}
      : {
          ...(data?.google ? {google: pick(data.google)} : {}),
          ...(data?.slack ? {slack: pick(data.slack)} : {}),
        };

  if (Object.keys(clients).length === 0)
    throw new Error(
      "That isn't the n8n sign-in file: it has no Google or Slack client in it.",
    );

  return clients;
}

const pick = (c: z.infer<typeof Client>): ImportedClient => ({
  client_id: c.client_id,
  ...(c.client_secret ? {client_secret: c.client_secret} : {}),
});

const clientKey = (client: McpSignInClient) => `client:${client}`;

/** Where the tokens of every server signing in with `client` are kept: one sign-in covers them all. */
export const clientAuthKey = (client: McpSignInClient) => `signin:${client}`;

export function importedClient(
  store: AuthStore,
  client: McpSignInClient,
): ImportedClient | undefined {
  try {
    const raw = store.get(clientKey(client));

    return raw ? (JSON.parse(raw) as ImportedClient) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Saves the clients of a sign-in file, replacing earlier ones. A replaced client's sign-in is dropped: its tokens
 * belong to the old client and can't be refreshed with the new one.
 */
export function importSignInFile(
  store: AuthStore,
  text: string,
): McpSignInClient[] {
  const clients = parseSignInFile(text);

  for (const [name, client] of Object.entries(clients) as [
    McpSignInClient,
    ImportedClient,
  ][]) {
    const before = importedClient(store, name);
    store.set(clientKey(name), JSON.stringify(client));
    if (before && before.client_id !== client.client_id)
      store.set(clientAuthKey(name), null);
  }

  return Object.keys(clients) as McpSignInClient[];
}

export function importedClients(store: AuthStore): McpSignInClient[] {
  return (['google', 'slack'] as const).filter(c => importedClient(store, c));
}

/** Servers that sign in with a client from the n8n sign-in file, by host. */
const CLIENT_HOSTS: Record<string, McpSignInClient> = {
  'gmailmcp.googleapis.com': 'google',
  'drivemcp.googleapis.com': 'google',
  'calendarmcp.googleapis.com': 'google',
  'docsmcp.googleapis.com': 'google',
  'sheetsmcp.googleapis.com': 'google',
  'mcp.slack.com': 'slack',
};

/** The client from the n8n sign-in file a server signs in with, if it's one of n8n's. */
export function signInClientFor(url: string): McpSignInClient | undefined {
  try {
    return CLIENT_HOSTS[new URL(url).host];
  } catch {
    return undefined;
  }
}

/**
 * Every scope Gmail, Drive, Calendar, Docs and Sheets' servers list, so one Google sign-in covers them all and each server's
 * tools work as if signed in to it alone. Fine for an internal client; a public one would ask for less.
 */
const GOOGLE_SCOPES = [
  'https://mail.google.com/',
  ...[
    'compose',
    'drafts',
    'drafts.create',
    'drafts.readonly',
    'labels',
    'labels.create',
    'labels.readonly',
    'messages',
    'messages.delete',
    'messages.modify',
    'messages.readonly',
    'metadata',
    'modify',
    'readonly',
    'send',
    'send.self',
    'settings.basic',
    'settings.filters',
    'settings.filters.readonly',
  ].map(s => `https://www.googleapis.com/auth/gmail.${s}`),
  ...['drive', 'drive.readonly', 'drive.file'].map(
    s => `https://www.googleapis.com/auth/${s}`,
  ),
  ...[
    '',
    '.acls',
    '.calendarlist',
    '.calendarlist.readonly',
    '.calendars',
    '.calendars.readonly',
    '.events',
    '.events.freebusy',
    '.events.readonly',
    '.freebusy',
    '.readonly',
    '.settings.readonly',
  ].map(s => `https://www.googleapis.com/auth/calendar${s}`),
  ...[
    'documents',
    'documents.readonly',
    'spreadsheets',
    'spreadsheets.readonly',
  ].map(s => `https://www.googleapis.com/auth/${s}`),
];

/** How to sign in with an imported client, or undefined when it wasn't imported. */
export function presetClient(
  store: AuthStore,
  client: McpSignInClient,
): PresetClient | undefined {
  const imported = importedClient(store, client);
  if (!imported) return undefined;

  return client === 'google'
    ? {
        client: imported,
        scope: GOOGLE_SCOPES.join(' '),
        // Without offline access Google gives no refresh token, and the sign-in would end after an hour.
        authParams: {access_type: 'offline', prompt: 'consent'},
        // Google's tokens aren't tied to one API; asking for one would tie the shared sign-in to the first server.
        anyResource: true,
      }
    : {client: imported};
}
