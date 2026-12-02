/** Whether the user is part-way through writing outside `within`: a field or text box holds the focus with text in it. */
function writingElsewhere(within: Element | null): boolean {
  const at = document.activeElement;
  if (!(at instanceof HTMLElement) || within?.contains(at)) return false;

  if (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement)
    return at.value !== '';

  return at.isContentEditable && (at.textContent ?? '').trim() !== '';
}

/**
 * Gives the keys to something that just appeared on its own (a card the agent put in the transcript), so it can be
 * answered from the keyboard, unless the user is in the middle of writing: a half-written message keeps the focus,
 * and its Enter never lands on the card. `within` is the card when `el` is a field inside it.
 */
export function focusArrived(
  el: HTMLElement | null | undefined,
  within: Element | null = el ?? null,
): void {
  if (el && !writingElsewhere(within)) el.focus({preventScroll: true});
}
