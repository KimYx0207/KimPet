const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { builtinModules, createRequire } = require('node:module');
const { fileURLToPath, pathToFileURL } = require('node:url');
const ts = require('typescript');

// Run after npm run build. This inspects emitted JavaScript and referenced files;
// it does not launch Electron or require a build before the unit-test gate.
function checkBuild(appRoot = path.resolve(__dirname, '..')) {
  appRoot = path.resolve(appRoot);
  const manifest = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
  assert.equal(typeof manifest.main, 'string', 'package.json must declare the Electron entry');
  assert.ok(Array.isArray(manifest.build?.files), 'package.json must declare build.files');
  const entry = path.resolve(appRoot, manifest.main);
  const compiledRoot = path.join(appRoot, 'dist-electron');
  const builtin = new Set(builtinModules.map(name => name.replace(/^node:/, '')));
  const runtimeDependencies = { ...manifest.dependencies, ...manifest.optionalDependencies };
  const modules = new Set();
  const resourceReferences = new Set();

  const relative = file => path.relative(appRoot, file).split(path.sep).join('/');
  function matches(pattern, file) {
    // These are the file/prefix forms used by this repository's packaging list.
    // Fail visibly if that list starts using a form this checker cannot assess.
    if (pattern === '**/*') return true;
    if (pattern.endsWith('/**/*') && !pattern.slice(0, -5).includes('*')) {
      return file.startsWith(pattern.slice(0, -4));
    }
    assert.ok(!/[?*\[\]{}]/.test(pattern), `Unsupported build.files pattern: ${pattern}`);
    return file === pattern;
  }
  function requirePackagedFile(file) {
    const name = relative(file);
    assert.ok(name && name !== '..' && !name.startsWith('../') && !path.isAbsolute(name), `Resource escaped app root: ${file}`);
    const rules = manifest.build.files;
    assert.ok(rules.every(rule => typeof rule === 'string'), 'FileSet objects need explicit coverage in the build checker');
    const included = rules.filter(rule => !rule.startsWith('!')).some(rule => matches(rule, name));
    const excluded = rules.filter(rule => rule.startsWith('!')).some(rule => matches(rule.slice(1), name));
    assert.ok(included && !excluded, `Runtime file is excluded from build.files: ${name}`);
    assert.ok(fs.statSync(file).isFile(), `Missing runtime file: ${name}`);
    assert.ok(fs.statSync(file).size > 0, `Empty runtime file: ${name}`);
  }

  function constantPath(node, modulePath) {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node) && node.text === '__dirname') return path.dirname(modulePath);
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return undefined;
    const method = node.expression.name.text;
    // app.getAppPath() is the application root both in development and app.asar.
    if (method === 'getAppPath' && node.arguments.length === 0) return appRoot;
    if (method !== 'join' && method !== 'resolve') return undefined;
    const args = node.arguments.map(argument => constantPath(argument, modulePath));
    if (args.some(argument => argument === undefined) || !args.some(argument => path.isAbsolute(argument))) return undefined;
    return method === 'join' ? path.join(...args) : path.resolve(...args);
  }

  function inspectModule(modulePath) {
    if (modules.has(modulePath)) return;
    modules.add(modulePath);
    requirePackagedFile(modulePath);
    const code = fs.readFileSync(modulePath, 'utf8');
    new vm.Script(code, { filename: modulePath }); // Parse emitted JS without executing main-process side effects.
    const ast = ts.createSourceFile(modulePath, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const resolve = createRequire(modulePath).resolve;
    const visit = node => {
      if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression) && node.expression.text === 'require'
          && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0])) {
          const specifier = node.arguments[0].text;
          if (specifier.startsWith('.') || path.isAbsolute(specifier)) {
            const dependency = resolve(specifier);
            assert.ok(path.relative(compiledRoot, dependency).split(path.sep)[0] !== '..', `Compiled import escaped dist-electron: ${specifier}`);
            if (dependency.endsWith('.json')) {
              requirePackagedFile(dependency);
              JSON.parse(fs.readFileSync(dependency, 'utf8'));
            } else {
              inspectModule(dependency);
            }
          } else if (specifier !== 'electron' && !builtin.has(specifier.replace(/^node:/, ''))) {
            const packageName = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
            assert.ok(Object.hasOwn(runtimeDependencies, packageName), `Runtime import is not a production dependency: ${specifier}`);
            resolve(specifier);
          }
        }
        if (ts.isPropertyAccessExpression(node.expression)
          && ['join', 'resolve'].includes(node.expression.name.text)) {
          const resource = constantPath(node, modulePath);
          if (resource && resource !== appRoot) {
            requirePackagedFile(resource);
            resourceReferences.add(resource);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }

  inspectModule(entry);
  const preload = path.join(path.dirname(entry), 'preload.js');
  const index = path.join(appRoot, 'dist', 'index.html');
  for (const expected of [preload, index, path.join(appRoot, 'assets', 'k-icon.png'), path.join(appRoot, 'assets', 'tray-icon.png')]) {
    assert.ok(resourceReferences.has(expected), `Emitted main code does not resolve expected resource: ${relative(expected)}`);
  }
  inspectModule(preload);
  for (const platform of ['win', 'mac']) requirePackagedFile(path.resolve(appRoot, manifest.build[platform].icon));

  const rendererAssets = new Set();
  const html = fs.readFileSync(index, 'utf8');
  for (const match of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g)) {
    const reference = match[1];
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference)) continue;
    const asset = fileURLToPath(new URL(reference, pathToFileURL(index)));
    requirePackagedFile(asset);
    rendererAssets.add(asset);
  }
  assert.ok(rendererAssets.size > 0, 'Built renderer HTML must reference its emitted assets');
  return { entry: relative(entry), modules: modules.size, nativeResources: resourceReferences.size, rendererAssets: rendererAssets.size };
}

module.exports = { checkBuild };
if (require.main === module) {
  try {
    console.log(`Build references verified: ${JSON.stringify(checkBuild())}`);
  } catch (error) {
    console.error(`Build reference check failed: ${error.message}`);
    process.exitCode = 1;
  }
}
