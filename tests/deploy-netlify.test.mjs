/**
 * deploy-radio-to-netlify.mjs: the checks that stand between a build and
 * radio.marshworks.dev, and the upload, with Keychain and Netlify faked.
 * Nothing here touches the network or the real Keychain.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addressProblems, filesHoldingToken, readToken, uploadDeploy, HOST, KEYCHAIN_SERVICE } from '../deploy-radio-to-netlify.mjs';
import { hostedFiles, SHELL_FILES } from '../hosted-build.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = 'nfp_test-token-never-printed';

/** The hosted files for the default build, gathered from a throwaway copy
    so this repo's dist/ (which may hold a branded build) is never read. */
async function defaultBuild(opts) {
  const dir = mkdtempSync(join(tmpdir(), 'rg-netlify-test-'));
  try {
    for (const f of [...SHELL_FILES, 'sw.js', 'feedback', 'licenses', 'privacy', 'twa/assetlinks.json', 'web']) cpSync(join(repo, f), join(dir, f), { recursive: true });
    mkdirSync(join(dir, 'dist'));
    cpSync(join(repo, 'RadioGridXL.html'), join(dir, 'dist', 'RadioGridXL.html'));
    return await hostedFiles(dir, opts);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const withHtml = (files, edit) => files.map((f) => (f.name === 'index.html' ? { ...f, data: edit(String(f.data)) } : f));

// ── The address check ─────────────────────────────────────────────────────
test(`the default build is a build for ${HOST}`, async () => {
  assert.deepEqual(addressProblems(await defaultBuild()), []);
});

test('a build whose QR opens marsh.city/radio is refused — unhappy path', async () => {
  const old = withHtml(await defaultBuild(), (html) => html.replace(/<svg class="feedback-qr"[\s\S]*?<\/svg>/, '<svg class="feedback-qr" id="feedback-qr" aria-label="QR code: opens marsh.city/radio/feedback on your phone"></svg>'));
  assert.match(addressProblems(old).join('\n'), /QR in the build doesn't open/);
});

test('a build that prints the old feedback address is refused — unhappy path', async () => {
  const old = withHtml(await defaultBuild(), (html) => html.replace('radio.<wbr>marshworks.dev/<wbr>feedback', 'marsh.city/<wbr>radio/<wbr>feedback'));
  assert.match(addressProblems(old).join('\n'), /prints the feedback address as marsh\.city\/radio\/feedback/);
});

test('the moved build made for marsh.city/radio is refused — unhappy path', async () => {
  const moved = withHtml(await defaultBuild(), (html) => html.replace('<meta charset="UTF-8">', '<meta charset="UTF-8">\n<meta name="radiogrid-moved" content="radio.marshworks.dev">'));
  assert.match(addressProblems(moved).join('\n'), /moved build/);
});

test('a build without the feedback page, or without index.html, is refused — unhappy path', async () => {
  const files = await defaultBuild();
  assert.match(addressProblems(files.filter((f) => f.name !== 'feedback/index.html')).join('\n'), /no feedback\/index\.html/);
  assert.match(addressProblems(files.filter((f) => f.name !== 'index.html')).join('\n'), /no index\.html/);
});

test('a build without the privacy page is refused — unhappy path', async () => {
  const files = await defaultBuild();
  assert.ok(files.some((f) => f.name === 'privacy/index.html'), 'the real build has it');
  assert.match(addressProblems(files.filter((f) => f.name !== 'privacy/index.html')).join('\n'), /no privacy\/index\.html/);
});

test('a build without the licenses page is refused — unhappy path', async () => {
  const files = await defaultBuild();
  assert.deepEqual(addressProblems(files), [], 'the real build has it');
  assert.match(addressProblems(files.filter((f) => f.name !== 'licenses/index.html')).join('\n'), /no licenses\/index\.html/);
});

// ── The token ─────────────────────────────────────────────────────────────
test('the token is read from the Keychain item by name, from stdout, never as an argument', () => {
  let call;
  const token = readToken((cmd, args, opts) => { call = { cmd, args, opts }; return `${TOKEN}\n`; });
  assert.equal(token, TOKEN);
  assert.equal(call.cmd, 'security');
  assert.deepEqual(call.args, ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w']);
  assert.ok(!call.args.includes(TOKEN));
});

test('a missing or empty Keychain item stops with a plain message — unhappy path', () => {
  const missing = () => { const e = new Error('security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain.'); e.status = 44; throw e; };
  assert.throws(() => readToken(missing), (err) => err.message.startsWith(`no Keychain item "${KEYCHAIN_SERVICE}"`) && err.message.includes('security add-generic-password'));
  assert.throws(() => readToken(() => '  \n'), /is empty/);
});

/** A stand-in for execFileSync that fails the way security does, with its exit code. */
const securityExits = (status) => () => { const e = new Error('security: some keychain error'); if (status !== undefined) e.status = status; throw e; };

test('a locked keychain says locked and how to unlock it, not that the item is missing — unhappy path', () => {
  assert.throws(() => readToken(securityExits(36)), (err) =>
    err.message.startsWith('the login keychain is locked') && err.message.includes('security unlock-keychain') && !err.message.includes('no Keychain item'));
});

test('a cancelled Keychain prompt, or any other failure, is named for what it is — unhappy path', () => {
  assert.throws(() => readToken(securityExits(128)), /was cancelled\. Run it again and click Allow/);
  assert.throws(() => readToken(securityExits(51)), (err) => err.message.includes('(security exited 51)') && !err.message.includes('no Keychain item'));
  assert.throws(() => readToken(securityExits()), /security exited without a code/);
});

test('a file holding the token is caught before upload; the real build holds none — unhappy path', async () => {
  const files = await defaultBuild();
  assert.deepEqual(filesHoldingToken(files, TOKEN), []);
  const leaked = files.map((f) => (f.name === 'sw.js' ? { ...f, data: `${f.data}\n// ${TOKEN}` } : f));
  assert.deepEqual(filesHoldingToken(leaked, TOKEN), ['sw.js']);
});

// ── The upload ────────────────────────────────────────────────────────────
function fakeNetlify(replies) {
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    calls.push({ url, ...opts });
    const r = replies.shift();
    return { ok: r.status < 300, status: r.status, json: async () => r.body };
  };
  return { calls, fetchFn };
}
const quiet = { wait: async () => {}, log: () => {} };

test('the zip goes to the site as one deploy with the token in the header only, then waits for ready', async () => {
  const { calls, fetchFn } = fakeNetlify([
    { status: 200, body: { id: 'd1', state: 'uploaded' } },
    { status: 200, body: { id: 'd1', state: 'processing' } },
    { status: 200, body: { id: 'd1', state: 'ready' } },
  ]);
  const zip = Buffer.from('PK fake');
  const deploy = await uploadDeploy(zip, TOKEN, { fetchFn, ...quiet });
  assert.equal(deploy.state, 'ready');
  assert.equal(calls[0].url, `https://api.netlify.com/api/v1/sites/${HOST}/deploys`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Content-Type'], 'application/zip');
  assert.equal(calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[0].body, zip);
  assert.equal(calls[2].url, 'https://api.netlify.com/api/v1/deploys/d1');
  for (const c of calls) assert.ok(!c.url.includes(TOKEN), 'token never in a URL');
  for (const c of calls) assert.ok(c.signal instanceof AbortSignal, `${c.url} has a timeout, so a hung connection can't stall the deploy`);
});

test('a refused upload or a failed deploy stops with a reason, never the token — unhappy path', async () => {
  const bad = fakeNetlify([{ status: 401, body: {} }]);
  await assert.rejects(uploadDeploy(Buffer.from(''), TOKEN, { fetchFn: bad.fetchFn, ...quiet }), (err) => /HTTP 401.*wrong or expired/.test(err.message) && !err.message.includes(TOKEN));
  const failed = fakeNetlify([{ status: 200, body: { id: 'd2', state: 'error', error_message: 'bad zip' } }]);
  await assert.rejects(uploadDeploy(Buffer.from(''), TOKEN, { fetchFn: failed.fetchFn, ...quiet }), /failed the deploy: bad zip/);
});

test('a deploy that never goes live gives up after two minutes — unhappy path', async () => {
  const stuck = { fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ id: 'd3', state: 'processing' }) }) };
  await assert.rejects(uploadDeploy(Buffer.from(''), TOKEN, { ...stuck, ...quiet }), /still "processing" after 2 minutes/);
});

// ── Dot paths on Netlify ──────────────────────────────────────────────────
import { forNetlify } from '../deploy-radio-to-netlify.mjs';

test('dot paths are uploaded without the dot and served at their real path by a 200 rewrite', async () => {
  const out = forNetlify(await defaultBuild());
  assert.ok(!out.some((f) => /(^|\/)\./.test(f.name)), 'no path Netlify would drop');
  assert.ok(out.some((f) => f.name === 'well-known/assetlinks.json'));
  const redirects = String(out.find((f) => f.name === '_redirects').data);
  assert.equal(redirects, '/.well-known/assetlinks.json  /well-known/assetlinks.json  200\n');
  assert.ok(out.some((f) => f.name === 'index.html'), 'every other file passes through as it was');
});

test('a build with no dot paths gets no _redirects, and an existing _redirects stops the deploy — unhappy path', () => {
  const plain = [{ name: 'index.html', data: 'x' }];
  assert.deepEqual(forNetlify(plain), plain);
  assert.throws(() => forNetlify([...plain, { name: '_redirects', data: '' }, { name: '.well-known/a.json', data: '{}' }]), /already has a _redirects/);
});

// ── Search engines: robots.txt and sitemap.xml ────────────────────────────
test(`robots.txt and sitemap.xml ship at the root of ${HOST}, and name only its pages`, async () => {
  const files = await defaultBuild();
  const get = (name) => files.find((f) => f.name === name);
  const robots = get('robots.txt');
  assert.ok(robots, 'robots.txt ships');
  assert.ok(String(robots.data).split('\n').includes(`Sitemap: https://${HOST}/sitemap.xml`), 'robots.txt names the sitemap');
  assert.doesNotMatch(String(robots.data), /^Disallow: \/\s*$/m, 'nothing is shut out');
  const sitemap = get('sitemap.xml');
  assert.ok(sitemap, 'sitemap.xml ships');
  const locs = [...String(sitemap.data).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.includes(`https://${HOST}/`), 'the radio itself is listed');
  for (const loc of locs) {
    const url = new URL(loc);
    assert.equal(url.host, HOST, `${loc} is on ${HOST}`);
    const file = url.pathname === '/' ? 'index.html' : `${url.pathname.slice(1)}index.html`;
    assert.ok(get(file), `${loc} is a page this deploy ships (${file})`);
  }
});

test('the moved build carries no robots.txt or sitemap.xml — unhappy path', async () => {
  const moved = await defaultBuild({ moved: true });
  assert.deepEqual(moved.filter((f) => ['robots.txt', 'sitemap.xml'].includes(f.name)), []);
});
