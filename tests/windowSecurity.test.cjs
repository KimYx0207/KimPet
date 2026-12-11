const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isAppPage, isTrustedSender } = require('../electron/windowSecurity.ts');
const root = path.resolve('test application');
const page = pathToFileURL(path.join(root, 'dist/index.html')).href;

test('native privileges belong only to the local app entry, not arbitrary files or matching host prefixes', () => {
  assert.equal(isAppPage(`${page}?settings=1`, root, false), true);
  assert.equal(isAppPage(pathToFileURL(path.join(root, 'secrets.html')).href, root, false), false);
  assert.equal(isAppPage('https://localhost:5173.attacker.example/', root, true), false);
  assert.equal(isAppPage('http://localhost:5173/?settings=1', root, true), true);
  assert.equal(isAppPage('http://localhost:5173/', root, false), false);
  assert.equal(isAppPage('not a URL', root, false), false);
  assert.equal(isAppPage('http://127.0.0.1:4173/?view=settings', root, true, 'http://127.0.0.1:4173'), true);
  assert.equal(isAppPage('http://127.0.0.1:4173/', root, false, 'http://127.0.0.1:4173'), false);
});

test('IPC rejects unknown windows and child frames even when their URL looks local', () => {
  const frame = { url: page };
  const sender = { id: 7, mainFrame: frame };
  assert.equal(isTrustedSender({ sender, senderFrame: frame }, [7], root, false), true);
  assert.equal(isTrustedSender({ sender, senderFrame: frame }, [8], root, false), false);
  assert.equal(isTrustedSender({ sender, senderFrame: { url: page } }, [7], root, false), false);
  assert.equal(isTrustedSender({ sender, senderFrame: null }, [7], root, false), false);
});
