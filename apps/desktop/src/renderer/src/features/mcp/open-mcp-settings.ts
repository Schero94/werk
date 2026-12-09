import {createContext} from 'react';

/** Opens Settings on the MCP servers tab; absent where the app can't, so a server's name shows as plain text. */
export const OpenMcpSettingsContext = createContext<(() => void) | undefined>(
  undefined,
);
