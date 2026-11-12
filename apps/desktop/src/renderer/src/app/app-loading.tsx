import {Logo} from '@/components/logo';

/** Shown until settings, workspace and session first arrive: the logo and a line, on a draggable window. */
export function AppLoading() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 select-none [-webkit-app-region:drag]">
      <Logo size={56} className="animate-pulse motion-reduce:animate-none" />
      <p className="type-small text-muted-ink">Connecting the nodes…</p>
    </div>
  );
}
