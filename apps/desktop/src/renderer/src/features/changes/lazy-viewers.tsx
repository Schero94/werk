// Monaco is big, so the viewers built on it load on first use rather than with the app.
import {type ComponentProps, lazy, Suspense} from 'react';

import type {CodeViewer as CodeViewerImpl} from './code-viewer';
import type {DiffViewer as DiffViewerImpl} from './diff-viewer';
import type {
  CompareEditor as CompareEditorImpl,
  FileEditor as FileEditorImpl,
} from './file-editor';

const LazyDiff = lazy(() =>
  import('./diff-viewer').then(m => ({default: m.DiffViewer})),
);

const LazyCode = lazy(() =>
  import('./code-viewer').then(m => ({default: m.CodeViewer})),
);

const LazyFileEditor = lazy(() =>
  import('./file-editor').then(m => ({default: m.FileEditor})),
);

const LazyCompareEditor = lazy(() =>
  import('./file-editor').then(m => ({default: m.CompareEditor})),
);

/** Holds some space while Monaco loads, so the page doesn't jump much when the editor appears. */
const Loading = ({height}: {height?: number}) => (
  <div className="w-full" style={{height: height ?? 40}} />
);

export function DiffViewer(props: ComponentProps<typeof DiffViewerImpl>) {
  return (
    <Suspense fallback={<Loading height={props.initialHeight} />}>
      <LazyDiff {...props} />
    </Suspense>
  );
}

export function CodeViewer(props: ComponentProps<typeof CodeViewerImpl>) {
  return (
    <Suspense fallback={<Loading />}>
      <LazyCode {...props} />
    </Suspense>
  );
}

export function FileEditor(props: ComponentProps<typeof FileEditorImpl>) {
  return (
    <Suspense fallback={<Loading />}>
      <LazyFileEditor {...props} />
    </Suspense>
  );
}

export function CompareEditor(props: ComponentProps<typeof CompareEditorImpl>) {
  return (
    <Suspense fallback={<Loading />}>
      <LazyCompareEditor {...props} />
    </Suspense>
  );
}
