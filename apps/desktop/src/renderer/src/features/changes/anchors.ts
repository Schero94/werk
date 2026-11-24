/** The element id of a file's diff on the Changes page, for scrolling to it. */
export const anchor = (path: string) => `diff-${path.replace(/[^\w-]/g, '_')}`;

/** The element id of a review finding, in the Review tab and under its lines. */
export const findingAnchor = (id: string) => `finding-${id}`;
