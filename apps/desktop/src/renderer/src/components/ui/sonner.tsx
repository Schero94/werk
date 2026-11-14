import {Toaster as Sonner, type ToasterProps} from 'sonner';

/**
 * The app's notices, top right, newest on top, each laid out in full. Every one is a `Notice` card; show them with
 * `notify()` or `showNotice()` from `@/lib/notify`. Hovering them holds their timers.
 */
export function Toaster(props: ToasterProps) {
  return (
    <Sonner
      position="top-right"
      expand
      visibleToasts={4}
      gap={8}
      duration={4000}
      offset={16}
      toastOptions={{unstyled: true, classNames: {toast: 'w-auto'}}}
      {...props}
    />
  );
}
