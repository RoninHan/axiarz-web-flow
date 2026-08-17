const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { applyCommand, migrateLegacyState } = require('../domain/workflow');

const STATE_DIR = '.taskflow';

function files(dir) {
  const root = path.join(dir, STATE_DIR);
  return {
    root,
    workflow: path.join(root, 'workflow.json'),
    events: path.join(root, 'events.jsonl'),
  };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function loadWorkflow(dir) {
  const fp = files(dir);
  const existing = readJson(fp.workflow);
  if (existing && existing.schemaVersion === 1) return existing;
  const legacy = readJson(path.join(fp.root, 'state.json'));
  const state = migrateLegacyState(path.basename(dir), legacy, new Date().toISOString());
  writeAtomic(fp.workflow, state);
  return state;
}

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function dispatchWorkflow(dir, command, options = {}) {
  const current = loadWorkflow(dir);
  const now = options.now || new Date().toISOString();
  const id = options.id || crypto.randomUUID();
  const result = applyCommand(current, command, { now, eventId: id, jobId: options.jobId || crypto.randomUUID() });
  const fp = files(dir);
  writeAtomic(fp.workflow, result.state);
  fs.appendFileSync(fp.events, JSON.stringify(result.event) + '\n');
  return result;
}

function readEvents(dir) {
  try {
    return fs.readFileSync(files(dir).events, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch { return []; }
}

module.exports = { loadWorkflow, dispatchWorkflow, readEvents, writeAtomic };
