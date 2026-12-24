// Parts of the site that are downloaded when they are needed: a new version
// online loads by itself, and a lost connection never leaves an empty page.
import { Suspense } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import ErrorBoundary from '../components/ErrorBoundary.jsx';
import Assistant from '../components/Assistant.jsx';
import { lazyPart, page } from '../lazyPart.js';

const gone = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
const renderPart = (load) => {
  const Part = lazyPart(load);
  render(
    <ErrorBoundary lang="en">
      <Suspense fallback="Loading">
        <Part />
      </Suspense>
    </ErrorBoundary>
  );
};

describe('parts that load when they are needed', () => {
  let reload;
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    reload = vi.spyOn(page, 'reload').mockImplementation(() => {});
    // The server is there (GET /api/health).
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ ok: true }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.doUnmock('../components/AssistantPanel.jsx');
  });

  it('shows the part', async () => {
    renderPart(() => Promise.resolve({ default: () => <p>The plan</p> }));
    expect(await screen.findByText('The plan')).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it('loads the new version of the site once, and then shows the error', async () => {
    renderPart(gone);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Loading')).toBeInTheDocument();
    cleanup();
    renderPart(gone); // the same page after the reload
    expect(await screen.findByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when the server cannot be reached', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    renderPart(gone);
    expect(await screen.findByRole('button', { name: 'Reload' })).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not bring back a visitor who is going to another address, which cancels the downloads', async () => {
    vi.useFakeTimers();
    window.dispatchEvent(new Event('beforeunload'));
    renderPart(gone);
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(reload).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(2_000)); // the page is still open: as before
    vi.useRealTimers();
    cleanup();
    renderPart(gone);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('keeps the page when the assistant cannot be downloaded, and tries again', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    vi.doMock('../components/AssistantPanel.jsx', () => {
      throw new Error('gone');
    });
    render(
      <LanguageProvider>
        <h1>My journey</h1>
        <Assistant />
      </LanguageProvider>
    );
    const button = screen.getByRole('button', { name: 'AI assistant' });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Can’t reach the server');
    expect(screen.getByRole('heading', { name: 'My journey' })).toBeInTheDocument();

    fireEvent.click(button); // closes the message
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    vi.resetModules();
    vi.doMock('../components/AssistantPanel.jsx', () => ({ default: () => <p>The chat</p> }));
    fireEvent.click(button);
    expect(await screen.findByText('The chat')).toBeInTheDocument();
  });
});
