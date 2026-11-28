'use strict';
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const http = require('node:http');
const path = require('node:path');
const { names, digest, BOOTSTRAP_VERSION } = require('../electron/update-policy.cjs');
const { nativeIconHash } = require('../electron/app-icon.cjs');
const { APP_ID } = require('../electron/app-identity.cjs');

function keys() {
  const pair = crypto.generateKeyPairSync('ed25519');
  return { privateKey: pair.privateKey, publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }) };
}
function fixture(pair, { appId = APP_ID, version = '0.12.0', platform = process.platform, electron = '45.0.0', payload = Buffer.from('synthetic application'), bootstrap = BOOTSTRAP_VERSION,
  nativeIcon = nativeIconHash(path.resolve(__dirname, '..'), platform) } = {}) {
  const files = names(version, platform), compressed = zlib.gzipSync(payload), installer = Buffer.from('synthetic installer; never execute');
  const manifest = { appId, version, bootstrap, electron, platform, arch: platform === 'darwin' ? 'universal' : 'x64', nativeIcon,
    asarSize: payload.length, asarSha256: digest(payload), payload: { name: files.payload, size: compressed.length, sha256: digest(compressed) },
    installer: { name: files.installer, size: installer.length, sha256: digest(installer) } };
  const body = Buffer.from(JSON.stringify(manifest)), envelope = { schema: 1, body: body.toString('base64'), signature: crypto.sign(null, body, pair.privateKey).toString('base64') };
  const blobs = new Map([[1, Buffer.from(JSON.stringify(envelope))], [2, compressed], [3, installer]]);
  const beta = version.includes('-beta.');
  const release = { tag_name: `${beta ? 'mekir-' : ''}v${version}`, published_at: '2026-10-29T00:00:00Z', draft: false, prerelease: beta, body: '更新说明 <script>window.untrustedRelease=true</script>',
    assets: [files.manifest, files.payload, files.installer].map((name, index) => ({ id: index + 1, name, state: 'uploaded', size: blobs.get(index + 1).length, digest: `sha256:${digest(blobs.get(index + 1))}` })) };
  return { manifest, envelope, payload, compressed, installer, blobs, release };
}
async function server(initial) {
  const context = { current: initial, requests: [], holdDownloads: false, errorStatus: null, redirect: null, publicAvailable: true, releases: null };
  const instance = http.createServer(async (request, response) => {
    if (request.url === '/__fixture_ready__') { response.writeHead(204).end(); return; }
    context.requests.push({ path: request.url, authorization: request.headers.authorization });
    if (request.url.startsWith('/updates/')) {
      const { current } = context;
      const mirror = request.url.startsWith('/updates/beta/') ? context.betaMirror : context.mirror;
      const { manifest, payload, installer } = names(current.manifest.version, current.manifest.platform);
      if (mirror && [`/updates/latest/${manifest}`, `/updates/beta/${manifest}`].includes(request.url)) {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(mirror)); return;
      }
      const bytes = new Map([
        [`/updates/releases/${current.release.tag_name}/${payload}`, context.mirrorBytes || current.compressed],
        [`/updates/releases/${current.release.tag_name}/${installer}`, current.installer],
      ]).get(request.url);
      if (!bytes) { response.writeHead(404).end(); return; }
      response.setHeader('Content-Length', bytes.length);
      if (context.holdMirror) response.write(bytes.subarray(0, 1));
      else response.end(bytes);
      return;
    }
    if (request.url.startsWith('/repos/')) {
      if (!request.url.startsWith('/repos/Irk2wd/Meki/') || !context.publicAvailable) { response.writeHead(404).end(); return; }
      if (request.headers.authorization) { response.writeHead(401).end(); return; }
      if (context.errorStatus) { response.writeHead(context.errorStatus).end(); return; }
      if (request.url.includes('/releases/tags/')) {
        if (!request.url.endsWith('/releases/tags/' + context.current.release.tag_name)) { response.writeHead(404).end(); return; }
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(context.current.release)); return;
      }
      if (request.url.includes('/releases?')) {
        const { searchParams } = new URL(request.url, context.origin);
        const size = Number(searchParams.get('per_page')), page = Number(searchParams.get('page'));
        const releases = context.releases || [context.current.release];
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(releases.slice((page - 1) * size, page * size))); return;
      }
      const id = Number(request.url.split('/').pop());
      response.writeHead(302, { Location: context.redirect || `/blob/${id}` }).end(); return;
    }
    const bytes = context.current.blobs.get(Number(request.url.split('/').pop()));
    if (!bytes) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Length', bytes.length);
    if (context.holdDownloads && request.url === '/blob/2') {
      // Keep cancellation tests pending until the client actually aborts the request.
      response.write(bytes.subarray(0, 1));
    } else response.end(bytes);
  });
  context.close = () => new Promise(resolve => { instance.closeAllConnections(); instance.close(resolve); });
  for (let attempt = 0; attempt < 16; attempt++) {
    await new Promise(resolve => instance.listen(0, '127.0.0.1', resolve));
    context.origin = `http://127.0.0.1:${instance.address().port}`;
    try {
      // listen(0) can choose a port rejected by Fetch, including 6665–6669.
      // Check readiness before starting the app; only retry that port-policy case.
      const response = await fetch(`${context.origin}/__fixture_ready__`, { signal: AbortSignal.timeout(5000) });
      await response.body?.cancel(); return context;
    } catch (error) {
      await context.close();
      if (error.cause?.message !== 'bad port' || attempt === 15) throw error;
    }
  }
}
module.exports = { keys, fixture, server };
