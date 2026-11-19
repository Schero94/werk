import {z} from 'zod';

/** A TCP port in LISTEN state on this machine, for a checkout's Ports tab. */
export interface ListeningPort {
  port: number;
  pid: number | null;
  /** The process's short name (e.g. "node"), from the OS. */
  processName: string | null;
  /** Its full command line, when the OS will give it. */
  command: string | null;
  /** True when its working directory sits inside one of the checkout's folders. */
  ownedByPlace: boolean;
  /** The address it's bound to (e.g. "127.0.0.1", "*" for all interfaces), from the same scan as `port`. */
  bindAddress: string | null;
  /** Only TCP listeners are scanned today. */
  protocol: 'TCP';
}

/** A listening port to send SIGTERM to; the host re-checks it's still listening and owned by the place first. */
export const StopPortInput = z.strictObject({
  pid: z.number().int().positive(),
  port: z.number().int().min(1).max(65535),
});
export type StopPortInput = z.infer<typeof StopPortInput>;
