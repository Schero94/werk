/** Scrolls the least that shows row `index` of a VirtualRows list, as scrollIntoView({block: 'nearest'}) would if it were drawn. */
export function scrollRowIntoView(
  list: HTMLElement,
  index: number,
  rowHeight: number,
) {
  const scroller = scrollParent(list);
  // The row's top, from the top of the view.
  const top =
    list.getBoundingClientRect().top -
    scroller.getBoundingClientRect().top +
    index * rowHeight;

  if (top < 0) scroller.scrollTop += top;
  else if (top + rowHeight > scroller.clientHeight)
    scroller.scrollTop += top + rowHeight - scroller.clientHeight;
}

/** The nearest ancestor that scrolls, else the page. */
export function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement)
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;

  return document.documentElement;
}
