import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));

function exists(file) {
  return existsSync(join(root, file));
}

test('manifest points to real files', () => {
  const files = [
    manifest.background.service_worker,
    manifest.action.default_popup,
    ...manifest.content_scripts.flatMap((script) => script.js),
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
    'offscreen.html',
    'offscreen.js',
    'lib/store.js',
    'vendor/pdf-lib.esm.min.js',
  ];

  for (const file of files) {
    assert.ok(exists(file), `missing ${file}`);
  }
});

test('manifest keeps the permissions required by the native engine', () => {
  for (const permission of ['debugger', 'downloads', 'offscreen', 'scripting', 'storage', 'tabs']) {
    assert.ok(manifest.permissions.includes(permission), `missing permission: ${permission}`);
  }
  assert.ok(manifest.host_permissions.includes('*://*.scribd.com/*'));
  assert.ok(manifest.host_permissions.includes('*://*.scribdassets.com/*'));
});
