// Run after `npm run build`: electron scripts/ui-smoke.cjs
// Linux CI needs a display, for example: xvfb-run -a electron scripts/ui-smoke.cjs
// This exercises the emitted React DOM in Electron with a mock IPC bridge. It
// does not exercise microphones, cameras, desktop capture or an AI service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, ipcMain, nativeImage, session } = require('electron');
const imageSamples = require('./ui-smoke-images.cjs');

const appRoot = path.resolve(__dirname, '..');
const indexFile = path.join(appRoot, 'dist', 'index.html');
const configModule = path.join(appRoot, 'dist-electron', 'shared', 'config.js');
const imageValidationModule = path.join(appRoot, 'dist-electron', 'electron', 'imageValidation.js');
const passed = [];
const errors = [];
const imageDecoding = [];
let win;
let activeCase = 'startup';
let activeStage = 'initializing';
let finished = false;
let temporaryData;
const startedAt = Date.now();

function trace(message) {
  console.log(`[UI smoke +${Date.now() - startedAt}ms] ${message}`);
}

function diagnosticState() {
  if (!win || win.isDestroyed()) return { stage: activeStage, window: 'not available', rendererErrors: errors };
  const contents = win.webContents;
  return {
    stage: activeStage, url: contents.getURL(), loading: contents.isLoading(),
    mainFrameLoading: contents.isLoadingMainFrame(), debuggerAttached: contents.debugger.isAttached(),
    rendererErrors: errors,
  };
}

async function bounded(label, operation, timeoutMs = 5000) {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function stage(label, operation, timeoutMs = 5000) {
  activeStage = label;
  trace(`START ${label}`);
  const result = await bounded(label, operation, timeoutMs);
  assertNoErrors();
  trace(`DONE ${label}`);
  return result;
}

const cdp = (method, params) => bounded(`CDP ${method}`, () => win.webContents.debugger.sendCommand(method, params));

// Isolate Chromium storage from the installed app and from a developer profile.
temporaryData = fs.mkdtempSync(path.join(os.tmpdir(), 'kimpet-ui-smoke-'));
app.setPath('userData', temporaryData);
app.disableHardwareAcceleration();
const watchdog = setTimeout(() => {
  fail(new Error('overall 60-second timeout'));
}, 60000);

function assertNoErrors() {
  assert.deepEqual(errors, [], 'renderer exception, preload failure, or unexpected external access');
}

async function evaluate(fn, ...args) {
  assertNoErrors();
  return bounded(`Renderer evaluation during ${activeCase}`, () => win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true));
}

async function until(label, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    assertNoErrors();
    if (await predicate()) return;
    await delay(25);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function click(selector) {
  await evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!(element instanceof HTMLElement) || element.matches(':disabled')) throw new Error(`Unavailable control: ${selector}`);
    element.scrollIntoView({ block: 'nearest' });
    element.click();
  }, selector);
}

async function focus(selector) {
  await evaluate((selector) => {
    const element = document.querySelector(selector);
    if (!(element instanceof HTMLElement)) throw new Error(`Missing focus target: ${selector}`);
    element.scrollIntoView({ block: 'nearest' });
    element.focus();
  }, selector);
  await until(`focus ${selector}`, () => evaluate((selector) => document.activeElement === document.querySelector(selector), selector));
}

async function fill(selector, value) {
  await focus(selector);
  await evaluate((selector) => document.querySelector(selector).select(), selector);
  // CDP input reaches Chromium's editing pipeline and React's real input listener.
  await cdp('Input.insertText', { text: value });
  await until(`input ${selector}`, () => evaluate((selector, value) => document.querySelector(selector)?.value === value, selector, value));
}

async function press(key) {
  const codes = { Enter: 13, ArrowRight: 39, ArrowLeft: 37, Home: 36, End: 35 };
  const event = { key, code: key, windowsVirtualKeyCode: codes[key] };
  assert.ok(event.windowsVirtualKeyCode, `Unsupported test key: ${key}`);
  await cdp('Input.dispatchKeyEvent', { ...event, type: 'keyDown', ...(key === 'Enter' ? { text: '\r' } : {}) });
  await cdp('Input.dispatchKeyEvent', { ...event, type: 'keyUp' });
}

async function scenario(name, run) {
  activeCase = name;
  activeStage = `scenario ${passed.length + 1}`;
  trace(`START scenario ${passed.length + 1}: ${name}`);
  await run();
  assertNoErrors();
  passed.push(name);
  console.log(`[UI smoke ${passed.length}/11] PASS ${name}`);
}

async function checkImageDecoders(validateAvatarImage) {
  for (const sample of imageSamples) {
    const bytes = Buffer.from(sample.base64, 'base64');
    let nativeDecoded = false;
    let nativeError;
    try {
      nativeDecoded = !nativeImage.createFromBuffer(bytes).isEmpty();
    } catch (error) {
      nativeError = error instanceof Error ? error.message : String(error);
    }
    // Electron 43's nativeImage buffer decoder only handles PNG/JPEG. Observe
    // its result, but gate avatar compatibility on the actual production decoder.
    const productionDecoded = await bounded(`${sample.format} production image decode`, () => validateAvatarImage(bytes, script => win.webContents.executeJavaScript(script)));
    assert.equal(productionDecoded, true, `${sample.format} production avatar validation`);
    const chromium = await evaluate(async (sample) => {
      const image = new Image();
      let timer;
      try {
        image.src = `data:${sample.mime};base64,${sample.base64}`;
        await Promise.race([
          image.decode(),
          new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`${sample.format} decode timed out`)), 3000); }),
        ]);
        return { width: image.naturalWidth, height: image.naturalHeight };
      } finally {
        clearTimeout(timer);
      }
    }, sample);
    assert.deepEqual(chromium, { width: sample.width, height: sample.height }, `${sample.format} Chromium decode`);
    const result = { format: sample.format, nativeImage: nativeDecoded, ...(nativeError ? { nativeError } : {}), productionDecoder: productionDecoded, chromium: true, width: chromium.width, height: chromium.height };
    imageDecoding.push(result);
    console.log(`[Image smoke] PASS ${JSON.stringify(result)}`);
  }
  const malformed = await bounded('malformed production image decode', () => validateAvatarImage(Buffer.from('GIF89a', 'ascii'), script => win.webContents.executeJavaScript(script)));
  assert.equal(malformed, false, 'a truncated GIF header is not a decodable avatar');
  imageDecoding.push({ format: 'malformed GIF header', productionDecoder: false });
  console.log('[Image smoke] PASS production decoder rejected malformed image bytes');
}

async function run() {
  trace(`START Electron ${process.versions.electron} / Chromium ${process.versions.chrome}`);
  assert.ok(fs.existsSync(indexFile) && fs.existsSync(configModule) && fs.existsSync(imageValidationModule), 'Run npm run build before the UI smoke test');
  const { createDefaultConfig, normalizeConfig } = require(configModule);
  const { validateAvatarImage } = require(imageValidationModule);
  const mock = {
    config: createDefaultConfig('ui-smoke-fake-key'), saves: [], fail: false, hold: false, release: null,
    sources: [{ id: 'screen:1', name: '测试显示器' }, { id: 'window:2', name: '测试文档窗口' }],
    selected: '',
    updateStatus: { phase: 'idle', currentVersion: '1.0.2', mode: 'windows-installer', canInstall: true, message: '界面验收不访问更新服务' },
    updateActions: [], allowUpdateActions: false, releaseUpdate: null,
    contextMenus: 0, dragStarts: 0, topInteractive: false,
  };
  function broadcast(patch) {
    mock.config = normalizeConfig({ ...mock.config, ...patch });
    win.webContents.send('ui-smoke:config', structuredClone(mock.config));
  }
  function updateStatus(patch) {
    mock.updateStatus = { ...mock.updateStatus, ...patch };
    win.webContents.send('ui-smoke:update', structuredClone(mock.updateStatus));
  }

  await stage('app.whenReady', () => app.whenReady(), 10000);
  const testSession = session.fromPartition(`ui-smoke-${process.pid}`, { cache: false });
  testSession.setPermissionCheckHandler(() => false);
  testSession.setPermissionRequestHandler((_contents, permission, callback) => {
    errors.push(`Unexpected permission request: ${permission}`);
    callback(false);
  });
  testSession.webRequest.onBeforeRequest((details, callback) => {
    const external = /^(?:https?|wss?):/i.test(details.url);
    if (external) errors.push(`Unexpected network request: ${details.url.split('?')[0]}`);
    callback({ cancel: external });
  });

  win = new BrowserWindow({
    width: 476, height: 620, useContentSize: true, frame: false, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'ui-smoke-preload.cjs'), session: testSession,
      contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false,
    },
  });
  trace('BrowserWindow created (hidden 476x620)');
  win.webContents.setZoomFactor(1);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('preload-error', (_event, file, error) => {
    errors.push(`Preload ${file}: ${error.message}`);
    trace(`Preload failed: ${error.message}`);
  });
  win.webContents.on('render-process-gone', (_event, detail) => {
    if (finished) return;
    errors.push(`Renderer exited: ${detail.reason}`);
    trace(`Renderer exited: ${detail.reason}`);
  });
  // Capture startup errors before Runtime.enable: the real navigation must
  // create a renderer target before we await a CDP runtime command.
  win.webContents.on('console-message', (event, legacyLevel, legacyMessage) => {
    if (event.level === 'error' || legacyLevel === 3) {
      const message = event.message ?? legacyMessage;
      errors.push(`Renderer console: ${message}`);
      trace(`Renderer console error: ${message}`);
    }
  });
  for (const name of ['did-start-loading', 'dom-ready', 'did-finish-load', 'did-stop-loading']) {
    win.webContents.on(name, () => trace(`navigation ${name}`));
  }
  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    trace(`navigation failed (${code}): ${description} ${url}`);
    if (isMainFrame) errors.push(`Navigation ${code}: ${description}`);
  });
  win.webContents.debugger.attach('1.3');
  trace('CDP attached; runtime enable waits until after navigation');
  win.webContents.debugger.on('message', (_event, method, params) => {
    if (method === 'Runtime.exceptionThrown') errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      errors.push(params.args.map(arg => arg.value ?? arg.description ?? '').join(' '));
    }
  });

  ipcMain.handle('ui-smoke:invoke', async (event, method, value) => {
    assert.equal(event.sender, win.webContents, 'Only the smoke window may use mock IPC');
    switch (method) {
      case 'loadConfig': return structuredClone(mock.config);
      case 'saveConfig':
        mock.saves.push(structuredClone(value));
        if (mock.hold) await new Promise(resolve => { mock.release = resolve; });
        if (mock.fail) throw new Error('模拟磁盘写入失败');
        broadcast(value);
        return structuredClone(mock.config);
      case 'getConnectionStatus': return { state: 'disconnected', detail: '未连接' };
      case 'loadCustomAvatar': return { fileName: '', dataUrl: null };
      case 'pickCustomAvatar': return { ok: false, canceled: true };
      case 'clearCustomAvatar': return { ok: true };
      case 'getScreenSources': return structuredClone(mock.sources);
      case 'setPreferredScreenSource': mock.selected = value; return;
      case 'fetchVoices': return { ok: true, voices: [] };
      case 'getCursorScreenPoint': return { x: 100, y: 100 };
      case 'getWindowBounds': return { x: 0, y: 0, width: 476, height: 620 };
      case 'getWindowVisibility': return true;
      case 'showPetContextMenu': mock.contextMenus += 1; return;
      case 'startWindowDrag': mock.dragStarts += 1; return;
      case 'setTopInteractive': mock.topInteractive = Boolean(value); return;
      case 'getUpdateStatus': return structuredClone(mock.updateStatus);
      case 'checkForUpdates':
        updateStatus({ phase: 'up-to-date', background: false, message: '更新检查为本地模拟' });
        return structuredClone(mock.updateStatus);
      case 'downloadUpdate':
      case 'installUpdate':
        if (!mock.allowUpdateActions) {
          errors.push(`Unexpected updater action: ${method}`);
          throw new Error(`UI smoke must not automatically ${method}`);
        }
        mock.updateActions.push(method);
        updateStatus({ phase: 'downloading', progress: 37, background: false, message: '正在下载测试更新（模拟）' });
        await new Promise(resolve => { mock.releaseUpdate = resolve; });
        updateStatus({ phase: method === 'installUpdate' ? 'installing' : 'downloaded', message: '更新行为仅作本地模拟，不会启动安装程序' });
        return structuredClone(mock.updateStatus);
      case 'stepPetScale': broadcast({ petScale: mock.config.petScale + value }); return mock.config.petScale;
      default:
        errors.push(`Unexpected mock operation: ${method}`);
        throw new Error(`Unexpected mock operation: ${method}`);
    }
  });
  trace('Mock IPC registered');

  await stage('load settings document', () => win.loadFile(indexFile, { query: { view: 'settings' } }), 10000);
  await stage('enable CDP runtime', () => cdp('Runtime.enable'));
  await scenario('production avatar decoder accepts PNG, JPEG, GIF and WebP and rejects malformed bytes', () => checkImageDecoders(validateAvatarImage));
  await until('settings loaded', () => evaluate(() => document.querySelector('.settings-save-status')?.textContent.includes('配置已保存至本机')));
  await evaluate(() => {
    window.__uiSmokeTrustedEvents = [];
    for (const name of ['input', 'keydown']) document.addEventListener(name, event => {
      window.__uiSmokeTrustedEvents.push({ name, trusted: event.isTrusted });
    }, true);
  });
  const saved = () => until('save complete', () => evaluate(() => document.querySelector('.settings-save-status')?.textContent.includes('配置已保存至本机')));

  await scenario('unsaved input survives another window configuration broadcast', async () => {
    await fill('#provider-key', 'ui-smoke-draft-key');
    broadcast({ petScale: 1.1 });
    // Observe a field from the broadcast, so this cannot pass merely because
    // the IPC event has not reached React yet.
    await click('#settings-tab-look');
    await until('broadcast merged into draft', () => evaluate(() => document.querySelector('.scale-value')?.textContent === '110%'));
    await click('#settings-tab-connect');
    await until('connection fields restored', () => evaluate(() => Boolean(document.querySelector('#provider-key'))));
    assert.equal(await evaluate(() => document.querySelector('#provider-key').value), 'ui-smoke-draft-key');
  });

  await scenario('failed save preserves the draft and retry commits it', async () => {
    mock.fail = true;
    await click('.action-bar-row .btn-secondary');
    await until('save failure alert', () => evaluate(() => document.querySelector('[role="alert"]')?.textContent.includes('模拟磁盘写入失败')));
    assert.equal(await evaluate(() => document.querySelector('#provider-key').value), 'ui-smoke-draft-key');
    assert.equal(mock.config.providers[0].apiKey, 'ui-smoke-fake-key');
    mock.fail = false;
    await click('.settings-save-status[role="alert"] button');
    await saved();
    assert.equal(mock.config.providers[0].apiKey, 'ui-smoke-draft-key');
  });

  await scenario('pending save disables the button and prevents duplicate writes', async () => {
    await fill('#provider-name', 'MOSS UI smoke');
    mock.saves = [];
    mock.hold = true;
    await click('.action-bar-row .btn-secondary');
    await until('save held', async () => mock.saves.length === 1 && await evaluate(() => document.querySelector('.action-bar-row .btn-secondary').disabled));
    await evaluate(() => document.querySelector('.action-bar-row .btn-secondary').click());
    assert.equal(mock.saves.length, 1);
    assert.equal(typeof mock.release, 'function');
    mock.hold = false;
    mock.release();
    mock.release = null;
    await saved();
    assert.equal(mock.saves.length, 1);
    assert.equal(mock.config.providers[0].name, 'MOSS UI smoke');
  });

  await scenario('MOSS memory is opt-in and keeps its local identity when turned off', async () => {
    assert.equal(await evaluate(() => document.querySelector('#moss-memory').checked), false);
    await click('#moss-memory');
    await click('.action-bar-row .btn-secondary');
    await saved();
    const memory = mock.config.providers[0].mossMemory;
    assert.equal(memory.enabled, true);
    assert.ok(memory.userId);
    await click('#moss-memory');
    await click('.action-bar-row .btn-secondary');
    await saved();
    assert.deepEqual(mock.config.providers[0].mossMemory, { ...memory, enabled: false });
  });

  await scenario('native Enter selects a provider button and updates its pressed state', async () => {
    await focus('.provider-pill:nth-child(2) .provider-select-btn');
    await press('Enter');
    await until('OpenAI selected', () => evaluate(() => document.querySelector('#provider-protocol')?.value === 'openai-realtime'));
    assert.equal(await evaluate(() => document.querySelector('#moss-memory') === null), true);
    await saved();
    assert.equal(await evaluate(() => document.querySelector('.provider-pill:nth-child(2) .provider-select-btn').getAttribute('aria-pressed')), 'true');
    await click('.provider-pill:first-child .provider-select-btn');
    await until('MOSS selected', () => evaluate(() => document.querySelector('#provider-protocol')?.value === 'moss-live'));
    await saved();
  });

  await scenario('tab arrow and boundary keys move both selection and DOM focus', async () => {
    await focus('#settings-tab-connect');
    for (const [key, target] of [['ArrowRight', 'persona'], ['End', 'look'], ['Home', 'connect'], ['ArrowRight', 'persona']]) {
      await press(key);
      await until(`tab ${target}`, () => evaluate((target) => {
        const tab = document.getElementById(`settings-tab-${target}`);
        return tab?.getAttribute('aria-selected') === 'true' && document.activeElement === tab;
      }, target));
    }
  });

  await scenario('a vanished selected source requires reselection without widening capture', async () => {
    await until('screen sources', () => evaluate(() => Boolean(document.querySelector('#screen-source option[value="window:2"]'))));
    await evaluate(() => {
      const select = document.getElementById('screen-source');
      select.value = 'window:2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await until('source selected', async () => mock.selected === 'window:2' && await evaluate(() => document.body.textContent.includes('选择已保存，将在下次开启共享时使用')));
    mock.sources = [{ id: 'screen:1', name: '测试显示器' }];
    await click('label[for="screen-source"] + button');
    await until('source invalidation warning', () => evaluate(() => document.body.textContent.includes('原共享窗口已关闭，请重新选择画面后再共享')));
    assert.equal(await evaluate(() => document.getElementById('screen-source').value), '');
    assert.equal(mock.selected, 'window:2');
  });

  await scenario('update UI explains restart, requires a single explicit action and shows download progress', async () => {
    updateStatus({ phase: 'available', latestVersion: '1.0.3', background: true, message: '发现测试更新（模拟）' });
    await until('available update button', () => evaluate(() => document.querySelector('.settings-update-section .update-primary')?.textContent.includes('更新并重启')));
    assert.deepEqual(mock.updateActions, [], 'a status notification must not start an update');
    assert.ok(await evaluate(() => document.querySelector('.update-install-note')?.textContent.includes('退出应用并结束当前通话')));
    mock.allowUpdateActions = true;
    await click('.settings-update-section .update-primary');
    await until('download progress', () => evaluate(() => document.querySelector('.settings-update-section progress')?.value === 37));
    assert.equal(await evaluate(() => document.querySelector('.settings-update-section .update-primary').disabled), true);
    await evaluate(() => document.querySelector('.settings-update-section .update-primary').click());
    assert.deepEqual(mock.updateActions, ['installUpdate']);
    assert.equal(typeof mock.releaseUpdate, 'function');
    mock.releaseUpdate();
    mock.releaseUpdate = null;
    await until('installation status', () => evaluate(() => document.querySelector('.settings-update-section').textContent.includes('正在准备安装')));
    mock.allowUpdateActions = false;
    updateStatus({ phase: 'up-to-date', message: '更新流程验收完成（模拟）' });
  });

  await scenario('all settings tabs fit a 476 by 620 content viewport without horizontal overflow', async () => {
    for (const tab of ['connect', 'persona', 'look']) {
      await click(`#settings-tab-${tab}`);
      await until(`panel ${tab}`, () => evaluate((tab) => document.getElementById('settings-panel')?.getAttribute('aria-labelledby') === `settings-tab-${tab}`, tab));
      const size = await evaluate(() => {
        const panel = document.getElementById('settings-panel');
        return { width: innerWidth, height: innerHeight, pageWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth, panelWidth: panel.clientWidth, panelScrollWidth: panel.scrollWidth };
      });
      assert.equal(size.width, 476);
      assert.equal(size.height, 620);
      assert.ok(size.pageWidth <= 476 && size.bodyWidth <= 476 && size.panelScrollWidth <= size.panelWidth + 1, `${tab} horizontal overflow: ${JSON.stringify(size)}`);
    }
    const events = await evaluate(() => window.__uiSmokeTrustedEvents);
    assert.ok(events.some(event => event.name === 'input' && event.trusted), 'text must travel through the browser input pipeline');
    assert.ok(events.some(event => event.name === 'keydown' && event.trusted), 'keyboard tests must use trusted browser key events');
  });

  await scenario('the pet update card fits its clickable 176px top area and right click requests a menu without dragging', async () => {
    mock.config.petScale = 0.78;
    mock.updateStatus = { ...mock.updateStatus, phase: 'available', background: true, message: '发现测试更新（模拟）' };
    win.setContentSize(360, 441);
    await stage('load pet document', () => win.loadFile(indexFile), 10000);
    await until('pet update card', () => evaluate(() => Boolean(document.querySelector('.top-stage .update-notice-compact'))));
    await until('top area interactive', async () => mock.topInteractive);
    const card = await evaluate(() => {
      const element = document.querySelector('.top-stage .update-notice-compact');
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight, pageWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth, viewportHeight: innerHeight };
    });
    assert.equal(card.viewportWidth, 360);
    assert.equal(card.viewportHeight, 441);
    assert.ok(card.top >= 0 && card.bottom <= 176 && card.left >= 0 && card.right <= 360 && card.pageWidth <= 360, `Pet update card escaped its hit area: ${JSON.stringify(card)}`);
    assert.ok(card.scrollHeight <= card.clientHeight + 1, 'the update warning and action must fit without clipping');
    const point = await evaluate(() => {
      const rect = document.querySelector('.pet-canvas').getBoundingClientRect();
      window.__uiSmokeContextTrusted = false;
      document.addEventListener('contextmenu', event => { window.__uiSmokeContextTrusted = event.isTrusted; }, { once: true, capture: true });
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'right', buttons: 2, clickCount: 1 });
    await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'right', buttons: 0, clickCount: 1 });
    await until('native menu bridge request', async () => mock.contextMenus === 1);
    assert.equal(mock.dragStarts, 0, 'a right click must not initiate left-button window dragging');
    assert.equal(await evaluate(() => window.__uiSmokeContextTrusted), true);
    assert.equal(await evaluate(() => Boolean(document.querySelector('#quick-expressions'))), false);
  });

  assert.equal(passed.length, 11);
  console.log(JSON.stringify({ engine: `Electron ${process.versions.electron} / Chromium ${process.versions.chrome}`, scope: 'built React DOM with in-memory mock IPC; no devices or remote AI service', imageDecoding, passed, rendererErrors: errors }, null, 2));
}

function fail(error) {
  if (finished) return;
  console.error(`[UI smoke] FAIL ${activeCase}: ${error.stack || error}`);
  console.error(`[UI smoke] Diagnostic state: ${JSON.stringify(diagnosticState())}`);
  finish(1);
}

run().then(() => finish(0), fail);

function finish(code) {
  if (finished) return;
  finished = true;
  clearTimeout(watchdog);
  ipcMain.removeHandler('ui-smoke:invoke');
  if (win && !win.isDestroyed()) win.destroy();
  try { fs.rmSync(temporaryData, { recursive: true, force: true }); } catch { /* Windows may briefly retain a Chromium cache handle. */ }
  app.exit(code);
}
