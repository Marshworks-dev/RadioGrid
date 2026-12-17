/**
 * The terms of use are a static page like the privacy policy, and say who is
 * responsible, how to reach them and when they were last re-read. Both policy
 * pages carry a "Last reviewed" date that is a real day, not one still to
 * come, and each links the other so a reader of one finds both. That the
 * hosted build publishes the page is held in deploy-netlify.test.mjs, and
 * that sw.js never caches it in sw.test.mjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { PRIVACY_PAGE, TERMS_PAGE } from '../hosted-build.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf-8');
const page = read(TERMS_PAGE);
const text = new JSDOM(page).window.document.body.textContent.replace(/\s+/g, ' ');

/** Why a page's "Last reviewed" line is no good, or null when it's fine. */
function reviewProblem(html, now = new Date()) {
  const dates = [...html.matchAll(/Last reviewed:\s*([^<\n]*)/g)].map((m) => m[1].trim());
  if (dates.length !== 1) return `expected one "Last reviewed" line, found ${dates.length}`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dates[0])) return `"${dates[0]}" isn't YYYY-MM-DD`;
  const day = new Date(`${dates[0]}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== dates[0]) return `${dates[0]} isn't a real day`;
  if (day > now) return `${dates[0]} is still to come`;
  return null;
}

test('the terms page is static: no scripts, no forms, nothing loaded from elsewhere', () => {
  assert.doesNotMatch(page, /<script|<form|<iframe|<img|<link\b/i);
  assert.match(page, /http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"/);
  assert.doesNotMatch(page, /\bsrc="/i, 'nothing loaded by address');
});

test('the terms name who is responsible and the same contact as the feedback page', () => {
  assert.match(text, /made by MarshWorks LLC/);
  const feedbackAddress = read('feedback/index.html').match(/mailto:([^?"]+)/)[1];
  assert.match(page, new RegExp(`href="mailto:${feedbackAddress.replaceAll('.', '\\.')}"`));
});

test('the terms say the license the repo ships under', () => {
  assert.match(read('LICENSE'), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
  assert.match(text, /GNU General Public License, version 3/);
  assert.match(page, /href="\.\.\/licenses\/"/, 'and link the licenses page');
});

test('the terms and the privacy policy link each other', () => {
  assert.match(page, /href="\.\.\/privacy\/"/);
  assert.match(read(PRIVACY_PAGE), /href="\.\.\/terms\/"/);
});

test('the licenses page, which settings names, and the feedback page link both policies', () => {
  for (const path of ['licenses/index.html', 'feedback/index.html']) {
    assert.match(read(path), /href="\.\.\/privacy\/"/, `${path} links the privacy policy`);
    assert.match(read(path), /href="\.\.\/terms\/"/, `${path} links the terms`);
  }
  assert.match(read('src/shell.html'), /licenses, privacy and terms: radio\.marshworks\.dev<wbr>\/licenses/, 'settings says where to find them');
});

test('both policy pages carry a real, past "Last reviewed" date', () => {
  for (const path of [PRIVACY_PAGE, TERMS_PAGE]) assert.equal(reviewProblem(read(path)), null, path);
});

test('a missing, malformed, impossible or future review date is caught — unhappy path', () => {
  const now = new Date('2026-12-16T12:00:00Z');
  assert.match(reviewProblem('<p>Effective November 25, 2026</p>', now), /found 0/);
  assert.match(reviewProblem('<p>Last reviewed: December 16, 2026</p>', now), /isn't YYYY-MM-DD/);
  assert.match(reviewProblem('<p>Last reviewed: 2026-02-31</p>', now), /isn't a real day/);
  assert.match(reviewProblem('<p>Last reviewed: 2062-12-16</p>', now), /still to come/);
  assert.equal(reviewProblem('<p>Last reviewed: 2026-12-16</p>', now), null);
});

test('.marshworks.json points at the two policy pages the build ships', () => {
  const { policies } = JSON.parse(read('.marshworks.json'));
  assert.deepEqual(policies, { privacy: PRIVACY_PAGE, terms: TERMS_PAGE });
});
