// The student's certificates, and the public page that checks one.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import Certificate from '../pages/Certificate.jsx';
import Verify from '../pages/Verify.jsx';

const reply = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const track = {
  id: 'frontend',
  color: '#1D5E50',
  name: { ar: 'تطوير الواجهات الأمامية', en: 'Front-end Development' },
  short: { ar: 'الواجهات', en: 'Front-end' },
};
const beginner = {
  code: 'SKM-7K4Q-M2XD',
  track,
  level: 'beginner',
  completedAt: '2026-12-03T10:00:00Z',
  showWork: false,
  withdrawn: false,
};
const progress = { track, level: 'intermediate', stepsDone: 4, stepsTotal: 4, tasksApproved: 1, tasksTotal: 2 };

let calls;
const serve = (answers) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
    const call = `${init.method || 'GET'} ${decodeURIComponent(String(url).split('/api')[1])}`;
    calls.push(init.body ? `${call} ${init.body}` : call);
    return answers[call] ?? reply({ error: { code: 'UNKNOWN_CERTIFICATE' } }, 404);
  });
const show = (address) =>
  render(
    <MemoryRouter initialEntries={[address]}>
      <LanguageProvider>
        <Routes>
          <Route path="certificate" element={<Certificate />} />
          <Route path="verify/:code?" element={<Verify />} />
        </Routes>
      </LanguageProvider>
    </MemoryRouter>
  );

beforeEach(() => {
  calls = [];
  localStorage.clear();
  localStorage.setItem('masar.lang', 'en');
  localStorage.setItem('masar.token', 'tok');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Your certificates', () => {
  it('says what is left before the first one is earned', async () => {
    serve({ 'GET /me/certificates': reply({ name: 'Omar Khaled', certificates: [], next: progress }) });
    show('/certificate');
    expect(await screen.findByRole('heading', { name: 'Your certificate isn’t ready yet' })).toBeInTheDocument();
    expect(screen.getByText('Plan steps: 4 of 4')).toHaveClass('is-done');
    expect(screen.getByText('Approved level tasks: 1 of 2')).not.toHaveClass('is-done');
    expect(screen.queryByRole('button', { name: 'Print or save as PDF' })).toBeNull();
  });

  it('shows the certificate with its QR code, prints it, and shares the projects when asked', async () => {
    serve({
      'GET /me/certificates': reply({ name: 'Omar Khaled', certificates: [beginner], next: progress }),
      'PATCH /me/certificates/SKM-7K4Q-M2XD': reply({ certificate: { ...beginner, showWork: true } }),
    });
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    show('/certificate');
    expect(await screen.findByText('Omar Khaled')).toBeInTheDocument();
    expect(screen.getByText(/completed the Beginner development plan in Front-end Development/)).toBeInTheDocument();
    expect(screen.getByText('SKM-7K4Q-M2XD')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'QR code that opens the page to check this certificate' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print or save as PDF' }));
    expect(print).toHaveBeenCalled();

    const share = screen.getByRole('checkbox', { name: /List my approved projects/ });
    expect(share).not.toBeChecked();
    fireEvent.click(share);
    await vi.waitFor(() => expect(screen.getByRole('checkbox', { name: /List my approved projects/ })).toBeChecked());
    expect(calls).toContain('PATCH /me/certificates/SKM-7K4Q-M2XD {"showWork":true}');
    expect(screen.getByRole('link', { name: 'Open the page' })).toHaveAttribute('href', '/verify/SKM-7K4Q-M2XD');
    expect(screen.getByRole('heading', { name: 'Next certificate: Front-end, Intermediate' })).toBeInTheDocument();
  });

  it('opens the one in the address, switches between them, and says when one is on hold', async () => {
    const second = { ...beginner, code: 'SKM-AAAA-BBBB', level: 'intermediate', withdrawn: true };
    serve({ 'GET /me/certificates': reply({ name: 'Omar Khaled', certificates: [second, beginner], next: null }) });
    show('/certificate?code=SKM-7K4Q-M2XD');
    const choose = await screen.findByRole('group', { name: 'Choose a certificate' });
    expect(within(choose).getByRole('button', { name: 'Front-end · Beginner' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(within(choose).getByRole('button', { name: 'Front-end · Intermediate' }));
    expect(screen.getByText(/This certificate is on hold/)).toBeInTheDocument();
    expect(screen.queryByText('Omar Khaled')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Print or save as PDF' })).toBeNull();
  });
});

describe('Checking a certificate', () => {
  const checked = {
    code: beginner.code,
    valid: true,
    name: 'Omar Khaled',
    track,
    level: 'beginner',
    completedAt: beginner.completedAt,
    projects: null,
  };

  it('confirms a valid one, with the projects the student shares', async () => {
    const projects = [{ title: { ar: 'صفحة', en: 'Personal page' }, link: 'https://example.com/omar' }];
    serve({ 'GET /certificates/SKM-7K4Q-M2XD': reply({ certificate: { ...checked, projects } }) });
    show('/verify/SKM-7K4Q-M2XD');
    const result = await screen.findByRole('region', { name: 'This certificate is valid' });
    expect(within(result).getByText('Omar Khaled')).toBeInTheDocument();
    expect(within(result).getByText('Front-end Development')).toBeInTheDocument();
    expect(within(result).getByText('SKM-7K4Q-M2XD')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the project' })).toHaveAttribute('href', 'https://example.com/omar');
  });

  it('checks a typed number, and tells one on hold from one that never existed', async () => {
    serve({ 'GET /certificates/skm 7k4q m2xd': reply({ certificate: { code: beginner.code, valid: false } }) });
    show('/verify');
    const type = (number) => {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: number } });
      fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    };
    type(' skm 7k4q m2xd ');
    expect(await screen.findByRole('heading', { name: 'This certificate isn’t valid right now' })).toBeInTheDocument();
    type('SKM-2222-2222');
    expect(await screen.findByRole('heading', { name: 'No certificate has this number' })).toBeInTheDocument();
    expect(calls).toEqual(['GET /certificates/skm 7k4q m2xd', 'GET /certificates/SKM-2222-2222']);
  });
});
