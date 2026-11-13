import type {N8nLoopApi} from '@n8n-loop/protocol/host-api/ipc';

declare global {
  interface Window {
    n8nLoop: N8nLoopApi;
  }
}
