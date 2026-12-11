const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const yaml = require('js-yaml');

function loadYaml(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size <= 0 || stat.size > 1024 * 1024) throw new Error(`Invalid update metadata: ${file}`);
  return yaml.load(fs.readFileSync(file, 'utf8'));
}

function assertOfficialProvider(config) {
  if (config?.provider !== 'github' || config.owner !== 'KimYx0207' || config.repo !== 'KimPet') {
    throw new Error('The packaged update provider must be github:KimYx0207/KimPet');
  }
  if (config.token || config.private || config.host) throw new Error('The public update feed must not contain a credential or alternate host');
}

async function checkWindowsUpdateManifest(root = path.resolve(__dirname, '..')) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) throw new Error('A stable package version is required for latest.yml');
  const release = path.resolve(root, pkg.build?.directories?.output ?? 'release');
  assertOfficialProvider(pkg.build?.publish);
  assertOfficialProvider(loadYaml(path.join(release, 'win-unpacked', 'resources', 'app-update.yml')));
  const manifest = loadYaml(path.join(release, 'latest.yml'));
  if (manifest?.version !== pkg.version) throw new Error('latest.yml version does not match package.json');
  const expected = `KimPet-${pkg.version}-Win-Setup.exe`;
  if (!Array.isArray(manifest.files) || manifest.files.length !== 1 || manifest.files[0]?.url !== expected) {
    throw new Error(`latest.yml must name only the NSIS installer ${expected}`);
  }
  const file = manifest.files[0];
  const artifact = path.join(release, expected);
  const stat = fs.lstatSync(artifact);
  if (!stat.isFile() || stat.size <= 0 || file.size !== stat.size) throw new Error('Update artifact size does not match latest.yml');
  const hash = crypto.createHash('sha512');
  for await (const bytes of fs.createReadStream(artifact)) hash.update(bytes);
  const sha512 = hash.digest('base64');
  if (file.sha512 !== sha512) throw new Error('Update artifact SHA-512 does not match latest.yml');
  if ((manifest.path !== undefined && manifest.path !== expected) || (manifest.sha512 !== undefined && manifest.sha512 !== sha512)) {
    throw new Error('latest.yml compatibility fields disagree with the verified installer');
  }
  const blockmap = fs.lstatSync(`${artifact}.blockmap`);
  if (!blockmap.isFile() || blockmap.size <= 0) throw new Error('The NSIS differential blockmap is missing or empty');
  return { version: pkg.version, artifact: expected, sha512 };
}

module.exports = { checkWindowsUpdateManifest };

if (require.main === module) {
  checkWindowsUpdateManifest().then(result => {
    console.log(`Verified Windows update feed, installer size/SHA-512 and blockmap: ${result.artifact}`);
  }).catch(error => {
    console.error(`Windows update metadata verification failed: ${error.message}`);
    process.exitCode = 1;
  });
}
