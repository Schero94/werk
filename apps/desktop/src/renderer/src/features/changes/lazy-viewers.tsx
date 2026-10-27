// Monaco is big, so the viewers built on it load on first use rather than with the app.
import { type ComponentProps, lazy, Suspense } from "react";
import type { CodeViewer as CodeViewerImpl } from "./code-viewer";
import type { DiffViewer as DiffViewerImpl } from "./diff-viewer";

const LazyDiff = lazy(() => import("./diff-viewer").then((m) => ({ default: m.DiffViewer })));
const LazyCode = lazy(() => import("./code-viewer").then((m) => ({ default: m.CodeViewer })));

/** Holds some space while Monaco loads, so the page doesn't jump much when the editor appears. */
const Loading = () => <div className="h-10 w-full" />;

export function DiffViewer(props: ComponentProps<typeof DiffViewerImpl>) {
  return (
    <Suspense fallback={<Loading />}>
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
