// Reading a student's repository: which links are followed, which files are
// read, and clear errors. GitHub is replaced by a stand-in.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGithubUrl, pickFiles, readGithubCode } from '../src/services/github.js';

describe('GitHub links', () => {
  test('only repositories on github.com are followed', () => {
    assert.deepEqual(parseGithubUrl('https://github.com/omar/landing'), { owner: 'omar', repo: 'landing', ref: 'HEAD', path: '' });
    assert.deepEqual(parseGithubUrl('https://github.com/omar/landing.git'), { owner: 'omar', repo: 'landing', ref: 'HEAD', path: '' });
    assert.deepEqual(parseGithubUrl('https://github.com/omar/work/tree/main/week%201/site'), {
      owner: 'omar',
      repo: 'work',
      ref: 'main',
      path: 'week 1/site',
    });
    for (const link of [
      'https://github.com/omar',
      'https://github.com.evil.com/omar/landing',
      'https://evil.com/github.com/omar/landing',
      'http://localhost/omar/landing',
      'https://github.com/omar/..%2f..%2fx',
      'https://github.com/omar/x/tree/main/../../y/..%2f',
      'javascript:alert(1)',
      'not a link',
    ]) {
      assert.equal(parseGithubUrl(link)?.path?.includes('..') ?? false, false, link);
      if (!link.includes('/tree/')) assert.equal(parseGithubUrl(link), null, link);
    }
  });

  test('the main code files come first; libraries and builds are left out', () => {
    const files = [
      { path: 'README.md', size: 500 },
      { path: 'node_modules/react/index.js', size: 900 },
      { path: 'dist/app.js', size: 900 },
      { path: 'package-lock.json', size: 90_000 },
      { path: 'jquery.min.js', size: 80_000 },
      { path: 'src/components/Card.jsx', size: 700 },
      { path: 'src/App.jsx', size: 900 },
      { path: 'index.html', size: 400 },
      { path: 'logo.png', size: 4000 },
      { path: 'huge.js', size: 5_000_000 },
    ];
    assert.deepEqual(pickFiles(files).map((f) => f.path), ['index.html', 'src/App.jsx', 'src/components/Card.jsx', 'README.md']);
    assert.deepEqual(pickFiles(files, 'src/components').map((f) => f.path), ['src/components/Card.jsx']);
    assert.equal(pickFiles(Array.from({ length: 40 }, (_, i) => ({ path: `f${i}.js`, size: 10 }))).length, 8);
  });

  test('files are read from the repository, and problems are explained', async () => {
    const asked = [];
    const fetchImpl = (reply) => async (url) => {
      asked.push(url);
      return reply(url);
    };
    const files = await readGithubCode('https://github.com/omar/work/tree/main/my site', {
      fetchImpl: fetchImpl((url) =>
        url.includes('api.github.com')
          ? Response.json({ tree: [{ type: 'blob', path: 'my site/index.html', size: 20 }, { type: 'tree', path: 'my site' }] })
          : new Response('<h1>Hi</h1>')
      ),
    });
    assert.deepEqual(files, [{ name: 'my site/index.html', content: '<h1>Hi</h1>' }]);
    assert.deepEqual(asked, [
      'https://api.github.com/repos/omar/work/git/trees/main?recursive=1',
      'https://raw.githubusercontent.com/omar/work/main/my%20site/index.html',
    ]);

    // A branch name can hold slashes: the longest one the link starts with is read.
    asked.length = 0;
    const branch = (name) => ({ ref: `refs/heads/${name}`, object: { sha: `sha-of-${name.replaceAll('/', '-')}` } });
    const slashes = (names) => (url) => {
      if (url.includes('/trees/feature?')) return new Response('{}', { status: 404 });
      if (url.includes('/matching-refs/')) return Response.json(names.map(branch));
      if (url.includes('/trees/')) return Response.json({ tree: [{ type: 'blob', path: 'site/index.html', size: 9 }] });
      return new Response('<h1>On my branch</h1>');
    };
    const login = 'https://github.com/omar/work/tree/feature/login/site';
    const mine = await readGithubCode(login, { fetchImpl: fetchImpl(slashes(['feature/log', 'feature/login', 'feature/other'])) });
    assert.deepEqual(mine, [{ name: 'site/index.html', content: '<h1>On my branch</h1>' }]);
    assert.deepEqual(asked.slice(1), [
      'https://api.github.com/repos/omar/work/git/matching-refs/heads/feature',
      'https://api.github.com/repos/omar/work/git/trees/sha-of-feature-login?recursive=1',
      'https://raw.githubusercontent.com/omar/work/sha-of-feature-login/site/index.html',
    ]);
    // Without that branch it is an error, never the code of another branch.
    await assert.rejects(readGithubCode(login, { fetchImpl: fetchImpl(slashes(['feature/log'])) }), { code: 'GITHUB_NOT_FOUND' });

    const link = 'https://github.com/omar/work';
    const fails = (reply, code) => assert.rejects(readGithubCode(link, { fetchImpl: fetchImpl(reply) }), { code });
    await fails(() => new Response('{}', { status: 404 }), 'GITHUB_NOT_FOUND');
    await fails(() => new Response('{}', { status: 403 }), 'GITHUB_BUSY');
    await fails(() => Response.json({ tree: [{ type: 'blob', path: 'design.fig', size: 10 }] }), 'GITHUB_NO_CODE');
    await fails(() => Promise.reject(new Error('offline')), 'GITHUB_BUSY');
  });
});
