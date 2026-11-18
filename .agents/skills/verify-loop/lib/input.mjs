// Trusted input over CDP: real mouse and key events, so focus, hover and shortcuts behave as for a user.

const MODIFIERS = {Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Cmd: 4, Shift: 8};

/** Named keys: [code, windowsVirtualKeyCode, text]. */
const NAMED = {
  Enter: ['Enter', 13, '\r'],
  Escape: ['Escape', 27],
  Tab: ['Tab', 9],
  Backspace: ['Backspace', 8],
  Delete: ['Delete', 46],
  Space: ['Space', 32, ' '],
  ArrowUp: ['ArrowUp', 38],
  ArrowDown: ['ArrowDown', 40],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowRight: ['ArrowRight', 39],
  Home: ['Home', 36],
  End: ['End', 35],
  PageUp: ['PageUp', 33],
  PageDown: ['PageDown', 34],
};

const PUNCT = {
  ',': ['Comma', 188],
  '.': ['Period', 190],
  '/': ['Slash', 191],
  ';': ['Semicolon', 186],
  "'": ['Quote', 222],
  '[': ['BracketLeft', 219],
  ']': ['BracketRight', 221],
  '\\': ['Backslash', 220],
  '-': ['Minus', 189],
  '=': ['Equal', 187],
  '`': ['Backquote', 192],
};

/**
 * Parses "Meta+K", "Shift+Tab", "Enter", "Control+`" into the fields Input.dispatchKeyEvent takes.
 * Text is only sent for unmodified (or Shift-only) printable keys, as a real keyboard does.
 */
export function parseKey(spec) {
  const parts = spec.split('+');
  // "Meta++" means the plus key.
  if (spec.endsWith('++')) parts.splice(-2, 2, '+');
  const keyName = parts.pop();
  let modifiers = 0;

  for (const m of parts) {
    const bit = MODIFIERS[m[0].toUpperCase() + m.slice(1).toLowerCase()];
    if (!bit) throw new Error(`unknown modifier "${m}" in "${spec}"`);
    modifiers |= bit;
  }

  const shift = Boolean(modifiers & 8);
  const commandish = Boolean(modifiers & (1 | 2 | 4));

  if (NAMED[keyName]) {
    const [code, vk, text] = NAMED[keyName];

    return {
      key: keyName === 'Space' ? ' ' : keyName,
      code,
      windowsVirtualKeyCode: vk,
      modifiers,
      text: commandish ? undefined : text,
    };
  }

  if (/^F\d{1,2}$/.test(keyName))
    return {
      key: keyName,
      code: keyName,
      windowsVirtualKeyCode: 111 + Number(keyName.slice(1)),
      modifiers,
    };

  if (keyName.length !== 1) throw new Error(`unknown key "${keyName}"`);

  let code;
  let vk;

  if (/[a-z]/i.test(keyName)) {
    code = `Key${keyName.toUpperCase()}`;
    vk = keyName.toUpperCase().charCodeAt(0);
  } else if (/\d/.test(keyName)) {
    code = `Digit${keyName}`;
    vk = keyName.charCodeAt(0);
  } else if (PUNCT[keyName]) [code, vk] = PUNCT[keyName];
  else [code, vk] = ['', keyName.charCodeAt(0)];

  const key =
    shift && /[a-z]/.test(keyName)
      ? keyName.toUpperCase()
      : keyName.toLowerCase();

  return {
    key,
    code,
    windowsVirtualKeyCode: vk,
    modifiers,
    text: commandish ? undefined : key,
  };
}

export async function press(cdp, spec) {
  for (const chord of spec.split(/\s+/).filter(Boolean)) {
    const k = parseKey(chord);
    const base = {
      key: k.key,
      code: k.code,
      windowsVirtualKeyCode: k.windowsVirtualKeyCode,
      nativeVirtualKeyCode: k.windowsVirtualKeyCode,
      modifiers: k.modifiers,
    };

    await cdp.send('Input.dispatchKeyEvent', {
      type: k.text ? 'keyDown' : 'rawKeyDown',
      ...base,
      ...(k.text ? {text: k.text, unmodifiedText: k.text} : {}),
    });

    await cdp.send('Input.dispatchKeyEvent', {type: 'keyUp', ...base});
  }
}

export async function click(cdp, x, y, {button = 'left', clickCount = 1} = {}) {
  await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});

  for (let i = 1; i <= clickCount; i++) {
    for (const type of ['mousePressed', 'mouseReleased'])
      await cdp.send('Input.dispatchMouseEvent', {
        type,
        x,
        y,
        button,
        buttons: type === 'mousePressed' ? (button === 'right' ? 2 : 1) : 0,
        clickCount: i,
      });
  }
}

export async function hover(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', {type: 'mouseMoved', x, y});
}

export async function insertText(cdp, text) {
  await cdp.send('Input.insertText', {text});
}
