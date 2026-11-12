/** Values for `${NAME}` in server configs. Hosts that can't store secrets safely only read the environment. */
export interface SecretStore {
  /** Names of saved secrets. */
  names(): string[];
  get(name: string): string | undefined;
  /** Saves a secret, or deletes it when `value` is null. Absent when the host can't store secrets. */
  set?(name: string, value: string | null): void;
}

export const noSecrets: SecretStore = {names: () => [], get: () => undefined};
