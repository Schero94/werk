// The conflicts page edits in Monaco, so it loads on first use rather than with the app.
import { type ComponentProps, lazy, Suspense } from "react";
import type { ConflictsPage as ConflictsPageImpl } from "./conflicts-page";

const LazyPage = lazy(() => import("./conflicts-page").then((m) => ({ default: m.ConflictsPage })));

export function ConflictsPage(props: ComponentProps<typeof ConflictsPageImpl>) {
  return (
    <Suspense fallback={null}>
      <LazyPage {...props} />
    </Suspense>
  );
}
