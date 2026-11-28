import type {Handlers} from '@n8n-loop/host';

import type {AccountManager, StoredAccountSession} from '../account';

type AccountHandlers = Pick<
  Handlers,
  | 'accountStatus'
  | 'accountSignIn'
  | 'accountSignOut'
  | 'accountSetServerUrl'
  | 'syncGhToken'
>;

export interface AccountHandlerHooks {
  beforeExportLocal: () => Promise<void>;
  rollbackLocal: () => Promise<void>;
  onSignedIn: (session: StoredAccountSession) => Promise<void>;
  onSignedOut: () => Promise<void>;
}

export function accountHandlers(
  account: AccountManager,
  hooks: AccountHandlerHooks,
): AccountHandlers {
  return {
    accountStatus() {
      return account.status();
    },

    accountSetServerUrl(serverUrl) {
      return account.setServerUrl(serverUrl);
    },

    accountSignIn(serverUrl) {
      return account.signIn(serverUrl, {
        beforeExportLocal: hooks.beforeExportLocal,
        rollbackLocal: hooks.rollbackLocal,
        onSignedIn: hooks.onSignedIn,
      });
    },

    accountSignOut() {
      return account.signOut({
        onSignedOut: hooks.onSignedOut,
      });
    },

    syncGhToken() {
      return account.syncGhToken(true);
    },
  };
}
