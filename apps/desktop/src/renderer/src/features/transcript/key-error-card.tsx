import { ChevronRightIcon, KeyRoundIcon } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** How a rejected API key can be fixed from the transcript; absent where it can't, e.g. in a subagent's transcript. */
export interface KeyFix {
  /** The provider of the thread's model, e.g. "Anthropic". */
  provider: string;
  /** Saves the key for the thread's model and resends the last message. */
  save: (apiKey: string) => Promise<void>;
  openSettings: () => void;
}

export const KeyFixContext = createContext<KeyFix | undefined>(undefined);

/** The provider rejected the API key: says so plainly, and lets the user paste a new one and retry. */
export function KeyErrorCard({ text, offer }: { text: string; offer: boolean }) {
  const fix = useContext(KeyFixContext);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const canFix = offer && fix;
  const provider = fix?.provider ?? "The provider";

  const submit = async () => {
    if (!fix || !key.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await fix.save(key.trim());
      setKey("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="alert"
      className="rounded-[10px] border border-hairline bg-[radial-gradient(var(--color-hairline)_1px,transparent_1px)] bg-size-[12px_12px] px-4 py-3.5"
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-px flex size-[22px] shrink-0 items-center justify-center rounded-[6px] bg-destructive/12 text-destructive">
          <KeyRoundIcon size={13} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="flex-1 font-medium text-ink">
              {fix ? `Your ${fix.provider} key didn't work` : "Your API key didn't work"}
            </span>
            <button
              type="button"
              onClick={() => setDetails((d) => !d)}
              className="flex items-center gap-0.5 type-small text-muted-soft hover:text-ink"
            >
              Details
              <ChevronRightIcon size={12} className={cn("transition-transform", details && "rotate-90")} />
            </button>
          </div>
          <p className="mt-1 type-small text-muted-ink">
            {provider} rejected it. It may be mistyped, revoked or expired.
            {canFix && " Paste a new one and we'll resend your message."}
          </p>
          {details && (
            <pre className="mt-2 rounded-xs bg-surface px-2 py-1.5 font-mono text-xs text-muted-ink">{text}</pre>
          )}
          {canFix && (
            <form
              className="mt-3 flex flex-col gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <Input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder="Paste your API key"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                aria-invalid={error ? true : undefined}
                className="bg-surface font-mono"
              />
              {error && <span className="type-small text-destructive">{error}</span>}
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" type="submit" disabled={!key.trim() || saving}>
                  {saving ? "Saving…" : "Save and retry"}
                </Button>
                <Button size="sm" variant="ghost" type="button" onClick={fix.openSettings}>
                  Open Settings
                </Button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
