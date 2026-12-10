import {
  Component,
  createContext,
  type ErrorInfo,
  type ReactNode,
  useContext,
} from 'react';

import {noopTelemetry} from './client.ts';
import type {TelemetryClient} from './types.ts';

const TelemetryContext = createContext<TelemetryClient>(noopTelemetry);

export interface TelemetryProviderProps {
  client: TelemetryClient;
  children: ReactNode;
}

export function TelemetryProvider({
  client,
  children,
}: TelemetryProviderProps): ReactNode {
  return (
    <TelemetryContext.Provider value={client}>
      {children}
    </TelemetryContext.Provider>
  );
}

// oxlint-disable-next-line react/only-export-components
export function useTelemetry(): TelemetryClient {
  return useContext(TelemetryContext);
}

export interface TelemetryErrorBoundaryProps {
  client?: TelemetryClient;
  children: ReactNode;
  fallback?: ReactNode | ((error: Error, reset: () => void) => ReactNode);
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface TelemetryErrorBoundaryState {
  error: Error | null;
}

/**
 * Provider-agnostic React error boundary that forwards render errors to the
 * active TelemetryClient without coupling components to any specific SDK.
 */
export class TelemetryErrorBoundary extends Component<
  TelemetryErrorBoundaryProps,
  TelemetryErrorBoundaryState
> {
  static contextType = TelemetryContext;
  declare context: TelemetryClient;

  override state: TelemetryErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): TelemetryErrorBoundaryState {
    return {error};
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    const client = this.props.client ?? this.context ?? noopTelemetry;
    client.captureError(error, {
      error_source: 'react_boundary',
      handled: true,
    });

    this.props.onError?.(error, info);
  }

  private readonly reset = () => {
    this.setState({error: null});
  };

  override render(): ReactNode {
    const {error} = this.state;
    if (!error) return this.props.children;

    if (typeof this.props.fallback === 'function') {
      return this.props.fallback(error, this.reset);
    }

    return this.props.fallback ?? null;
  }
}
