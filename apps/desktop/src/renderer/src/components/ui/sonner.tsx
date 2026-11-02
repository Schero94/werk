import {Toaster as Sonner, type ToasterProps} from 'sonner';

/**
 * The app's toasts: Sonner's collapsed stack, bottom right. The newest sits in front and older ones peek behind it;
 * hovering fans them out. Show them with `notify()` from `@/lib/notify`, which folds repeats into a count.
 */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="bottom-right"
      visibleToasts={3}
      gap={8}
      duration={4000}
      offset={24}
      closeButton
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            'group/toast flex w-80 items-center gap-2.5 rounded-xl border border-hairline bg-surface py-3 pr-2.5 pl-3.5 type-small text-ink shadow-[0_12px_28px_-14px_rgb(0_0_0/0.22)]',
          content: 'min-w-0 flex-1',
          title: 'flex min-w-0 items-center gap-2',
          description: 'text-muted-ink',
          // Sonner renders it first; flex order puts it at the end.
          closeButton:
            'order-last flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-soft transition-[background-color,color] duration-(--duration-fast) hover:bg-surface-card hover:text-ink [&_svg]:size-3',
          actionButton:
            'rounded-sm px-1.5 py-0.5 type-caption font-medium text-ink hover:bg-surface-card',
        },
      }}
      {...props}
    />
  );
}
