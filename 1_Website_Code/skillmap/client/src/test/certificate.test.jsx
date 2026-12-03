import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import Certificate from '../pages/Certificate.jsx';

const reply = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const track = {
  id: 'frontend',
  color: '#1D5E50',
  name: { ar: 'تطوير الواجهات الأمامية', en: 'Front-end Development' },
};
const show = () =>
  render(
    <MemoryRouter>
      <LanguageProvider>
        <Certificate />
      </LanguageProvider>
    </MemoryRouter>
  );

describe('Certificate page', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'tok');
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('says what is left before the certificate is earned', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      reply({ earned: false, stepsDone: 4, stepsTotal: 4, tasksApproved: 1, tasksTotal: 2, track, level: 'beginner' })
    );
    show();
    expect(await screen.findByRole('heading', { name: 'Your certificate isn’t ready yet' })).toBeInTheDocument();
    expect(screen.getByText('Plan steps: 4 of 4')).toHaveClass('is-done');
    expect(screen.getByText('Approved level tasks: 1 of 2')).not.toHaveClass('is-done');
    expect(screen.queryByRole('button', { name: 'Print or save as PDF' })).toBeNull();
  });

  it('shows the earned certificate and prints it', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      reply({
        earned: true,
        name: 'Omar Khaled',
        track,
        level: 'intermediate',
        completedAt: '2026-12-03T10:00:00Z',
        code: 'SKM-FR-0012-63C6E2',
      })
    );
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    show();
    expect(await screen.findByText('Omar Khaled')).toBeInTheDocument();
    expect(
      screen.getByText(/completed the Intermediate development plan in Front-end Development/)
    ).toBeInTheDocument();
    expect(screen.getByText('SKM-FR-0012-63C6E2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
    expect(print).toHaveBeenCalled();
  });
});
