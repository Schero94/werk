import type {ComponentProps} from 'react';

import {TranscriptView} from '@/features/transcript';

import {type TranscriptStore, useLiveTranscript} from './transcript-store';

type Props = Omit<
  ComponentProps<typeof TranscriptView>,
  'items' | 'running'
> & {
  store: TranscriptStore;
};

/** The transcript view, fed straight from the live store so it alone re-renders as a reply streams in. */
export function LiveTranscriptView({store, ...props}: Props) {
  const {items, running} = useLiveTranscript(store);

  return <TranscriptView {...props} items={items} running={running} />;
}
