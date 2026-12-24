import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

// How far down the visitor was on each page of this visit, by its place in the
// history. The browser remembers this too, but it goes back there at once,
// while the content is still on its way, and stops wherever the page ends then.
const places = new Map();
window.history.scrollRestoration = 'manual';

const scrollTo = (top) => window.scrollTo({ top, left: 0, behavior: 'instant' });

// The visitor's own ways to move: any of them ends the waiting below.
const MOVES = ['wheel', 'touchmove', 'keydown', 'pointerdown'];

/** Goes to `top` once the page is long enough for it. Returns a function that ends the waiting. */
function goWhenLoaded(top, onEnd) {
  const end = () => {
    size.disconnect();
    clearTimeout(timer);
    MOVES.forEach((name) => window.removeEventListener(name, end));
    onEnd();
  };
  const size = new ResizeObserver(() => {
    if (document.documentElement.scrollHeight - window.innerHeight < top - 2) return;
    scrollTo(top);
    end();
  });
  const timer = setTimeout(end, 5000);
  MOVES.forEach((name) => window.addEventListener(name, end, { passive: true }));
  size.observe(document.body);
  return end;
}

/**
 * A link opens its page from the top; back and forward return to the place
 * where the visitor was. A search being typed, and an address inside the page
 * (#...), leave the page where it is.
 */
export function useScrollPlace() {
  const { pathname, hash, key } = useLocation();
  const type = useNavigationType();
  const shownRef = useRef(null);

  useLayoutEffect(() => {
    const samePage = shownRef.current === pathname;
    shownRef.current = pathname;
    if (!samePage || (type !== 'REPLACE' && !hash)) scrollTo(0);

    const place = type === 'POP' && !hash && places.get(key);
    let waiting = !!place;
    const endWaiting = place ? goWhenLoaded(place, () => (waiting = false)) : () => {};

    const keep = () => !waiting && places.set(key, window.scrollY);
    window.addEventListener('scroll', keep, { passive: true });
    return () => {
      endWaiting();
      window.removeEventListener('scroll', keep);
    };
  }, [pathname, hash, key, type]);
}
