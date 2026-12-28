// The bell in the top bar: what is new, where each notification leads, and
// opening it marks what it shows as read.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LanguageProvider } from '../i18n/LanguageContext.jsx';
import Bell from '../components/Bell.jsx';

const json = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const about = (en) => ({ ar: en, en });
const item = (id, kind, fields) => ({
  id,
  kind,
  actor: { id: 2, name: 'Mona', role: 'student' },
  postId: null,
  commentId: null,
  about: '',
  taskId: null,
  status: null,
  track: null,
  read: false,
  createdAt: new Date().toISOString(),
  ...fields,
});

// The sentence as it is read, without the marks around names and titles.
const says = (text) => (_, el) => el.tagName === 'SPAN' && el.textContent.replace(/[\u2068\u2069]/g, '') === text;

describe('Notifications', () => {
  let calls;
  let answer;
  beforeEach(() => {
    calls = [];
    localStorage.clear();
    localStorage.setItem('masar.lang', 'en');
    vi.spyOn(globalThis, 'fetch').mockImplementation((url, init = {}) => {
      calls.push(`${init.method || 'GET'} ${String(url).split('/api')[1]}${init.body ? ` ${init.body}` : ''}`);
      if (init.method === 'POST') return json({ unread: 0 });
      return json(answer);
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });
  const show = () =>
    render(
      <MemoryRouter>
        <LanguageProvider>
          <Bell />
        </LanguageProvider>
      </MemoryRouter>
    );

  it('counts the new ones, says what happened and links to it', async () => {
    answer = {
      unread: 3,
      items: [
        item(1, 'reply', { postId: 9, commentId: 31, about: 'My game' }),
        item(2, 'task_review', { taskId: 'fe-t1', status: 'approved', about: about('Landing page') }),
        item(3, 'report_accepted', { track: 'data', attempt: 44, about: about('What is a mean?') }),
        item(4, 'post_removed', { about: 'Old post', read: true }),
        item(5, 'certificate', { actor: null, certificate: 'SKM-7K4Q-M2XD', about: about('Front-end'), read: true }),
      ],
    };
    show();
    const bell = await screen.findByRole('button', { name: 'Notifications: 3 new' });
    fireEvent.click(bell);
    const list = screen.getByRole('region', { name: 'Notifications' });
    const link = (text) => within(list).getByText(says(text)).closest('a');
    expect(link('Mona replied to your comment on “My game”')).toHaveAttribute('href', '/community/9#comment-31');
    expect(link('Your supervisor approved your task “Landing page”')).toHaveAttribute('href', '/tasks#fe-t1');
    expect(link('Your supervisor agreed with your report on the question “What is a mean?”')).toHaveAttribute(
      'href',
      '/level-result/data?attempt=44'
    );
    expect(link('Your post “Old post” was removed by a supervisor')).toBeNull();
    expect(link('Your Front-end certificate is ready')).toHaveAttribute('href', '/certificate?code=SKM-7K4Q-M2XD');
    expect(list.querySelectorAll('li.is-new')).toHaveLength(3);

    // Opening it marks what it shows as read, up to the newest one.
    await waitFor(() => expect(calls).toContain('POST /notifications/read {"upTo":1}'));
    expect(await screen.findByRole('button', { name: 'Notifications' })).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('takes the supervisor to the tasks that wait, and the student to a test that was opened', async () => {
    answer = {
      unread: 2,
      items: [
        item(1, 'task_submitted', { taskId: 'fe-t1', status: 'pending', about: about('Landing page') }),
        item(2, 'test_open', { track: 'data', about: about('Data') }),
      ],
    };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications: 2 new' }));
    const link = (text) => screen.getByText(says(text)).closest('a');
    expect(link('Mona sent the task “Landing page”. It waits for your review')).toHaveAttribute(
      'href',
      '/admin?tab=submissions'
    );
    expect(link('Your supervisor opened the Data level test for you again')).toHaveAttribute(
      'href',
      '/level-test/data'
    );
  });

  it('is quiet when there is nothing', async () => {
    answer = { unread: 0, items: [] };
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByText('No notifications yet.')).toBeInTheDocument();
    await waitFor(() => expect(calls).toEqual(['GET /notifications', 'GET /notifications']));
  });

  it('shows what arrived since the last check before marking it as read', async () => {
    answer = { unread: 1, items: [item(1, 'like', { postId: 9, about: 'My game' })] };
    show();
    const bell = await screen.findByRole('button', { name: 'Notifications: 1 new' });
    answer = {
      unread: 2,
      items: [
        item(2, 'task_review', { taskId: 'fe-t1', status: 'approved', about: about('Landing page') }),
        ...answer.items,
      ],
    };
    fireEvent.click(bell);
    expect(await screen.findByText(says('Your supervisor approved your task “Landing page”'))).toBeInTheDocument();
    await waitFor(() => expect(calls.at(-1)).toBe('POST /notifications/read {"upTo":2}'));
  });
});
