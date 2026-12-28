import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import { AuthProvider, useAuth } from '../auth/AuthContext.jsx';
import Admin from '../pages/Admin.jsx';

const DAY = 24 * 60 * 60 * 1000;
const STATS = {
  students: 10,
  newThisWeek: 2,
  trackQuizzes: 9,
  levelTests: 7,
  recommended: { uiux: 2, frontend: 4, backend: 2, data: 1 },
  chosen: { uiux: 2, frontend: 4, backend: 2, data: 1 },
  levelsByTrack: Object.fromEntries(
    ['uiux', 'frontend', 'backend', 'data'].map((t) => [t, { beginner: 1, intermediate: 1, advanced: 0 }])
  ),
  submissions: { total: 4, pending: 1, approved: 2, needs_revision: 1 },
  funnel: { registered: 10, trackQuiz: 9, levelTest: 7, submitted: 3, approved: 2, certified: 1 },
  quiet: 2,
};
const TRACKS = ['uiux', 'frontend', 'backend', 'data'].map((id) => ({
  id,
  color: '#392c7d',
  name: { ar: id, en: id },
  short: { ar: id, en: id },
}));
const quietStudent = {
  id: 's9',
  name: 'Omar Quiet',
  email: 'omar@example.com',
  chosenTrack: null,
  level: null,
  submissions: 0,
  approved: 0,
  createdAt: new Date(Date.now() - 20 * DAY).toISOString(),
  lastSeenAt: new Date(Date.now() - 10 * DAY).toISOString(),
};
// Two tasks of theirs: code files without a link, and a link without code.
const DETAILS = {
  student: quietStudent,
  trackResults: [],
  levelResults: [],
  certificates: [],
  plan: null,
  submissions: [
    {
      id: 1,
      taskId: 'fe-t2',
      title: { ar: 'قائمة', en: 'To-do list' },
      link: '',
      status: 'approved',
      review: { score: 84 },
      explanation: { score: 100, answeredAt: new Date().toISOString() },
    },
    { id: 2, taskId: 'fe-t1', title: { ar: 'صفحة', en: 'My page' }, link: 'https://github.com/a/b', status: 'pending' },
  ],
};
const json = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

function WhenSignedIn({ children }) {
  const { user } = useAuth();
  return user ? children : null;
}

const renderAdmin = (at = '/admin') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <LanguageProvider>
        <AuthProvider>
          <WhenSignedIn>
            <Link to="/admin?tab=submissions">news</Link>
            <Admin />
          </WhenSignedIn>
        </AuthProvider>
      </LanguageProvider>
    </MemoryRouter>
  );

describe('Admin overview', () => {
  let waiting; // tasks that wait for a review, two on a page
  let details; // what the page of the student holds
  beforeEach(() => {
    waiting = [1, 2, 3].map((id) => ({
      id,
      taskId: `t${id}`,
      track: 'frontend',
      status: 'pending',
      updatedAt: new Date().toISOString(),
      user: { name: 'Omar Quiet' },
    }));
    details = DETAILS;
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    localStorage.setItem('masar.token', 'admin-token');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      const u = String(url);
      if (/\/tracks\/\w+\/tasks$/.test(u)) return json({ tasks: [] });
      if (u.includes('/admin/submissions?'))
        return json({ submissions: waiting.slice(0, 2), page: 1, pages: 2, total: waiting.length });
      if (init.method === 'PATCH') {
        const id = Number(u.split('/').pop());
        const reviewed = { ...waiting.find((s) => s.id === id), status: 'approved' };
        waiting = waiting.filter((s) => s.id !== id);
        return json({ submission: reviewed });
      }
      if (u.endsWith('/auth/me')) return json({ user: { id: 'a1', name: 'Admin', role: 'admin' } });
      if (u.endsWith('/tracks')) return json({ tracks: TRACKS });
      if (u.endsWith('/admin/stats')) return json(STATS);
      if (u.includes('/admin/students?'))
        return json({ students: [quietStudent], page: 1, pages: 1, pageSize: 20, total: 1 });
      if (u.endsWith('/admin/students/s9')) return json(details);
      if (u.endsWith('/admin/students/s9/level-tests/data/reopen')) return json({ open: true });
      return json({});
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows where students stop and leads to the quiet ones', async () => {
    renderAdmin();
    const funnel = (await screen.findByRole('heading', { name: 'Where do students stop?' })).closest('section');
    expect(within(funnel).getAllByRole('listitem')).toHaveLength(6);
    expect(within(funnel).getByText('70% of sign-ups')).toBeInTheDocument();
    expect(funnel).toHaveTextContent(
      'The biggest drop is between “Finished the level test” and “Submitted a task”: 4 fewer.'
    );
    expect(funnel).toHaveTextContent('Quiet for a week: 2');

    fireEvent.click(within(funnel).getByRole('button', { name: 'Show their names' }));
    expect(screen.getByRole('tab', { name: 'Students' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('checkbox', { name: 'Quiet for a week only' })).toBeChecked();
    const row = (await screen.findByRole('button', { name: 'Omar Quiet' })).closest('tr');
    expect(row).toHaveTextContent('10 days ago');
    expect(row).toHaveTextContent('Quiet');
    expect(globalThis.fetch.mock.calls.some(([url]) => String(url).includes('quiet=1'))).toBe(true);
  });

  it("lists a student's work by title, with its scores and only the links that exist", async () => {
    HTMLDialogElement.prototype.showModal = function open() {
      this.open = true;
    };
    renderAdmin();
    fireEvent.click(await screen.findByRole('tab', { name: 'Students' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Omar Quiet' }));
    const list = (await screen.findByText('To-do list')).closest('li');
    expect(screen.getAllByText('No attempts yet.')).toHaveLength(2); // the quiz and the level tests
    expect(list).toHaveTextContent('Score 84 out of 100');
    expect(list).toHaveTextContent('Understanding score 100 out of 100');
    expect(within(list).queryByRole('link')).toBeNull();
    const page = screen.getByText('My page').closest('li');
    expect(within(page).getByRole('link')).toHaveAttribute('href', 'https://github.com/a/b');
  });

  it('opens the level test again from the latest attempt, when it is still closed', async () => {
    HTMLDialogElement.prototype.showModal = function open() {
      this.open = true;
    };
    const attempt = (id, track, days, percent) => ({
      id,
      track,
      level: 'beginner',
      percent,
      createdAt: new Date(Date.now() - days * DAY).toISOString(),
      retakeAt: new Date(Date.now() + (7 - days) * DAY).toISOString(),
    });
    // Data: an attempt from yesterday and an older one. Back-end: long enough ago to be open.
    details = {
      ...DETAILS,
      levelResults: [attempt(3, 'data', 1, 41), attempt(2, 'data', 6, 32), attempt(1, 'backend', 9, 23)],
    };
    renderAdmin();
    fireEvent.click(await screen.findByRole('tab', { name: 'Students' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Omar Quiet' }));
    const latest = (await screen.findByText('41%')).closest('li');
    const button = { name: /^Open the test again now ?\(data\)$/ };
    expect(screen.getAllByRole('button', { name: /Open the test again/ })).toHaveLength(1);
    fireEvent.click(within(latest).getByRole('button', button));
    expect(await within(latest).findByRole('status')).toHaveTextContent('The test is open again');
    expect(screen.queryByRole('button', button)).toBeNull();
    expect(
      globalThis.fetch.mock.calls.some(([url, init]) => init?.method === 'POST' && String(url).endsWith('/data/reopen'))
    ).toBe(true);
  });

  it('opens on the tab a notification leads to, also when the page is open already', async () => {
    renderAdmin('/admin?tab=submissions');
    const tab = (name) => screen.getByRole('tab', { name });
    expect(await screen.findByRole('tab', { name: 'Submissions' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(tab('Students'));
    expect(tab('Students')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('link', { name: 'news' }));
    expect(tab('Submissions')).toHaveAttribute('aria-selected', 'true');
  });

  it('shows a task that just came without losing the reply being written', async () => {
    waiting = waiting.slice(1, 2);
    renderAdmin('/admin?tab=submissions');
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Nice work, but' } });
    waiting = [{ ...waiting[0], id: 9, taskId: 't9', user: { name: 'Mona' } }, ...waiting];
    fireEvent.click(screen.getByRole('link', { name: 'news' }));
    expect(await screen.findByText(/Mona/)).toBeInTheDocument();
    expect(screen.getAllByRole('textbox').map((x) => x.value)).toEqual(['', 'Nice work, but']);
  });

  it('brings the next tasks after the last one on the page is reviewed', async () => {
    waiting[1].notes = 'جرّبت flexbox أولًا، ثم grid.';
    renderAdmin();
    fireEvent.click(await screen.findByRole('tab', { name: 'Submissions' }));
    await screen.findByRole('heading', { name: 't2' });
    expect(screen.getByText(waiting[1].notes)).toHaveAttribute('dir', 'rtl'); // on the English page
    screen.getAllByRole('button', { name: 'Approve' }).forEach((button) => fireEvent.click(button));
    expect(await screen.findByRole('heading', { name: 't3' })).toBeInTheDocument();
    expect(screen.queryByText('Nothing waiting for review')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Nothing waiting for review' })).toBeInTheDocument()
    );
  });
});
