import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {DesktopShell} from '../src/env';
import {saveImage} from '../src/threads/attachments';

/** A desktop whose save dialog records what it was asked and answers with `answer(defaultPath)`. */
function desktop(answer: (defaultPath: string) => string | null) {
  const asked: {
    defaultPath: string;
    filter: {name: string; extensions: string[]};
    title: string;
  }[] = [];

  const shell = {
    pickSaveFile: async (
      defaultPath: string,
      filter: {name: string; extensions: string[]},
      title: string,
    ) => {
      asked.push({defaultPath, filter, title});

      return answer(defaultPath);
    },
  } as unknown as DesktopShell;

  return {shell, asked};
}

test('saveImage suggests the name in Downloads and writes the bytes where the user picks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'save-image-'));
  const target = join(dir, 'picked.png');
  const {shell, asked} = desktop(() => target);
  const bytes = new Uint8Array([137, 80, 78, 71]);

  assert.equal(await saveImage('shot.png', bytes, '/home/u', shell), target);
  assert.deepEqual(readFileSync(target), Buffer.from(bytes));
  assert.deepEqual(asked, [
    {
      defaultPath: join('/home/u', 'Downloads', 'shot.png'),
      filter: {name: 'Image', extensions: ['png']},
      title: 'Save image',
    },
  ]);
});

test('saveImage keeps only a file name, without folders or characters Finder refuses', async () => {
  const {shell, asked} = desktop(() => null);

  assert.equal(
    await saveImage('../../etc/a:b.jpg', new Uint8Array(), '/home/u', shell),
    null,
  );

  assert.equal(asked[0]?.defaultPath, join('/home/u', 'Downloads', 'a b.jpg'));
  assert.deepEqual(asked[0]?.filter.extensions, ['jpg']);
});

test('saveImage refuses without a save dialog', async () => {
  await assert.rejects(
    saveImage('a.png', new Uint8Array(), '/home/u', {} as DesktopShell),
    /desktop app/,
  );
});
