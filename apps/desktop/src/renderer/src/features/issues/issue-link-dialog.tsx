import {type FormEvent, useState} from 'react';

import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

/**
 * Links a thread to a Linear issue by hand, by its ID or a link to it: from the thread's row menu, or the Issue tab's
 * Change issue. Only Loop's link changes, never the issue in Linear.
 */
export function IssueLinkDialog({
  threadId,
  current,
  open,
  onOpenChange,
}: {
  threadId: string;
  /** The issue it's linked to now, when changing it. */
  current?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const close = () => {
    setValue('');
    setError(null);
    onOpenChange(false);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = value.trim();
    if (!text || saving) return;
    setSaving(true);
    host
      .setThreadIssue(threadId, text)
      .then(close)
      .catch((err: unknown) => setError(ipcErrorMessage(err)))
      .finally(() => setSaving(false));
  };

  return (
    <Dialog open={open} onOpenChange={next => !next && close()}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>
              {current ? 'Change issue' : 'Link Linear issue'}
            </DialogTitle>
            <DialogDescription>
              {current ? `This thread is linked to ${current}. ` : ''}
              Give an issue ID or a link to the issue. This only changes
              Loop&apos;s link, not the issue in Linear.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Input
              // The dialog opens because the user asked to link an issue.
              autoFocus
              aria-label="Linear issue"
              placeholder="ENG-123 or https://linear.app/…"
              value={value}
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              onChange={e => {
                setValue(e.target.value);
                if (error) setError(null);
              }}
            />
            {error && (
              <p className="type-caption text-danger" role="alert">
                {error}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={!value.trim() || saving}>
              {current ? 'Change' : 'Link'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
