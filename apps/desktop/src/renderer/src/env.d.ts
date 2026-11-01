import type {RokuraApi} from '@shared/ipc';

declare global {
  interface Window {
    rokura: RokuraApi;
  }
}
