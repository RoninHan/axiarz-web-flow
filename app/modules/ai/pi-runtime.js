const fs = require('fs');
const path = require('path');

function bundledRuntime(root, platform = process.platform) {
  if (!root) return null;
  const node = path.join(root, 'node_modules', 'node', 'bin', platform === 'win32' ? 'node.exe' : 'node');
  const cli = path.join(root, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'cli.js');
  return fs.existsSync(node) && fs.existsSync(cli) ? { bin: node, prefixArgs: [cli], source: 'bundled', root } : null;
}

function resolvePiRuntime(options = {}) {
  const env = options.env || process.env;
  if (env.TASKFLOW_PI_BIN) return { bin: env.TASKFLOW_PI_BIN, prefixArgs: [], source: 'environment' };
  const roots = options.roots || [
    options.resourcesPath && path.join(options.resourcesPath, 'pi-runtime'),
    path.join(__dirname, '..', '..', 'resources', 'pi-runtime'),
  ];
  for (const root of roots.filter(Boolean)) {
    const runtime = bundledRuntime(root, options.platform);
    if (runtime) return runtime;
  }
  return { bin: 'pi', prefixArgs: [], source: 'path' };
}

function runtimeLabel(runtime) {
  return runtime.source === 'bundled' ? `內建 pi (${runtime.root})` : runtime.source === 'environment' ? 'TASKFLOW_PI_BIN' : '系統 PATH';
}

module.exports = { bundledRuntime, resolvePiRuntime, runtimeLabel };
