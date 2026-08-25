const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

function javascriptFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) return javascriptFiles(target);
    return entry.isFile() && entry.name.endsWith('.js') ? [target] : [];
  });
}

test('legacy flat services directory is not reintroduced', () => {
  assert.equal(fs.existsSync(path.join(root, 'services')), false);
});

test('infrastructure does not depend on product modules', () => {
  const violations = javascriptFiles(path.join(root, 'infrastructure'))
    .filter((file) => /require\(['"][^'"]*modules\//.test(fs.readFileSync(file, 'utf8')))
    .map((file) => path.relative(root, file));
  assert.deepEqual(violations, []);
});

test('desktop package includes all architecture layers', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(manifest.build.files.includes('modules/**/*'));
  assert.ok(manifest.build.files.includes('infrastructure/**/*'));
  assert.ok(manifest.build.files.includes('packages/**/*'));
});
