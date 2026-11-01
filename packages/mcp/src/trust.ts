import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

import {rokuraHome} from './config.ts';

/**
 * Which project config files the user has allowed to start servers, and in what state. A repository
 * can ship `.rokura/mcp.json`, so its servers only start once the user trusts the file as it is.
 */
export interface TrustStore {
  isTrusted(file: string, hash: string): boolean;
  trust(file: string, hash: string): void;
}

/** Trust kept in a JSON file under the Rokura home directory. */
export class FileTrustStore implements TrustStore {
  constructor(
    private readonly file = path.join(rokuraHome(), 'trusted-mcp.json'),
  ) {}

  isTrusted(file: string, hash: string): boolean {
    return this.read()[file] === hash;
  }

  trust(file: string, hash: string): void {
    const data = this.read();
    data[file] = hash;
    mkdirSync(path.dirname(this.file), {recursive: true});
    writeFileSync(this.file, `${JSON.stringify(data, null, 2)}\n`, {
      mode: 0o600,
    });
  }

  private read(): Record<string, string> {
    if (!existsSync(this.file)) return {};

    try {
      return JSON.parse(readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }
}

/** Values for `${NAME}` in server configs. Hosts that can't store secrets safely only read the environment. */
export interface SecretStore {
  /** Names of saved secrets. */
  names(): string[];
  get(name: string): string | undefined;
  /** Saves a secret, or deletes it when `value` is null. Absent when the host can't store secrets. */
  set?(name: string, value: string | null): void;
}

export const noSecrets: SecretStore = {names: () => [], get: () => undefined};
