const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { createWorkerExecutor } = require('../../packages/agent-sdk');

const WORKER_ROOT = path.join(__dirname, 'workers');
const STAGE_WORKER_PATH = path.join(WORKER_ROOT, 'stage-worker.js');
const GENERIC_CODING_WORKER_PATH = path.join(WORKER_ROOT, 'generic-coding-worker.js');

function fileSha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function createStageWorkerExecutor(options = {}) {
  return createVerifiedWorkerExecutor(STAGE_WORKER_PATH, options);
}

function createVerifiedWorkerExecutor(modulePath, options = {}) {
  return createWorkerExecutor({
    modulePath,
    trustedRoots: [WORKER_ROOT],
    moduleSha256: fileSha256(modulePath),
    killTimeoutMs: options.killTimeoutMs,
  });
}

function createGenericCodingWorkerExecutor(options = {}) {
  return createVerifiedWorkerExecutor(GENERIC_CODING_WORKER_PATH, options);
}

module.exports = {
  WORKER_ROOT,
  STAGE_WORKER_PATH,
  GENERIC_CODING_WORKER_PATH,
  fileSha256,
  createVerifiedWorkerExecutor,
  createStageWorkerExecutor,
  createGenericCodingWorkerExecutor,
};
