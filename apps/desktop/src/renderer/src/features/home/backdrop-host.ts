import {createContext} from 'react';

/**
 * A layer behind the scrolling page, edge to edge with the card. PixelDither draws there when it's given one, as
 * the page itself stops short of the card's right edge by the scrollbar gutter it reserves.
 */
export const BackdropHostContext = createContext<HTMLElement | null>(null);
