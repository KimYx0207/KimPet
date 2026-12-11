const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  MAX_CUSTOM_AVATAR_BYTES,
  selectCaptureSource,
  readCustomAvatarDataUrl,
  removeCustomAvatar,
  importCustomAvatar,
} = require('../electron/mediaAssets.ts');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGt8AAAAASUVORK5CYII=', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const UUID_AVATAR = /^custom-avatar-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp|gif)$/;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kimpet-media-assets-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const userData = path.join(root, 'app data');
  fs.mkdirSync(userData);
  const oldName = 'custom-avatar.png';
  const oldPath = path.join(userData, oldName);
  fs.writeFileSync(oldPath, PNG);
  return { root, userData, oldName, oldPath };
}

test('capture defaults to a screen only before the user has selected a source', () => {
  const window = { id: 'window:1:0', name: 'A window' };
  const screen = { id: 'screen:0:0', name: 'A screen' };
  assert.equal(selectCaptureSource([window, screen], null), screen);
  assert.equal(selectCaptureSource([window], null), window);
  assert.equal(selectCaptureSource([], null), undefined);
});

test('capture keeps the exact selected source and never replaces a missing selection', () => {
  const screen = { id: 'screen:0:0' };
  const window = { id: 'window:1:0' };
  assert.equal(selectCaptureSource([screen, window], window.id), window);
  assert.equal(selectCaptureSource([screen, window], 'window:closed:0'), undefined);
  assert.equal(selectCaptureSource([screen, window], ''), undefined);
  assert.equal(selectCaptureSource([], window.id), undefined);
});

test('an asynchronous image decoder finishes before import writes or exposes a new avatar', async (t) => {
  const { userData, oldName, oldPath } = fixture(t);
  let resolveValidation;
  const pending = importCustomAvatar(userData, oldPath, () => new Promise(resolve => { resolveValidation = resolve; }));
  assert.deepEqual(fs.readdirSync(userData), [oldName]);
  resolveValidation(true);
  const next = await pending;
  assert.deepEqual(fs.readFileSync(path.join(userData, next.fileName)), PNG);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
});

test('asynchronous decoder rejection preserves the old avatar and invalidates stored previews', async (t) => {
  const { userData, oldName, oldPath } = fixture(t);
  await assert.rejects(() => importCustomAvatar(userData, oldPath, async () => false), /无法解码/);
  await assert.rejects(() => importCustomAvatar(userData, oldPath, async () => { throw new Error('async decoder failed'); }), /async decoder failed/);
  assert.deepEqual(fs.readdirSync(userData), [oldName]);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName, async bytes => bytes.equals(PNG)), `data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName, async () => false), null);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName, async () => { throw new Error('async decoder failed'); }), null);
});

test('avatar import validates the original bytes and writes a unique file without replacing the old one', async (t) => {
  const { root, userData, oldPath } = fixture(t);
  const source = path.join(root, 'selected.PNG');
  fs.writeFileSync(source, PNG);
  let validations = 0;
  const imported = await importCustomAvatar(userData, source, bytes => {
    validations += 1;
    assert.deepEqual(bytes, PNG);
    return true;
  });
  assert.equal(validations, 1);
  assert.match(imported.fileName, UUID_AVATAR);
  assert.ok(imported.fileName.endsWith('.png'));
  assert.deepEqual(fs.readFileSync(path.join(userData, imported.fileName)), PNG);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
  assert.equal(imported.dataUrl, `data:image/png;base64,${PNG.toString('base64')}`);
});

test('GIF import preserves every original byte and successive imports remain separate until committed', async (t) => {
  const { root, userData, oldPath } = fixture(t);
  const source = path.join(root, 'animated.gif');
  fs.writeFileSync(source, GIF);
  const first = await importCustomAvatar(userData, source, () => true);
  const second = await importCustomAvatar(userData, source, () => true);
  assert.notEqual(first.fileName, second.fileName);
  for (const avatar of [first, second]) {
    assert.deepEqual(fs.readFileSync(path.join(userData, avatar.fileName)), GIF);
    assert.equal(avatar.dataUrl, `data:image/gif;base64,${GIF.toString('base64')}`);
  }
  assert.deepEqual(fs.readFileSync(source), GIF);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
});

test('importing the currently stored avatar succeeds without deleting its source', async (t) => {
  const { userData, oldName, oldPath } = fixture(t);
  const next = await importCustomAvatar(userData, oldPath, bytes => bytes.equals(PNG));
  assert.notEqual(next.fileName, oldName);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
  assert.deepEqual(fs.readFileSync(path.join(userData, next.fileName)), PNG);
  // The caller can commit its config first, and remove only the previous file afterward.
  assert.equal(removeCustomAvatar(userData, oldName), true);
  assert.equal(fs.existsSync(oldPath), false);
  assert.equal(await readCustomAvatarDataUrl(userData, next.fileName), next.dataUrl);
});

test('the caller can roll back an uncommitted new avatar without touching the previous file', async (t) => {
  const { userData, oldName, oldPath } = fixture(t);
  const next = await importCustomAvatar(userData, oldPath, () => true);
  assert.equal(removeCustomAvatar(userData, next.fileName), true);
  assert.deepEqual(fs.readdirSync(userData), [oldName]);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
});

test('a rejected or throwing image decoder leaves the current avatar and directory unchanged', async (t) => {
  const { root, userData, oldName, oldPath } = fixture(t);
  const source = path.join(root, 'broken.png');
  fs.writeFileSync(source, 'not an image');
  await assert.rejects(() => importCustomAvatar(userData, source, () => false));
  await assert.rejects(() => importCustomAvatar(userData, source, () => { throw new Error('decoder failed'); }));
  assert.deepEqual(fs.readdirSync(userData), [oldName]);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
});

test('unsupported extensions, missing files, empty files, directories and oversized sources cannot be imported', async (t) => {
  const { root, userData, oldName, oldPath } = fixture(t);
  const unsupported = path.join(root, 'selected.svg');
  const empty = path.join(root, 'empty.png');
  const folder = path.join(root, 'folder.png');
  const oversized = path.join(root, 'large.png');
  fs.writeFileSync(unsupported, PNG);
  fs.writeFileSync(empty, '');
  fs.mkdirSync(folder);
  fs.writeFileSync(oversized, '');
  fs.truncateSync(oversized, MAX_CUSTOM_AVATAR_BYTES + 1);
  let validations = 0;
  for (const source of [unsupported, path.join(root, 'missing.png'), empty, folder, oversized]) {
    await assert.rejects(() => importCustomAvatar(userData, source, () => { validations += 1; return true; }));
  }
  assert.equal(validations, 0);
  assert.deepEqual(fs.readdirSync(userData), [oldName]);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
});

test('the 8 MiB limit includes a file of exactly that size', async (t) => {
  const { root, userData } = fixture(t);
  assert.equal(MAX_CUSTOM_AVATAR_BYTES, 8 * 1024 * 1024);
  const source = path.join(root, 'boundary.png');
  fs.writeFileSync(source, PNG);
  fs.truncateSync(source, MAX_CUSTOM_AVATAR_BYTES);
  const imported = await importCustomAvatar(userData, source, bytes => bytes.length === MAX_CUSTOM_AVATAR_BYTES);
  assert.equal(fs.statSync(path.join(userData, imported.fileName)).size, MAX_CUSTOM_AVATAR_BYTES);
});

test('a failed partial write cleans up only the new file and retains the old avatar', async (t) => {
  const { root, userData, oldName, oldPath } = fixture(t);
  const source = path.join(root, 'selected.png');
  fs.writeFileSync(source, PNG);
  const originalWrite = fs.writeFileSync;
  try {
    fs.writeFileSync = (target, bytes, ...options) => {
      originalWrite(target, bytes.subarray(0, 1), ...options);
      throw new Error('simulated disk full');
    };
    await assert.rejects(() => importCustomAvatar(userData, source, () => true), /simulated disk full/);
  } finally {
    fs.writeFileSync = originalWrite;
  }
  assert.deepEqual(fs.readdirSync(userData), [oldName]);
  assert.deepEqual(fs.readFileSync(oldPath), PNG);
  assert.deepEqual(fs.readFileSync(source), PNG);
});

test('read accepts owned legacy and UUID names and returns null for invalid or undecodable content', async (t) => {
  const { userData, oldName } = fixture(t);
  const uuidName = 'custom-avatar-12345678-1234-1234-1234-123456789abc.gif';
  fs.writeFileSync(path.join(userData, uuidName), GIF);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName, bytes => bytes.equals(PNG)), `data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(await readCustomAvatarDataUrl(userData, uuidName), `data:image/gif;base64,${GIF.toString('base64')}`);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName, () => false), null);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName, () => { throw new Error('decoder failed'); }), null);
  assert.equal(await readCustomAvatarDataUrl(userData, 'custom-avatar.webp'), null);
  fs.writeFileSync(path.join(userData, oldName), '');
  assert.equal(await readCustomAvatarDataUrl(userData, oldName), null);
  fs.truncateSync(path.join(userData, oldName), MAX_CUSTOM_AVATAR_BYTES + 1);
  assert.equal(await readCustomAvatarDataUrl(userData, oldName), null);
});

test('read and removal reject path traversal and filenames outside the reserved avatar namespace', async (t) => {
  const { root, userData, oldName, oldPath } = fixture(t);
  const outside = path.join(root, 'personal.png');
  const personal = path.join(userData, 'personal.png');
  const lookalike = path.join(userData, 'custom-avatar-not-a-uuid.png');
  for (const file of [outside, personal, lookalike]) fs.writeFileSync(file, PNG);
  for (const name of ['', undefined, '../personal.png', '..\\personal.png', outside, 'personal.png', 'custom-avatar-not-a-uuid.png', 'custom-avatar.svg', 'custom-avatar.png/../personal.png']) {
    assert.equal(await readCustomAvatarDataUrl(userData, name), null);
    assert.equal(removeCustomAvatar(userData, name), false);
  }
  for (const file of [outside, personal, lookalike, oldPath]) assert.deepEqual(fs.readFileSync(file), PNG);
  assert.equal(removeCustomAvatar(userData, oldName), true);
  assert.equal(removeCustomAvatar(userData, oldName), false);
  for (const file of [outside, personal, lookalike]) assert.equal(fs.existsSync(file), true);
});

test('owned-looking directories are not read or removed', async (t) => {
  const { userData } = fixture(t);
  const directoryName = 'custom-avatar.webp';
  fs.mkdirSync(path.join(userData, directoryName));
  assert.equal(await readCustomAvatarDataUrl(userData, directoryName), null);
  assert.equal(removeCustomAvatar(userData, directoryName), false);
  assert.equal(fs.statSync(path.join(userData, directoryName)).isDirectory(), true);
});

test('owned-looking symlinks are not read or removed', async (t) => {
  const { root, userData } = fixture(t);
  const outside = path.join(root, 'personal.gif');
  fs.writeFileSync(outside, GIF);
  const symlinkName = 'custom-avatar.gif';
  try {
    fs.symlinkSync(outside, path.join(userData, symlinkName), 'file');
  } catch (error) {
    if (process.platform === 'win32' && error.code === 'EPERM') {
      t.skip('This Windows runner does not grant permission to create a symlink.');
      return;
    }
    throw error;
  }
  assert.equal(await readCustomAvatarDataUrl(userData, symlinkName), null);
  assert.equal(removeCustomAvatar(userData, symlinkName), false);
  assert.deepEqual(fs.readFileSync(outside), GIF);
  assert.equal(fs.lstatSync(path.join(userData, symlinkName)).isSymbolicLink(), true);
});
