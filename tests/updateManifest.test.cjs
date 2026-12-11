const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { checkWindowsUpdateManifest } = require('../scripts/check-update-manifest.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kimpet-update-manifest-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const release = path.join(root, 'release');
  const resources = path.join(release, 'win-unpacked', 'resources');
  fs.mkdirSync(resources, { recursive: true });
  const publish = { provider: 'github', owner: 'KimYx0207', repo: 'KimPet' };
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.0.3', build: { directories: { output: 'release' }, publish } }));
  fs.writeFileSync(path.join(resources, 'app-update.yml'), JSON.stringify({ ...publish, updaterCacheDirName: 'kimpet-updater' }));
  const name = 'KimPet-1.0.3-Win-Setup.exe';
  const artifact = path.join(release, name);
  // These bytes test real file hashing; they are not a runnable Windows installer.
  const bytes = Buffer.from('test installer bytes\0\x01\x02');
  fs.writeFileSync(artifact, bytes);
  fs.writeFileSync(`${artifact}.blockmap`, 'test blockmap');
  const sha512 = crypto.createHash('sha512').update(bytes).digest('base64');
  const manifest = { version: '1.0.3', files: [{ url: name, sha512, size: bytes.length }], path: name, sha512 };
  const write = () => fs.writeFileSync(path.join(release, 'latest.yml'), JSON.stringify(manifest));
  write();
  return { root, release, resources, artifact, manifest, write };
}

test('Windows update gate reads the packaged feed and hashes the real artifact described by latest.yml', async (t) => {
  const f = fixture(t);
  const result = await checkWindowsUpdateManifest(f.root);
  assert.equal(result.version, '1.0.3');
  assert.equal(result.artifact, 'KimPet-1.0.3-Win-Setup.exe');
  assert.equal(result.sha512, f.manifest.sha512);
});

test('Windows update gate rejects missing metadata, mismatched versions and a portable target', async (t) => {
  const f = fixture(t);
  fs.unlinkSync(path.join(f.release, 'latest.yml'));
  await assert.rejects(() => checkWindowsUpdateManifest(f.root));
  f.manifest.version = '1.0.2';
  f.write();
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /version/);
  f.manifest.version = '1.0.3';
  f.manifest.files[0].url = 'KimPet-1.0.3-Win-Portable.exe';
  f.write();
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /Setup/);
});

test('Windows update gate catches changed installer bytes, size and compatibility checksum', async (t) => {
  const f = fixture(t);
  const bytes = fs.readFileSync(f.artifact);
  bytes[0] ^= 0xff;
  fs.writeFileSync(f.artifact, bytes);
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /SHA-512/);
  bytes[0] ^= 0xff;
  fs.writeFileSync(f.artifact, bytes);
  f.manifest.files[0].size += 1;
  f.write();
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /size/);
  f.manifest.files[0].size -= 1;
  f.manifest.sha512 = 'wrong';
  f.write();
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /compatibility/);
});

test('Windows update gate rejects a wrong packaged provider and a missing differential blockmap', async (t) => {
  const f = fixture(t);
  fs.unlinkSync(`${f.artifact}.blockmap`);
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /blockmap/);
  fs.writeFileSync(`${f.artifact}.blockmap`, 'test blockmap');
  fs.writeFileSync(path.join(f.resources, 'app-update.yml'), JSON.stringify({ provider: 'generic', url: 'https://example.invalid' }));
  await assert.rejects(() => checkWindowsUpdateManifest(f.root), /provider/);
});
