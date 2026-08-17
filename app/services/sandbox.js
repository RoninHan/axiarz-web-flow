const { spawnSync } = require('child_process');

let detected;
function detectRuntime() {
  if (detected !== undefined) return detected;
  for (const runtime of ['docker', 'podman']) {
    const result = spawnSync(runtime, ['version'], { stdio: 'ignore', timeout: 3000 });
    if (!result.error && result.status === 0) return (detected = runtime);
  }
  detected = null;
  return detected;
}

function normalizePolicy(policy = {}) {
  const mode = ['off', 'prefer', 'strict'].includes(policy.mode) ? policy.mode : 'prefer';
  return {
    mode,
    runtime: Object.prototype.hasOwnProperty.call(policy, 'runtime') ? policy.runtime : detectRuntime(),
    image: policy.image || 'node:22-alpine',
    memory: policy.memory || '512m',
    cpus: String(policy.cpus || 1),
    pids: String(policy.pids || 128),
    network: policy.network || 'none',
    publish: Array.isArray(policy.publish) ? policy.publish : [],
    env: policy.env && typeof policy.env === 'object' ? policy.env : {},
    name: policy.name || null,
  };
}

function imageAvailable(runtime, image) {
  const result = spawnSync(runtime, ['image', 'inspect', image], { stdio: 'ignore', timeout: 3000 });
  return !result.error && result.status === 0;
}

function containerCommand(cmd, args, cwd, policy = {}) {
  const config = normalizePolicy(policy);
  if (config.mode === 'off') return { cmd, args, cwd, sandboxed: false };
  if (!config.runtime) {
    if (config.mode === 'strict') {
      const error = new Error('严格沙箱已启用，但未检测到可用的 Docker 或 Podman');
      error.code = 'SANDBOX_UNAVAILABLE';
      throw error;
    }
    return { cmd, args, cwd, sandboxed: false, warning: '未检测到 Docker/Podman，已降级为本机受控 Runner' };
  }
  if (!Object.prototype.hasOwnProperty.call(policy, 'runtime') && !imageAvailable(config.runtime, config.image)) {
    if (config.mode === 'strict') {
      const error = new Error(`严格沙箱镜像不可用：${config.image}，请先手动拉取镜像`);
      error.code = 'SANDBOX_IMAGE_UNAVAILABLE';
      throw error;
    }
    return { cmd, args, cwd, sandboxed: false, warning: `容器镜像 ${config.image} 尚未准备，已降级为本机受控 Runner` };
  }
  const executable = /node(?:\.exe)?$/.test(cmd) ? 'node' : cmd;
  const dockerArgs = [
    'run', '--rm', '--init', '--network', config.network, '--read-only',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', config.memory, '--cpus', config.cpus, '--pids-limit', config.pids,
    '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
    ...(config.name ? ['--name', config.name] : []),
    ...config.publish.flatMap((mapping) => ['-p', String(mapping)]),
    ...Object.entries(config.env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    '-v', `${cwd}:/workspace:rw`, '-w', '/workspace',
    config.image, executable, ...args,
  ];
  return { cmd: config.runtime, args: dockerArgs, cwd, sandboxed: true, runtime: config.runtime, image: config.image };
}

function resetRuntimeCache() { detected = undefined; }

module.exports = { detectRuntime, normalizePolicy, containerCommand, imageAvailable, resetRuntimeCache };
