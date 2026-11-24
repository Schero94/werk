import {join} from 'node:path';

import {FileThreadLog} from '../stores/workspace/thread-log';
import {WorkspaceFile} from '../stores/workspace/workspace-file';
import {FileDocuments, FileEntryLog} from './file-documents';
import type {Storage} from './storage';

export {FileDocuments, FileEntryLog} from './file-documents';

/** Everything as files in the data folder, where the app has always kept them. */
export function fileStorage(dataDir: string): Storage {
  return {
    workspace: new WorkspaceFile(dataDir),
    threadLog: new FileThreadLog(join(dataDir, 'threads')),
    documents: new FileDocuments(dataDir),
    logs: new FileEntryLog(dataDir),
    close: () => Promise.resolve(),
  };
}
