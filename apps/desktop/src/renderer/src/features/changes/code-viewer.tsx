import {useEffect, useRef} from 'react';

import {codeEditorOptions} from './code-theme';
import {EDITOR_OPTIONS} from './diff-viewer';
import {languageFor, monaco} from './monaco';

/** Past this the excerpt scrolls inside its card instead of stretching the transcript. */
const MAX_HEIGHT = 480;

/**
 * Part of a file, read-only, in the same Monaco setup as the Changes page's diffs: same theme, type, gutter and
 * wrapping. Line numbers start where the excerpt does. It grows with its content up to MAX_HEIGHT, then scrolls,
 * handing the wheel back to the page at either end.
 */
export function CodeViewer({
  path,
  code,
  startLine = 1,
  fill = false,
}: {
  path: string;
  code: string;
  startLine?: number;
  /** Fills its box and scrolls inside it, for a whole file in its own tab, instead of growing with its content. */
  fill?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const model = monaco.editor.createModel(code, languageFor(path));
    const editor = monaco.editor.create(host.current!, {
      ...EDITOR_OPTIONS,
      ...codeEditorOptions(),
      model,
      lineNumbers: n => String(n + startLine - 1),
      // Numbers past 9999 need the extra column, as an excerpt deep in a long file can.
      lineNumbersMinChars: Math.max(
        4,
        String(startLine + model.getLineCount()).length + 1,
      ),
      scrollbar: {
        vertical: 'auto',
        horizontal: 'hidden',
        alwaysConsumeMouseWheel: false,
        handleMouseWheel: true,
      },
    });

    const fit = () => {
      if (host.current)
        host.current.style.height = `${Math.min(MAX_HEIGHT, Math.max(editor.getContentHeight(), 20))}px`;
    };

    if (fill) {
      const observer = new ResizeObserver(() => editor.layout());
      observer.observe(host.current!);

      return () => {
        observer.disconnect();
        editor.dispose();
        model.dispose();
      };
    }

    const sub = editor.onDidContentSizeChange(fit);
    fit();

    return () => {
      sub.dispose();
      editor.dispose();
      model.dispose();
    };
  }, [path, code, startLine, fill]);

  return <div ref={host} className={fill ? 'size-full' : 'w-full'} />;
}
