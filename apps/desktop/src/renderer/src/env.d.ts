import type {RokuraApi} from '@rokura/protocol/host-api/ipc';

declare global {
  interface Window {
    rokura: RokuraApi;
  }
}
