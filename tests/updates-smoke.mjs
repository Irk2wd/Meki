import { _electron as electron } from 'playwright';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { keys, fixture, server } = require('./update-fixture.cjs');
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const [major, minor, patch, beta] = require('../electron/update-policy.cjs').version(pkg.version);
const updateVersion = beta ? `${major}.${minor}.${patch}-beta.${beta + 1}` : `${major}.${minor}.${patch + 1}`;
const installerVersion = `${major}.${minor}.${patch + 2}`;
const pair = keys(), run = await fs.mkdtemp(path.join(root, 'test-results', 'updates-'));
const profile = path.join(run, 'profile'), documentPath = path.join(run, '更新期间的文稿.md');
const publicPath = path.join(run, 'verification.pem'), original = '\uFEFF# 更新检查\r\n\r\n保存我的文字。\r\n';
await fs.writeFile(documentPath, original); await fs.writeFile(publicPath, pair.publicKey);
const main = process.env.MEKI_EXECUTABLE
  ? path.join(path.dirname(process.env.MEKI_EXECUTABLE), ...(process.platform === 'darwin' ? ['..', 'Resources'] : ['resources']), 'app.asar', 'electron', 'main.cjs')
  : path.join(root, 'electron', 'main.cjs');
async function signedUpdate(label, version) {
  const source = path.join(run, label), archive = `${source}.asar`;
  await fs.mkdir(path.join(source, 'electron'), { recursive: true });
  await fs.writeFile(path.join(source, 'package.json'), JSON.stringify({ name: 'meki', version }));
  await fs.writeFile(path.join(source, 'electron', 'main.cjs'), `require('node:fs').writeFileSync(require('node:path').join(require('electron').app.getPath('userData'),'updated-code-loaded.txt'),${JSON.stringify(version)});require(${JSON.stringify(main)});`);
  await require('@electron/asar').createPackage(source, archive);
  return fixture(pair, { version, electron: pkg.devDependencies.electron, payload: await fs.readFile(archive) });
}
const update = await signedUpdate('synthetic-payload', updateVersion), remote = await server(update);
const env = { ...process.env, MEKI_TEST: '1', MEKI_USER_DATA: profile, MEKI_TEST_OPEN_PATH: documentPath, MEKI_TEST_SAVE_PATH: documentPath,
  MEKI_TEST_DISCARD: 'cancel', MEKI_TEST_UPDATE_KEY: publicPath, MEKI_TEST_UPDATE_SERVER: remote.origin };
delete env.ELECTRON_RUN_AS_NODE;
let app, page; const results = [], errors = [], modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
const pass = name => { results.push(name); console.log(`PASS ${name}`); };
const action = name => page.locator(`[data-update="${name}"]`).click();
async function launch(environment = env) {
  app = await electron.launch({ executablePath: process.env.MEKI_EXECUTABLE || require('electron'), args: process.env.MEKI_EXECUTABLE ? ['--open', documentPath] : [root, '--open', documentPath], env: environment, timeout: 30000 });
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await app.evaluate(({ BrowserWindow }) => { const window = BrowserWindow.getAllWindows()[0]; window.show(); window.focus(); });
  await page.waitForSelector('#shell[data-ready="true"]');
}
async function exit() { if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); app = null; } }
async function status(value) {
  const deadline = Date.now() + 15000;
  let state;
  do {
    state = await page.evaluate(() => window.meki.updateState());
    if (state.status === value) return state;
    await sleep(50);
  } while (Date.now() < deadline);
  assert.equal(state.status, value, state.message);
}
async function waitApply() { await page.locator('[data-update="apply"]:not(:disabled)').waitFor({ state: 'visible' }); }
try {
  const productionProfile = path.join(run, 'production-profile'), productionUpdates = path.join(productionProfile, 'updates-v1');
  await fs.mkdir(productionUpdates, { recursive: true });
  await fs.writeFile(path.join(productionUpdates, 'notifications-v1.json'), JSON.stringify({ version: 1, automatic: false, dismissedVersion: null }));
  await launch({ ...env, MEKI_TEST: '0', MEKI_USER_DATA: productionProfile });
  await page.locator('[data-action="updates"]').click();
  assert.equal(await page.locator('#update-title').textContent(), `${pkg.productName} 更新`);
  await exit();
  pass('the production app exposes its updater without test mode');

  if (beta) {
    const automaticProfile = path.join(run, 'automatic-beta-profile');
    const automaticEnv = { ...env, MEKI_USER_DATA: automaticProfile, MEKI_TEST_AUTO_UPDATE: '1' };
    await launch(automaticEnv); await status('ready');
    assert.equal(await page.evaluate(async () => (await window.meki.updateState()).notificationVersion), updateVersion);
    await page.locator('[data-action="updates"]').click();
    assert.match(await page.locator('#automatic-updates-label').textContent(), /Beta/);
    assert.match(await page.locator('#update-message').textContent(), /下次启动/);
    await exit(); await launch({ ...env, MEKI_USER_DATA: automaticProfile });
    assert.equal(await fs.readFile(path.join(automaticProfile, 'updated-code-loaded.txt'), 'utf8'), updateVersion);
    await exit(); remote.requests.length = 0;
    pass('an unattended beta download becomes active on the next normal launch');
  }

  await launch();
  assert.equal(remote.requests.length, 0, 'opening the editor must not contact GitHub');
  const menu = await app.evaluate(({ Menu }) => { const walk = items => items.some(item => item.label === '检查更新…' || item.submenu && walk(item.submenu.items)); return walk(Menu.getApplicationMenu().items); });
  assert.equal(menu, true);
  await page.locator('[data-action="updates"]').click(); await action('check'); await status('available');
  assert.equal(await page.locator('#update-notice-title').textContent(), `${pkg.productName} ${updateVersion} 已发布`);
  assert.equal(await page.locator('#update-auth').count(), 0);
  assert.equal(await page.locator('#update-notes script').count(), 0);
  assert.equal(await page.evaluate(() => window.untrustedRelease), undefined);
  assert.equal(await fs.readFile(documentPath, 'utf8'), original);
  pass('sidebar and native menus open public updates without login; startup stays offline and release notes render as text');

  remote.holdDownloads = true; await action('download');
  // The click handler runs asynchronously; the cancel button remains available during the request.
  await status('downloading'); await action('cancel'); await status('available');
  assert.equal(await fs.access(path.join(profile, 'updates-v1', 'active.json')).then(() => true, () => false), false);
  remote.holdDownloads = false; await action('download'); await status('ready');
  assert.ok(remote.requests.filter(item => item.path.startsWith('/blob/')).every(item => !item.authorization));
  pass('downloads show progress, cancel safely and retry; both API and redirected asset requests remain anonymous');

  await action('close');
  await page.locator('[data-mode="source"]').click(); await page.locator('#source-editor .cm-content').click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End'); await page.keyboard.insertText('\n更新前的新内容');
  await page.locator('[data-action="updates"]').click(); await action('apply');
  await waitApply();
  assert.equal(await fs.access(path.join(profile, 'update-apply-test.json')).then(() => true, () => false), false);
  assert.ok((await page.locator('#source-editor .cm-content').innerText()).includes('更新前的新内容'));
  await app.evaluate(() => { process.env.MEKI_TEST_DISCARD = 'save'; }); await action('apply');
  await waitApply();
  const applied = JSON.parse(await fs.readFile(path.join(profile, 'update-apply-test.json'), 'utf8'));
  assert.deepEqual(applied, { kind: 'payload', version: updateVersion });
  assert.ok((await fs.readFile(documentPath, 'utf8')).includes('更新前的新内容'));
  pass('canceling the unsaved-document prompt prevents activation; saving commits the document before the restart request');

  await exit(); await launch();
  assert.equal(await fs.readFile(path.join(profile, 'updated-code-loaded.txt'), 'utf8'), updateVersion);
  await page.locator('[data-action="updates"]').click();
  assert.ok((await page.locator('#update-version').textContent()).includes(`当前版本 ${updateVersion}`));
  await action('close'); await page.locator('[data-action="about"]').click();
  assert.equal(await page.locator('#about-version').textContent(), updateVersion);
  await page.locator('[data-about="updates"]').click();
  const state = JSON.parse(await fs.readFile(path.join(profile, 'updates-v1', 'active.json'), 'utf8'));
  assert.equal(state.attempt, false);
  assert.ok((await fs.readFile(documentPath, 'utf8')).includes('更新前的新内容'));
  await page.screenshot({ path: path.join(run, 'updated-version.png') });
  pass('a real Electron restart loads the verified ASAR and acknowledges startup while keeping saved document bytes');

  remote.current = fixture(pair, { version: installerVersion, electron: '99.0.0' });
  await action('check'); await status('available');
  assert.match(await page.locator('[data-update="download"]').textContent(), /安装器/);
  await action('download'); await status('ready'); assert.equal(await page.locator('[data-update="apply"]').textContent(), '打开安装器');
  await action('apply'); await waitApply();
  assert.equal(JSON.parse(await fs.readFile(path.join(profile, 'update-apply-test.json'), 'utf8')).kind, 'installer');
  pass('an incompatible runtime selects and verifies the installer; the test records the launch without executing it');

  remote.publicAvailable = false;
  await action('check'); await status('error');
  assert.match(await page.locator('#update-message').textContent(), /尚无/);
  assert.equal(await page.locator('#update-auth').count(), 0);
  assert.deepEqual(errors, []); pass('an unavailable release gives an actionable message without asking for credentials');

  remote.publicAvailable = true;
  remote.current = fixture(pair, { version: installerVersion, electron: pkg.devDependencies.electron });
  await action('check'); await status('available');
  assert.equal(await page.locator('#update-source').count(), 0);
  await action('download'); await status('ready');
  assert.ok(remote.requests.every(item => !item.authorization));
  assert.ok((await fs.readFile(documentPath, 'utf8')).includes('更新前的新内容'));
  pass('public mekiR updates recover after a server error and preserve the profile and saved document');

  await exit();
  await fs.writeFile(path.join(profile, 'updates-v1', 'payloads', `${update.manifest.asarSha256}.asar`), 'damaged cache');
  await launch(); await page.locator('[data-action="updates"]').click();
  assert.ok((await page.locator('#update-version').textContent()).includes(`当前版本 ${pkg.version}`));
  assert.match(await page.locator('#update-message').textContent(), /回退/);
  assert.ok((await fs.readFile(documentPath, 'utf8')).includes('更新前的新内容'));
  assert.deepEqual(errors, []); pass('a damaged cached update falls back to the installed editor on the next real launch and preserves documents');

  await exit();
  const betaUpdate = beta ? update : await signedUpdate('switch-beta', `${major}.${minor}.${patch + 1}-beta.1`);
  const stableVersion = `${major}.${minor}.${beta && patch ? patch - 1 : patch}`;
  const stableUpdate = await signedUpdate('switch-stable', stableVersion);
  const channelEnv = { ...env, MEKI_USER_DATA: path.join(run, 'switch-profile') };
  const beforeSwitch = await fs.readFile(documentPath);
  const toggle = () => page.getByRole('checkbox', { name: '接收 Beta 更新' });
  async function applyAndRestart() {
    await action('download'); await status('ready');
    await action('apply'); await waitApply();
    await exit(); await launch(channelEnv);
    await page.locator('[data-action="updates"]').click();
  }
  await launch(channelEnv); await page.locator('[data-action="updates"]').click();
  assert.equal(await toggle().isChecked(), Boolean(beta));
  if (!beta) {
    remote.current = betaUpdate;
    await toggle().check();
    assert.equal((await status('available')).latestVersion, betaUpdate.manifest.version);
    await applyAndRestart();
  }
  remote.current = stableUpdate;
  await toggle().uncheck();
  const returning = await status('available');
  assert.equal(returning.latestVersion, stableVersion);
  assert.equal(returning.kind, 'payload');
  assert.equal(returning.returningToStable, true);
  assert.match(await page.locator('#update-version').textContent(), /正式版/);
  assert.match(await page.locator('[data-update="download"]').textContent(), /下载正式版/);
  await page.screenshot({ path: path.join(run, 'return-to-stable.png') });
  await applyAndRestart();
  assert.equal((await status('idle')).currentVersion, stableVersion);
  assert.equal(await toggle().isChecked(), false);

  remote.current = betaUpdate;
  await toggle().check();
  assert.equal((await status('available')).latestVersion, betaUpdate.manifest.version);
  await applyAndRestart();
  assert.equal((await status('idle')).currentVersion, betaUpdate.manifest.version);
  assert.equal(await toggle().isChecked(), true);
  assert.deepEqual(await fs.readFile(documentPath), beforeSwitch);
  assert.deepEqual(errors, []);
  pass('the in-app channel switch applies signed stable and beta patches across real restarts and preserves documents');
} catch (error) {
  if (page) await page.screenshot({ path: path.join(run, 'last-state.png') }).catch(() => {});
  throw error;
} finally {
  await fs.writeFile(path.join(run, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  await exit(); await remote.close(); console.log(`Evidence: ${run}`);
}
