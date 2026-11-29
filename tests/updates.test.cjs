'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { keys, fixture, server } = require('./update-fixture.cjs');
const { APP_ID, UPDATE_PREFIX } = require('../electron/app-identity.cjs');
const policy = require('../electron/update-policy.cjs');
const { UpdateRuntime, atomicJson } = require('../electron/update-runtime.cjs');
const { UpdateService } = require('../electron/update-service.cjs');
const { GithubUpdates } = require('../electron/update-network.cjs');
const { nativeIconHash, nativeIconName } = require('../electron/app-icon.cjs');

function setup(t, pair, overrides = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'meki-update-test-'));
  t.after(() => {
    const target = fs.realpathSync(folder), parent = fs.realpathSync(os.tmpdir());
    assert.equal(path.dirname(target), parent);
    assert.ok(path.basename(target).startsWith('meki-update-test-'));
    fs.rmSync(target, { recursive: true, force: true });
  });
  return new UpdateRuntime({ userData: folder, baseVersion: '0.11.3', electron: '45.0.0', platform: process.platform, arch: process.arch, key: pair.publicKey,
    nativeIcon: nativeIconHash(path.resolve(__dirname, '..'), process.platform), ...overrides });
}
async function connected(t, overrides = {}) {
  const pair = keys(), update = fixture(pair, overrides), runtime = setup(t, pair), remote = await server(update);
  t.after(() => remote.close());
  const service = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }) });
  return { pair, update, runtime, remote, service };
}
function store(runtime, update) {
  const files = runtime.paths(update.manifest.asarSha256);
  fs.writeFileSync(files.archive, update.payload); atomicJson(files.manifest, update.envelope);
}
function reopen(runtime, baseVersion = runtime.baseVersion) {
  return new UpdateRuntime({ ...runtime, userData: path.dirname(runtime.root), baseVersion });
}
async function applicationArchive(directory, platform) {
  const source = path.join(directory, `application-${platform}`), asar = `${source}.asar`, icon = Buffer.from(`synthetic ${platform} application icon`);
  fs.mkdirSync(path.join(source, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(source, 'assets', nativeIconName(platform)), icon);
  await require('@electron/asar').createPackage(source, asar);
  return { asar, bytes: fs.readFileSync(asar), nativeIcon: policy.digest(icon) };
}

test('release versions are ordered numerically; drafts, prereleases and malformed assets are rejected', () => {
  assert.equal(policy.newer('0.12.0', '0.9.9'), true); assert.equal(policy.newer('1.2.0', '1.2.0'), false); assert.equal(policy.newer('0.9.0', '0.12.0'), false);
  for (const value of ['../1.0.0', '01.2.3', '1.2.3-beta', '9999999999.0.0']) assert.throws(() => policy.version(value));
  const update = fixture(keys());
  assert.throws(() => policy.releaseInfo({ ...update.release, draft: true }));
  assert.throws(() => policy.releaseInfo({ ...update.release, prerelease: true }));
  assert.throws(() => policy.releaseInfo({ ...update.release, tag_name: 'other-v0.12.0' }));
  assert.throws(() => policy.asset({ ...update.release, assets: [...update.release.assets, update.release.assets[0]] }, update.release.assets[0].name));
});

test('beta installers have signed manifests and can upgrade to the next stable release', () => {
  const beta = '1.6.2-beta.1', pair = keys();
  const update = fixture(pair, { version: beta });
  assert.equal(policy.verifyManifest(update.envelope, pair.publicKey).version, beta);
  assert.equal(policy.names(beta, 'darwin').installer, 'mekiR-1.6.2-beta.1-macOS-universal.dmg');
  assert.equal(policy.names(beta, 'win32').installer, 'mekiR-1.6.2-beta.1-Setup-x64.exe');
  assert.ok(policy.newer(beta, '1.6.1'));
  assert.ok(policy.newer('1.6.2-beta.10', '1.6.2-beta.2'));
  assert.ok(policy.newer('1.6.2', beta));
  assert.equal(policy.newer(beta, '1.6.2'), false);
  assert.equal(policy.newer(beta, beta), false);
  for (const invalid of ['1.6.2-beta.0', '1.6.2-beta.01', '1.6.2-beta.1.2']) assert.throws(() => policy.version(invalid));
  assert.throws(() => policy.versionFromTag('mekir-v' + beta));
  assert.equal(policy.releaseInfo(update.release, policy.REPOSITORY, 'beta').version, beta);
  assert.equal(policy.releaseInfo({ ...update.release, tag_name: 'v' + beta }, policy.REPOSITORY, 'beta').version, beta);
  for (const fields of [{ draft: true }, { prerelease: false }, { tag_name: 'other-v' + beta }, { tag_name: 'mekir-v1.6.2-rc.1' }]) {
    assert.throws(() => policy.releaseInfo({ ...update.release, ...fields }, policy.REPOSITORY, 'beta'));
  }
});

test('beta installations follow complete releases in version order, stable installations only follow finals', async t => {
  const pair = keys();
  for (const platform of ['win32', 'darwin']) {
    const build = version => fixture(pair, { version, platform });
    const latest = build('1.6.2-beta.10'), final = build('1.6.2'), previous = build('1.6.1');
    const remote = await server(latest);
    t.after(() => remote.close());
    const network = new GithubUpdates({ testOrigin: remote.origin }), signal = new AbortController().signal;
    const incomplete = build('1.6.3-beta.1').release;
    remote.releases = [previous.release, { ...incomplete, assets: incomplete.assets.slice(0, 2) },
      { ...incomplete, draft: true }, { ...incomplete, prerelease: false }, latest.release, build('1.6.2-beta.9').release];
    assert.equal((await network.latest(signal, platform, 'beta')).tag_name, latest.release.tag_name);
    assert.equal((await network.latest(signal, platform)).tag_name, previous.release.tag_name);
    remote.releases.push(final.release);
    assert.equal((await network.latest(signal, platform, 'beta')).tag_name, final.release.tag_name);
    assert.equal((await network.latest(signal, platform)).tag_name, final.release.tag_name);
  }
});

test('beta background updates activate on next launch and a failed startup stays rolled back', async t => {
  const pair = keys(), update = fixture(pair, { version: '1.6.2-beta.10' });
  const runtime = setup(t, pair, { baseVersion: '1.6.2-beta.6' }), remote = await server(update);
  t.after(() => remote.close());
  const network = new GithubUpdates({ testOrigin: remote.origin });
  const background = async runtime => {
    const service = new UpdateService({ runtime, network });
    service.startAutomatic({ delay: 60000 });
    await service.checkAutomatically();
    service.stopAutomatic();
    return service;
  };
  const prepared = await background(runtime);
  assert.equal(prepared.snapshot().status, 'ready', prepared.snapshot().message);
  assert.equal(prepared.snapshot().notificationVersion, update.manifest.version);
  assert.equal(runtime.version, '1.6.2-beta.6');
  assert.equal(runtime.readState().current, update.manifest.asarSha256);
  const first = reopen(runtime);
  assert.ok(first.selectStartup()); assert.equal(first.version, update.manifest.version);
  const rollback = reopen(runtime);
  assert.equal(rollback.selectStartup(), null);
  remote.requests.length = 0;
  const recovered = await background(rollback);
  assert.equal(recovered.snapshot().status, 'available');
  assert.equal(rollback.readState().current, null);
  assert.ok(!remote.requests.some(request => request.path.endsWith('/assets/2')));
  recovered.dismissNotification(update.manifest.version);
  assert.equal((await background(rollback)).snapshot().notificationVersion, null);
  assert.equal(new UpdateService({ runtime: rollback, network }).snapshot().automatic, true);
  store(runtime, update);
  assert.throws(() => reopen(runtime, '1.6.1').activate(update.manifest.asarSha256), /正式版/);
});

test('a stable installation can opt into a beta patch and return to its bundled stable version', async t => {
  const pair = keys(), beta = fixture(pair, { version: '1.6.2-beta.8' });
  const stable = fixture(pair, { version: '1.6.1', payload: Buffer.from('stable application') });
  const runtime = setup(t, pair, { baseVersion: stable.manifest.version }), remote = await server(beta);
  t.after(() => remote.close());
  const network = new GithubUpdates({ testOrigin: remote.origin });
  const service = new UpdateService({ runtime, network });
  assert.equal(service.snapshot().channel, 'stable');
  assert.equal((await service.check()).status, 'error', 'the default stable channel excludes beta packages');
  const offer = await service.setBetaUpdates(true);
  assert.equal(offer.latestVersion, beta.manifest.version);
  assert.equal(offer.kind, 'payload');
  assert.equal((await service.download()).status, 'ready');
  runtime.activate(service.prepareApply().manifest.asarSha256);
  const running = reopen(runtime);
  assert.ok(running.selectStartup()); running.healthy();
  assert.equal(running.version, beta.manifest.version);

  remote.current = stable;
  const betaService = new UpdateService({ runtime: running, network });
  const returned = await betaService.setBetaUpdates(false);
  assert.equal(returned.channel, 'stable');
  assert.equal(returned.returningToStable, true);
  assert.equal(returned.latestVersion, stable.manifest.version);
  assert.equal(returned.kind, 'payload');
  assert.equal((await betaService.download()).status, 'ready');
  running.activate(betaService.prepareApply().manifest.asarSha256);
  const back = reopen(running);
  assert.equal(back.selectStartup(), null, 'the exact stable build is already installed');
  assert.equal(back.channel, 'stable');
  assert.equal(back.version, stable.manifest.version);
});

test('a beta installer can boot a signed older stable patch until a newer installer takes over', async t => {
  const pair = keys(), stable = fixture(pair, { version: '1.6.1', bootstrap: 3 });
  const runtime = setup(t, pair, { baseVersion: '1.6.2-beta.8' }), remote = await server(stable);
  t.after(() => remote.close());
  const network = new GithubUpdates({ testOrigin: remote.origin });
  const service = new UpdateService({ runtime, network });
  assert.equal((await service.check()).status, 'current');
  store(runtime, stable);
  assert.throws(() => runtime.activate(stable.manifest.asarSha256), /相同或更早/);

  assert.equal((await service.setBetaUpdates(false)).latestVersion, stable.manifest.version);
  assert.equal((await service.download()).status, 'ready');
  runtime.activate(service.prepareApply().manifest.asarSha256);
  const first = reopen(runtime);
  assert.ok(first.selectStartup()); first.healthy();
  assert.equal(first.version, stable.manifest.version);
  assert.equal(first.channel, 'stable');
  remote.current = fixture(pair, { version: '1.6.3-beta.1' });
  const optedIn = await new UpdateService({ runtime: first, network }).setBetaUpdates(true);
  assert.equal(optedIn.latestVersion, remote.current.manifest.version);
  const beforeApplying = reopen(first);
  assert.ok(beforeApplying.selectStartup()); beforeApplying.healthy();
  assert.equal(beforeApplying.version, stable.manifest.version, 'opt-in alone does not replace running stable code');
  assert.equal(beforeApplying.channel, 'beta');
  const updatedInstaller = reopen(beforeApplying, '1.6.2');
  assert.equal(updatedInstaller.selectStartup(), null);
  assert.equal(updatedInstaller.version, '1.6.2');
});

test('leaving beta cancels an in-flight transfer or queued startup before checking stable', { timeout: 15000 }, async t => {
  const pair = keys(), beta = fixture(pair, { version: '1.6.2-beta.9' });
  const stable = fixture(pair, { version: '1.6.1', payload: Buffer.from('stable application') });
  const remote = await server(beta), network = new GithubUpdates({ testOrigin: remote.origin });
  t.after(() => remote.close());
  for (const inFlight of [true, false]) {
    remote.current = beta; remote.holdDownloads = inFlight;
    const runtime = setup(t, pair, { baseVersion: '1.6.2-beta.8' });
    let streamed;
    const progress = new Promise(resolve => { streamed = resolve; });
    const service = new UpdateService({ runtime, network, notify: state => {
      if (state.status === 'downloading' && state.downloaded > 0) streamed();
    } });
    service.startAutomatic({ delay: 60000 });
    const pending = service.checkAutomatically();
    try {
      await (inFlight ? progress : pending);
      assert.equal(runtime.readState().current, inFlight ? null : beta.manifest.asarSha256);
      remote.current = stable;
      const choice = service.setBetaUpdates(false);
      await Promise.all([pending, choice]);
      assert.equal(service.snapshot().latestVersion, stable.manifest.version);
      assert.equal(service.snapshot().status, 'available', service.snapshot().message);
      assert.throws(() => service.prepareApply());
      assert.equal(runtime.readState().current, null);
      assert.equal(reopen(runtime).channel, 'stable');
      assert.ok(!fs.readdirSync(runtime.root).some(file => file.endsWith('.download')));
    } finally { service.stopAutomatic(); }
  }
});

test('beta checks respect opt-out and ask before downloading an incompatible installer', async t => {
  const { pair, remote } = await connected(t, { version: '1.6.2-beta.7', electron: '99.0.0' });
  const runtime = setup(t, pair, { baseVersion: '1.6.2-beta.6' });
  const service = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }) });
  service.setAutomatic(false); service.startAutomatic({ delay: 60000 });
  await service.checkAutomatically(); assert.equal(remote.requests.length, 0);
  service.setAutomatic(true); await service.checkAutomatically(); service.stopAutomatic();
  assert.equal(service.snapshot().notificationVersion, '1.6.2-beta.7');
  assert.equal(service.snapshot().kind, 'installer');
  assert.ok(!remote.requests.some(request => request.path.endsWith('/assets/3')));
  assert.equal(runtime.readState().current, null);
});

test('turning off beta auto-update during a background transfer leaves the running version installed', async t => {
  const { pair, remote } = await connected(t, { version: '1.6.2-beta.8' });
  const runtime = setup(t, pair, { baseVersion: '1.6.2-beta.6' });
  let started;
  const downloading = new Promise(resolve => { started = resolve; });
  const service = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }),
    notify: state => { if (state.status === 'downloading') started(); } });
  remote.holdDownloads = true;
  service.startAutomatic({ delay: 60000 });
  const check = service.checkAutomatically();
  await downloading; service.setAutomatic(false); await check; service.stopAutomatic();
  assert.equal(service.snapshot().status, 'available');
  assert.equal(runtime.readState().current, null);
  assert.equal(fs.readdirSync(runtime.root).some(name => name.endsWith('.download')), false);
});

test('signed manifests bind the code, installer, platform and release; substituted signatures fail', () => {
  const pair = keys(), update = fixture(pair);
  assert.deepEqual(policy.verifyManifest(update.envelope, pair.publicKey), update.manifest);
  const meki = fixture(pair, { appId: 'io.meki.editor' });
  assert.throws(() => policy.verifyManifest(meki.envelope, pair.publicKey), /不符/);
  assert.throws(() => policy.verifyManifest(update.envelope, keys().publicKey));
  const changed = { ...update.envelope, body: Buffer.from(JSON.stringify({ ...update.manifest, version: '0.13.0' })).toString('base64') };
  assert.throws(() => policy.verifyManifest(changed, pair.publicKey));
  assert.throws(() => policy.verifyManifest(update.envelope, pair.publicKey, { platform: process.platform === 'win32' ? 'darwin' : 'win32' }));
  assert.throws(() => policy.verifyManifest(update.envelope, pair.publicKey, { version: '0.13.0' }));
});

test('signed manifests require a valid native icon hash for new bootstraps while keeping legacy updates readable', () => {
  const pair = keys();
  for (const nativeIcon of [undefined, null, '', '../icon.icns', 'a'.repeat(63)]) {
    const update = fixture(pair, { nativeIcon: nativeIcon === undefined ? null : nativeIcon });
    if (nativeIcon === undefined) {
      delete update.manifest.nativeIcon;
      const body = Buffer.from(JSON.stringify(update.manifest));
      update.envelope.body = body.toString('base64');
      update.envelope.signature = require('node:crypto').sign(null, body, pair.privateKey).toString('base64');
    }
    assert.throws(() => policy.verifyManifest(update.envelope, pair.publicKey), /图标/);
  }
  const legacy = fixture(pair, { bootstrap: 2 });
  delete legacy.manifest.nativeIcon;
  const body = Buffer.from(JSON.stringify(legacy.manifest));
  legacy.envelope.body = body.toString('base64');
  legacy.envelope.signature = require('node:crypto').sign(null, body, pair.privateKey).toString('base64');
  assert.equal(policy.verifyManifest(legacy.envelope, pair.publicKey).bootstrap, 2);
  assert.equal(policy.compatible(legacy.manifest, { electron: legacy.manifest.electron, arch: process.arch }), true);
});

test('changed native icons and older installed bootstraps select the verified installer on both platforms', async t => {
  for (const platform of ['darwin', 'win32']) {
    const pair = keys(), update = fixture(pair, { platform }), remote = await server(update);
    t.after(() => remote.close());
    const network = new GithubUpdates({ testOrigin: remote.origin });
    for (const overrides of [{ nativeIcon: policy.digest(Buffer.from('old icon')) }, { nativeIcon: update.manifest.nativeIcon, bootstrap: 2 }]) {
      const runtime = setup(t, pair, { platform, arch: 'x64', ...overrides });
      const service = new UpdateService({ runtime, network });
      const state = await service.check();
      assert.equal(state.kind, 'installer'); assert.match(state.message, /图标/);
      assert.equal((await service.download()).status, 'ready');
      assert.equal(service.prepareApply().kind, 'installer');
      assert.equal(runtime.readState().current, null);
      store(runtime, update); assert.throws(() => runtime.activate(update.manifest.asarSha256), /完整安装器/);
    }
    const runtime = setup(t, pair, { platform, arch: 'x64', nativeIcon: update.manifest.nativeIcon });
    assert.equal((await new UpdateService({ runtime, network }).check()).kind, 'payload', 'unchanged icons retain lightweight updates');
    assert.equal(remote.requests.some(request => request.path.endsWith('/assets/2')), false);
  }
});

test('public release download stages verified code without activating it or sending credentials', async t => {
  const { service, runtime, remote, update } = await connected(t);
  assert.equal((await service.check()).status, 'available');
  assert.equal((await service.download()).status, 'ready');
  assert.equal(runtime.readState().current, null);
  assert.equal(fs.readFileSync(runtime.paths(update.manifest.asarSha256).archive).equals(update.payload), true);
  assert.ok(remote.requests.some(item => item.path.startsWith('/blob/')));
  assert.ok(remote.requests.filter(item => item.path.startsWith('/blob/')).every(item => item.authorization === undefined));
  assert.ok(remote.requests.every(item => item.authorization === undefined));
  assert.equal(service.prepareApply().kind, 'payload');
  assert.equal(runtime.readState().current, null, 'validation alone must not activate an update');
});

test('automatic checks run after every startup, repeat on schedule, stay quiet on failure and never download payloads', async t => {
  const { runtime, remote, pair } = await connected(t);
  let now = 1000000;
  const queued = [], timers = { setTimeout: (callback, delay) => { const timer = { callback, delay }; queued.push(timer); return timer; }, clearTimeout: () => {} };
  const network = new GithubUpdates({ testOrigin: remote.origin });
  const service = new UpdateService({ runtime, network, clock: () => now, timers });
  service.startAutomatic({ delay: 15, interval: 600 });
  assert.equal(remote.requests.length, 0); assert.equal(queued.at(-1).delay, 15);
  await service.checkAutomatically();
  assert.equal(service.snapshot().status, 'available'); assert.equal(service.snapshot().notificationVersion, remote.current.manifest.version);
  const count = remote.requests.length;
  assert.equal(remote.requests.some(request => request.path.endsWith('/assets/2')), false);
  await service.checkAutomatically(); assert.equal(remote.requests.length, count);
  remote.current = fixture(pair, { version: '0.12.1' });
  const reopened = new UpdateService({ runtime, network, clock: () => now, timers });
  reopened.startAutomatic({ delay: 15, interval: 600 }); await reopened.checkAutomatically();
  assert.ok(remote.requests.length > count, 'every launch checks again even if the previous launch just checked');
  assert.equal(reopened.snapshot().notificationVersion, '0.12.1');
  const restartedCount = remote.requests.length;
  await reopened.checkAutomatically(); assert.equal(remote.requests.length, restartedCount, 'periodic checks still wait for the interval');
  now += 601; remote.errorStatus = 503;
  await reopened.checkAutomatically();
  assert.equal(reopened.snapshot().status, 'error'); assert.equal(reopened.snapshot().notificationVersion, null);
  service.stopAutomatic(); reopened.stopAutomatic();
});

test('notification dismissal and opt-out persist, while a later release can notify again', async t => {
  const { service, runtime, remote, pair } = await connected(t);
  await service.check(); const first = service.snapshot().latestVersion;
  service.dismissNotification('invalid'); assert.equal(service.snapshot().notificationVersion, first);
  service.dismissNotification(first); assert.equal(service.snapshot().notificationVersion, null);
  const reopened = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }) });
  await reopened.check(); assert.equal(reopened.snapshot().notificationVersion, null);
  remote.current = fixture(pair, { version: '0.12.9' });
  await reopened.check(); assert.equal(reopened.snapshot().notificationVersion, '0.12.9');
  reopened.setAutomatic(false); assert.equal(reopened.snapshot().notificationVersion, null);
  const disabled = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }) });
  assert.equal(disabled.snapshot().automatic, false);
  const count = remote.requests.length;
  disabled.startAutomatic(); await disabled.checkAutomatically(); assert.equal(remote.requests.length, count);
  await disabled.check(); assert.equal(disabled.snapshot().status, 'available', 'manual checks still work after opting out');
  assert.equal(disabled.snapshot().notificationVersion, null);
  assert.throws(() => disabled.setAutomatic('true'), /设置无效/); disabled.stopAutomatic();
});

test('automatic polling never replaces a busy download or a verified ready update', async t => {
  const { service, remote } = await connected(t);
  await service.check(); service.startAutomatic({ delay: 10000, interval: 1 });
  t.after(() => service.stopAutomatic());
  remote.holdDownloads = true;
  const downloading = service.download();
  await service.checkAutomatically(); assert.equal(service.snapshot().status, 'downloading');
  service.cancel(); await downloading; remote.holdDownloads = false;
  await service.download();
  const readyCount = remote.requests.length;
  await service.checkAutomatically(); assert.equal(service.snapshot().status, 'ready'); assert.equal(remote.requests.length, readyCount);
  assert.equal(remote.requests.filter(request => request.path.includes('/releases?')).length, 1);
});

test('untrusted redirects are rejected before following them', async t => {
  const { service, remote } = await connected(t); remote.redirect = 'https://example.invalid/token-leak';
  const state = await service.check(); assert.equal(state.status, 'error'); assert.match(state.message, /下载地址/);
});

test('corrupted compressed code is never activated and partial downloads are removed', async t => {
  const { service, remote, runtime } = await connected(t);
  await service.check(); remote.current.blobs.set(2, Buffer.alloc(remote.current.compressed.length, 1));
  assert.equal((await service.download()).status, 'error');
  assert.equal(runtime.readState().current, null);
  assert.equal(fs.readdirSync(runtime.root).some(file => file.includes('.download')), false);
  assert.throws(() => service.prepareApply());
});

test('a bad manifest signature prevents the code download', async t => {
  const { service, remote } = await connected(t);
  const forged = fixture(keys()); remote.current.blobs.set(1, forged.blobs.get(1));
  remote.current.release.assets[0].digest = `sha256:${policy.digest(forged.blobs.get(1))}`;
  assert.equal((await service.check()).status, 'error');
  assert.equal(remote.requests.some(item => item.path.endsWith('/assets/2')), false);
});

test('download cancellation can be retried and overlapping update operations are rejected', async t => {
  const { service, remote, runtime } = await connected(t); await service.check(); remote.holdDownloads = true;
  const download = service.download();
  await assert.rejects(() => service.check(), /正在进行/);
  await new Promise(resolve => setTimeout(resolve, 60)); service.cancel();
  assert.equal((await download).status, 'available'); assert.equal(runtime.readState().current, null);
  remote.holdDownloads = false; assert.equal((await service.download()).status, 'ready');
});

test('runtime changes require the signed installer and its bytes are rechecked before launch', async t => {
  for (const change of [{ electron: '46.0.0' }, { bootstrap: policy.BOOTSTRAP_VERSION + 1 }]) {
    const { service, runtime } = await connected(t, change);
    assert.equal((await service.check()).kind, 'installer'); assert.equal((await service.download()).status, 'ready');
    const ready = service.prepareApply(); assert.equal(ready.kind, 'installer');
    assert.ok(path.basename(ready.path).startsWith(`${UPDATE_PREFIX}-`));
    fs.appendFileSync(ready.path, 'tampered'); assert.throws(() => service.prepareApply()); assert.equal(runtime.readState().current, null);
  }
});

test('current or older releases never offer a downgrade or fetch payload metadata', async t => {
  const { service, remote } = await connected(t, { version: '0.11.2' });
  assert.equal((await service.check()).status, 'current');
  assert.equal(remote.requests.filter(item => item.path.startsWith('/repos/Irk2wd/Meki/')).length, 1);
  assert.equal(remote.requests.some(item => item.path.includes('/assets/')), false);
  await assert.rejects(() => service.download(), /检查更新/);
});

test('rate limits are visible and leave the application unchanged', async t => {
  const { service, remote, runtime } = await connected(t); remote.errorStatus = 403;
  assert.match((await service.check()).message, /请求受限/); assert.equal(runtime.readState().current, null);
  assert.ok(remote.requests.every(item => item.authorization === undefined));
});

test('a missing release is reported without falling back to another repository', async t => {
  const { service, remote, runtime } = await connected(t); remote.publicAvailable = false;
  const state = await service.check();
  assert.equal(state.status, 'error'); assert.match(state.message, /尚无/);
  assert.equal(remote.requests.length, 1);
  assert.match(remote.requests[0].path, /^\/repos\/Irk2wd\/Meki\/releases\?/);
  assert.equal(runtime.readState().current, null);
});

test('unrelated saved credentials are neither required nor sent during public updates', async t => {
  const { service, remote, runtime } = await connected(t);
  const saved = path.join(runtime.root, 'auth.json'), content = 'unreadable previous credentials';
  fs.writeFileSync(saved, content);
  assert.equal((await service.check()).status, 'available');
  assert.equal((await service.download()).status, 'ready');
  assert.ok(remote.requests.every(item => !item.authorization));
  assert.equal(fs.readFileSync(saved, 'utf8'), content);
});

test('the update fixture uses the application signing identity and canonical asset names', async t => {
  const pair = keys(), update = fixture(pair), runtime = setup(t, pair), remote = await server(update);
  t.after(() => remote.close());
  remote.releases = [{ ...update.release, assets: [
    ...update.release.assets.map(({ name, ...file }) => ({ ...file, name: name.replace(/^mekiR-/, 'Meki-'), id: file.id + 3 })),
    ...update.release.assets,
  ] }];
  const service = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }) });
  assert.equal((await service.check()).status, 'available');
  assert.equal(service.snapshot().repository, 'Irk2wd/Meki');
  assert.equal(service.snapshot().releaseUrl, `https://github.com/Irk2wd/Meki/releases/tag/v${update.manifest.version}`);
  assert.equal((await service.download()).status, 'ready');
  assert.equal(service.prepareApply().manifest.appId, APP_ID);
  assert.ok(remote.requests.every(item => !item.authorization));
  assert.ok(update.release.assets.every(item => item.name.startsWith(`${UPDATE_PREFIX}-`)));
  assert.deepEqual(remote.requests.filter(item => item.path.includes('/assets/')).map(item => item.path.split('/').pop()), ['1', '2']);
});

test('mekiR finds the newest research version across pages of Meki releases', async t => {
  const { pair, service, remote } = await connected(t, { version: '0.13.0' });
  remote.current.release.tag_name = 'mekir-v0.13.0';
  const combined = fixture(pair, { version: '0.12.0' });
  const mekiOnly = Array.from({ length: 20 }, (_, index) => {
    const { release } = fixture(pair, { version: `2.0.${index}` });
    return { ...release, assets: release.assets.map(file => ({ ...file, name: file.name.replace(/^mekiR-/, 'Meki-') })) };
  });
  remote.releases = [...mekiOnly, combined.release, remote.current.release];
  const state = await service.check();
  assert.equal(state.status, 'available');
  assert.equal(state.latestVersion, '0.13.0');
  assert.match(state.releaseUrl, /\/tag\/mekir-v0\.13\.0$/);
  assert.equal(remote.requests.filter(item => item.path.includes('/releases?')).length, 2);
  assert.equal((await service.download()).status, 'ready');
});

test('update repository and loopback test origin cannot be redirected by callers', () => {
  assert.throws(() => new GithubUpdates({ repository: 'attacker/updates' }));
  assert.throws(() => new GithubUpdates({ testOrigin: 'https://example.invalid' }));
  assert.throws(() => policy.releaseInfo(fixture(keys()).release, 'attacker/updates'));
});

test('an invalid public signature never falls back to a different release', async t => {
  const { service, remote } = await connected(t); remote.publicAvailable = true;
  const forged = fixture(keys()); remote.current.blobs.set(1, forged.blobs.get(1));
  remote.current.release.assets[0].digest = `sha256:${policy.digest(forged.blobs.get(1))}`;
  assert.match((await service.check()).message, /签名/);
  assert.equal(remote.requests.filter(item => item.path.includes('/releases?')).length, 1);
  assert.equal(remote.requests.some(item => item.path.endsWith('/assets/2')), false);
});

test('a Windows-only latest release keeps Mac updates on the newest complete Mac release', async t => {
  const pair = keys(), mac = fixture(pair, { platform: 'darwin' }), windows = fixture(pair, { platform: 'win32', version: '0.12.2' });
  const runtime = setup(t, pair, { platform: 'darwin', arch: 'arm64' }), remote = await server(mac);
  remote.releases = [windows.release, mac.release];
  t.after(() => remote.close());
  const service = new UpdateService({ runtime, network: new GithubUpdates({ testOrigin: remote.origin }) });
  assert.equal((await service.check()).status, 'available');
  assert.equal(service.snapshot().latestVersion, mac.manifest.version);
  assert.equal((await service.download()).status, 'ready');
  assert.equal(service.prepareApply().manifest.platform, 'darwin');
  runtime.version = mac.manifest.version;
  assert.equal((await service.check()).status, 'current');
});

test('startup tries a signed update, acknowledges it and rolls a failed next version back to the previous healthy code', t => {
  const pair = keys(), runtime = setup(t, pair), first = fixture(pair), second = fixture(pair, { version: '0.13.0', payload: Buffer.from('second update') });
  store(runtime, first); runtime.activate(first.manifest.asarSha256);
  assert.equal(runtime.selectStartup(), runtime.paths(first.manifest.asarSha256).archive); runtime.healthy();
  store(runtime, second); runtime.activate(second.manifest.asarSha256);
  assert.equal(runtime.selectStartup(), runtime.paths(second.manifest.asarSha256).archive);
  assert.equal(runtime.selectStartup(), runtime.paths(first.manifest.asarSha256).archive);
  assert.match(runtime.message, /回退/); runtime.healthy();
});

test('a changed cached archive or manifest is rejected before executing it', t => {
  const pair = keys(), runtime = setup(t, pair), update = fixture(pair);
  store(runtime, update); runtime.activate(update.manifest.asarSha256);
  fs.writeFileSync(runtime.paths(update.manifest.asarSha256).archive, 'broken');
  assert.equal(runtime.selectStartup(), null); assert.match(runtime.message, /校验/);
  assert.equal(runtime.readState().current, null);
});

test('a newer full installation supersedes an old code update and cache identifiers cannot escape their directory', t => {
  const pair = keys(), runtime = setup(t, pair), update = fixture(pair); store(runtime, update); runtime.activate(update.manifest.asarSha256);
  runtime.baseVersion = '0.13.0'; assert.equal(runtime.selectStartup(), null); assert.equal(runtime.readState().current, null);
  assert.throws(() => runtime.paths('../outside')); assert.throws(() => runtime.paths('A'.repeat(64)));
});

test('healthy startup keeps the current and rollback archives and prunes only obsolete update files', t => {
  const pair = keys(), runtime = setup(t, pair);
  const updates = [0, 1, 2].map(index => fixture(pair, { version: `0.12.${index}`, payload: Buffer.from(`application ${index}`) }));
  fs.writeFileSync(path.join(runtime.payloads, 'unrelated.txt'), 'keep');
  for (const update of updates) { store(runtime, update); runtime.activate(update.manifest.asarSha256); runtime.selectStartup(); runtime.healthy(); }
  assert.equal(fs.existsSync(runtime.paths(updates[0].manifest.asarSha256).archive), false);
  for (const update of updates.slice(1)) assert.ok(fs.existsSync(runtime.paths(update.manifest.asarSha256).archive));
  assert.equal(fs.readFileSync(path.join(runtime.payloads, 'unrelated.txt'), 'utf8'), 'keep');
});

test('release asset generation verifies the key, exact installer and archive, and rejects substituted artifacts', async t => {
  const { createUpdateAssets, verifyUpdateAssets } = await import('../scripts/update-assets.mjs');
  const pair = keys(), runtime = setup(t, pair), source = fixture(pair);
  const { asar, bytes, nativeIcon } = await applicationArchive(runtime.root, process.platform), installer = path.join(runtime.root, source.manifest.installer.name);
  fs.writeFileSync(installer, source.installer);
  const options = { directory: runtime.root, asar, installer, version: '0.12.0', platform: process.platform, electron: '45.0.0',
    signingKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), verificationKey: pair.publicKey };
  await assert.rejects(() => createUpdateAssets({ ...options, verificationKey: keys().publicKey }), /does not match/);
  const updateAssets = await createUpdateAssets(options);
  const build = { version: '0.12.0', platform: process.platform === 'win32' ? 'windows' : 'macos', asarSha256: policy.digest(bytes),
    installer: path.basename(installer), sha256: policy.digest(source.installer), updateAssets };
  const signed = await verifyUpdateAssets(build, runtime.root, pair.publicKey);
  assert.equal(signed.asarSha256, build.asarSha256); assert.equal(signed.nativeIcon, nativeIcon);
  await assert.rejects(() => verifyUpdateAssets({ ...build, updateAssets: [updateAssets[0], updateAssets[0]] }, runtime.root, pair.publicKey), /Missing/);
  fs.appendFileSync(installer, 'changed'); await assert.rejects(() => verifyUpdateAssets(build, runtime.root, pair.publicKey));
  fs.writeFileSync(installer, source.installer);
  fs.appendFileSync(path.join(runtime.root, source.manifest.payload.name), 'changed');
  await assert.rejects(() => verifyUpdateAssets(build, runtime.root, pair.publicKey), /checksum/);
});

test('each platform packages one canonical installer in the signed update fixture', async t => {
  const { createUpdateAssets, verifyUpdateAssets } = await import('../scripts/update-assets.mjs');
  const { installerName } = require('../electron/app-identity.cjs');
  for (const platform of ['win32', 'darwin']) {
    const pair = keys(), runtime = setup(t, pair), source = fixture(pair, { version: '1.0.0', platform });
    const { asar, bytes, nativeIcon } = await applicationArchive(runtime.root, platform), installer = path.join(runtime.root, installerName('1.0.0', platform));
    fs.writeFileSync(installer, source.installer);
    const updateAssets = await createUpdateAssets({ directory: runtime.root, asar, installer, version: '1.0.0', platform, electron: '45.0.0',
      signingKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), verificationKey: pair.publicKey });
    const canonical = policy.names('1.0.0', platform).installer;
    assert.equal(path.basename(installer), canonical);
    const build = { version: '1.0.0', platform: platform === 'win32' ? 'windows' : 'macos', installer: path.basename(installer),
      sha256: policy.digest(source.installer), asarSha256: policy.digest(bytes), updateAssets };
    const signed = await verifyUpdateAssets(build, runtime.root, pair.publicKey);
    assert.equal(signed.installer.name, canonical); assert.equal(signed.appId, APP_ID); assert.equal(signed.nativeIcon, nativeIcon);
    const generated = fs.readdirSync(runtime.root).filter(name => name.endsWith('.exe') || name.endsWith('.dmg'));
    assert.deepEqual(generated, [canonical]);
    await assert.rejects(verifyUpdateAssets({ ...build, installer: 'unexpected.exe' }, runtime.root, pair.publicKey), /installer name/);
    await assert.rejects(createUpdateAssets({ directory: runtime.root, asar, installer: path.join(runtime.root, 'unexpected.exe'), version: '1.0.0', platform, electron: '45.0.0',
      signingKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), verificationKey: pair.publicKey }), /installer name/);
    fs.writeFileSync(installer, Buffer.alloc(source.installer.length, 1));
    await assert.rejects(verifyUpdateAssets(build, runtime.root, pair.publicKey), /Primary installer/);
  }
});
