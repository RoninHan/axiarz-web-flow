const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const marketplace = require('../modules/extensions/marketplace');

test('Open VSX 市场支持搜索、校验安装、启停和卸载', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-marketplace-'));
  const zip = new AdmZip();
  zip.addFile('extension/package.json', Buffer.from(JSON.stringify({ name: 'quality', publisher: 'demo', version: '1.2.3', contributes: { languages: [{ id: 'quality', extensions: ['.quality'] }], snippets: [{ language: 'quality', path: './snippets.json' }] } })));
  zip.addFile('extension/snippets.json', Buffer.from(JSON.stringify({ Hello: { prefix: 'hello', body: ['Hello ${1:world}', '$0'] } })));
  const archive = zip.toBuffer();
  const sha256 = crypto.createHash('sha256').update(archive).digest('hex');
  const metadata = {
    namespace: 'demo', name: 'quality', displayName: 'Quality Tools', version: '1.2.3', description: 'Quality extension',
    verified: true, downloadCount: 1200, averageRating: 4.5, reviewCount: 8, categories: ['Linters'], tags: ['quality'],
    files: {
      download: 'https://open-vsx.org/api/demo/quality/1.2.3/file/demo.quality-1.2.3.vsix',
      sha256: 'https://open-vsx.org/api/demo/quality/1.2.3/file/demo.quality-1.2.3.sha256',
      icon: 'https://open-vsx.org/api/demo/quality/1.2.3/file/icon.png',
    },
  };
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const target = String(url);
    if (target.includes('/api/-/search')) return new Response(JSON.stringify({ extensions: [metadata], offset: 0, totalSize: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (target.endsWith('.vsix')) return new Response(archive, { status: 200, headers: { 'content-length': String(archive.length) } });
    if (target.endsWith('.sha256')) return new Response(`${sha256}  demo.quality-1.2.3.vsix\n`, { status: 200 });
    if (target.includes('/api/demo/quality/')) return new Response(JSON.stringify(metadata), { status: 200, headers: { 'content-type': 'application/json' } });
    return new Response('not found', { status: 404 });
  };

  try {
    marketplace.configure(root);
    const searched = await marketplace.search({ query: 'quality', offset: 0, size: 20 });
    assert.equal(searched.total, 1);
    assert.equal(searched.entries[0].id, 'demo.quality');
    assert.equal(searched.entries[0].verified, true);

    const installed = await marketplace.install('demo', 'quality', '1.2.3');
    assert.equal(installed.id, 'demo.quality');
    assert.equal(installed.packageSha256, sha256);
    assert.equal(installed.packageBytes, archive.length);
    assert.equal('packagePath' in installed, false);
    assert.equal(marketplace.list().length, 1);
    assert.ok(fs.readdirSync(path.join(root, 'extension-packages', 'demo.quality')).length >= 2);
    assert.equal(installed.contributions.languages, 1);
    assert.equal(marketplace.runtimeCatalog().snippets.length, 1);

    assert.equal(marketplace.setEnabled('demo', 'quality', false).enabled, false);
    assert.equal(marketplace.remove('demo', 'quality').removed, true);
    assert.equal(marketplace.list().length, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Open VSX 安装拒绝哈希不一致的包', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tf-marketplace-hash-'));
  const metadata = {
    namespace: 'demo', name: 'unsafe', displayName: 'Unsafe', version: '1.0.0', files: {
      download: 'https://open-vsx.org/api/demo/unsafe/1.0.0/file/unsafe.vsix',
      sha256: 'https://open-vsx.org/api/demo/unsafe/1.0.0/file/unsafe.sha256',
    },
  };
  const originalFetch = global.fetch;
  global.fetch = async (url) => String(url).endsWith('.vsix')
    ? new Response('tampered', { status: 200 })
    : String(url).endsWith('.sha256')
      ? new Response('0'.repeat(64), { status: 200 })
      : new Response(JSON.stringify(metadata), { status: 200 });
  try {
    marketplace.configure(root);
    await assert.rejects(() => marketplace.install('demo', 'unsafe', '1.0.0'), /SHA-256/);
    assert.equal(marketplace.list().length, 0);
  } finally {
    global.fetch = originalFetch;
  }
});
