// A link opens its page from the top; back returns to the place where the visitor was.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, useNavigate } from 'react-router-dom';
import { useScrollPlace } from '../scrollPlace.js';

function Site() {
  useScrollPlace();
  const navigate = useNavigate();
  return (
    <>
      <Link to="/plan">Plan</Link>
      <Link to="/plan?step=2" replace>
        Same page
      </Link>
      <Link to="/tasks">Tasks</Link>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
    </>
  );
}

describe('The place on a page', () => {
  let height; // of the whole page: short until its content arrives
  let grow;
  beforeEach(() => {
    height = 5000;
    grow = null;
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockImplementation(() => height);
    vi.spyOn(window, 'scrollTo').mockImplementation(({ top }) => (window.scrollY = top));
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(onResize) {
          this.onResize = onResize;
        }
        observe() {
          grow = (to) => {
            height = to;
            this.onResize();
          };
        }
        disconnect() {
          grow = () => {};
        }
      }
    );
    render(
      <MemoryRouter>
        <Site />
      </MemoryRouter>
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.scrollY = 0;
  });
  const click = (name) => fireEvent.click(screen.getByText(name));
  const scroll = (to) => {
    window.scrollY = to;
    fireEvent.scroll(window);
  };

  it('starts at the top after a link, and returns once the content is there', () => {
    click('Plan');
    scroll(900);
    click('Tasks');
    expect(window.scrollY).toBe(0);

    height = 800; // the plan is still loading
    click('Back');
    expect(window.scrollY).toBe(0);
    grow(1200);
    expect(window.scrollY).toBe(0);
    grow(4000);
    expect(window.scrollY).toBe(900);
  });

  it('leaves the visitor alone if they move before that', () => {
    click('Plan');
    scroll(900);
    click('Tasks');
    click('Back');
    fireEvent.wheel(window);
    scroll(40);
    grow(4000);
    expect(window.scrollY).toBe(40);
  });

  it('stays where it is when only the address of the same page changes', () => {
    click('Plan');
    scroll(300);
    click('Same page');
    expect(window.scrollY).toBe(300);
  });
});
