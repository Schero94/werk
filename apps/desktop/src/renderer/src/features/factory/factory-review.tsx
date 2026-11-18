import type {FactoryWork} from '@n8n-loop/protocol/host-api/factory';
import {useEffect, useState} from 'react';

import {Markdown} from '@/components/markdown';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

const SUMMARY = 'proof/summary.md';
const IMAGE_LINE = /^\s*!\[([^\]]*)\]\(([^)\s]+)\)\s*$/;

type Part =
  | {kind: 'text'; text: string}
  | {kind: 'image'; alt: string; path: string};

/** Splits the summary where it embeds a work file as an image on a line of its own, so each image can be shown in place. */
export function summaryParts(text: string): Part[] {
  const parts: Part[] = [];
  let buffer: string[] = [];

  const flush = () => {
    if (buffer.some(l => l.trim()))
      parts.push({kind: 'text', text: buffer.join('\n')});
    buffer = [];
  };

  for (const line of text.split('\n')) {
    const m = IMAGE_LINE.exec(line);
    if (m && !/^[a-z]+:/i.test(m[2]!)) {
      flush();
      parts.push({kind: 'image', alt: m[1]!, path: m[2]!.replace(/^\.\//, '')});
    } else buffer.push(line);
  }

  flush();

  return parts;
}

/** The work's proof/summary.md with its screenshots, for approving a change by looking at it. */
export function FactoryReview({work}: {work: FactoryWork}) {
  const size = work.files.find(f => f.path === SUMMARY)?.size;
  const [text, setText] = useState<string | null>(null);

  useEffect(() => {
    if (size === undefined) return;
    let live = true;
    void host
      .factoryFile(work.id, SUMMARY)
      .then(c => live && setText(c.text ?? ''))
      .catch(() => live && setText(null));

    return () => {
      live = false;
    };
  }, [work.id, size]);

  if (text === null) return null;

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>What changed</SettingsGroupTitle>
      </SettingsGroupHead>
      <SettingsCard>
        <div className="flex flex-col gap-3 py-3">
          {summaryParts(text).map((p, i) =>
            p.kind === 'text' ? (
              <div key={i} className="type-body">
                <Markdown text={p.text} />
              </div>
            ) : (
              <WorkImage key={i} work={work} path={p.path} alt={p.alt} />
            ),
          )}
        </div>
      </SettingsCard>
    </SettingsGroup>
  );
}

function WorkImage({
  work,
  path,
  alt,
}: {
  work: FactoryWork;
  path: string;
  alt: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void host
      .factoryFile(work.id, path)
      .then(c => live && setSrc(c.image))
      .catch((err: unknown) => live && setError(ipcErrorMessage(err)));

    return () => {
      live = false;
    };
  }, [work.id, path]);

  return (
    <figure className="flex flex-col gap-1">
      {src ? (
        <img
          src={src}
          alt={alt}
          className="max-w-full rounded border border-hairline-soft"
        />
      ) : (
        <p className="type-small text-muted-soft">{error ?? 'Loading…'}</p>
      )}
      {alt && (
        <figcaption className="type-small text-muted-ink">{alt}</figcaption>
      )}
    </figure>
  );
}
