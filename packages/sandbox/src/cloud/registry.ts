import type {CloudProvider} from './provider.ts';

/**
 * A named factory for a cloud sandbox provider (e.g. `daytona`, `modal`, `e2b`, `managed`).
 * Registering a provider makes it available to `CloudProviderRegistry.create(kind, config)` without
 * coupling the host or UI to any single vendor.
 */
export interface CloudProviderDescriptor<TConfig = unknown> {
  /** Stable identifier, e.g. `'daytona'`. */
  readonly kind: string;
  /** Human-readable name for settings or diagnostics, e.g. `'Daytona'`. */
  readonly label: string;
  create(config: TConfig): CloudProvider;
}

/**
 * Maps provider kinds to their factories so adding a new sandbox provider is one registration.
 */
export class CloudProviderRegistry {
  private readonly providers = new Map<string, CloudProviderDescriptor>();

  register<TConfig>(descriptor: CloudProviderDescriptor<TConfig>): this {
    this.providers.set(
      descriptor.kind,
      descriptor as CloudProviderDescriptor<unknown>,
    );

    return this;
  }

  has(kind: string): boolean {
    return this.providers.has(kind);
  }

  get(kind: string): CloudProviderDescriptor | undefined {
    return this.providers.get(kind);
  }

  list(): readonly CloudProviderDescriptor[] {
    return [...this.providers.values()];
  }

  create(kind: string, config: unknown): CloudProvider {
    const desc = this.providers.get(kind);
    if (!desc)
      throw new Error(
        `Unknown cloud sandbox provider "${kind}". Registered providers: ${
          [...this.providers.keys()].join(', ') || 'none'
        }.`,
      );

    return desc.create(config);
  }
}
