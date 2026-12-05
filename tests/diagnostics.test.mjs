import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classifyLoadFailure, describeLoadFailure } from '../lib/diagnostics.js';

test('explains why a document did not load', () => {
  const cases = [
    ['Just a moment...', '', '', 'bot-check'],
    ['', 'Verify you are human by completing the action below.', '', 'bot-check'],
    ['Access denied', '', '', 'denied'],
    ['Scribd', "Document Not Found\nSorry, we can't display this document.", '', 'not-found'],
    [
      'Scribd',
      '',
      'https://www.scribd.com/embeds/1/content?secret_password=x',
      'bad-password',
    ],
    ['Scribd', 'This document is private', '', 'private'],
    ['Log in', '', 'https://www.scribd.com/login', 'login'],
    ['Scribd', '', 'https://www.scribd.com/embeds/1/content', 'no-pages'],
  ];

  for (const [title, body, url, code] of cases) {
    const reason = classifyLoadFailure(title, body, url);
    assert.equal(reason.code, code, `${title} / ${body}`);
    assert.ok(reason.message.length > 20);
  }
});

test('failure details redact secret_password', () => {
  const text = describeLoadFailure(
    'Scribd',
    '',
    'https://www.scribd.com/embeds/1/content?secret_password=AbC123'
  );
  assert.match(text, /secret_password=REDACTED/);
  assert.doesNotMatch(text, /AbC123/);
});
