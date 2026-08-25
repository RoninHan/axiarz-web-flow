const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function resultKey(result) {
  return [result.scenario, result.actor || '', result.tenantId || '', result.method, result.path].join('|');
}

async function runWithRetries(run, maxRetries = 1) {
  const attempts = [];
  const retries = Math.max(0, Math.min(3, Number(maxRetries) || 0));
  for (let index = 0; index <= retries; index++) {
    const report = await run(index + 1);
    attempts.push(report);
    if (!report.fail) break;
  }
  const final = attempts[attempts.length - 1];
  const previouslyFailed = new Set(attempts.slice(0, -1).flatMap((report) => report.results.filter((result) => !result.ok).map(resultKey)));
  const results = final.results.map((result) => ({ ...result, flaky: result.ok && previouslyFailed.has(resultKey(result)) }));
  return { ...final, results, attempts: attempts.length, flaky: results.filter((result) => result.flaky).length };
}

function historyEntry(report, at = new Date().toISOString()) {
  return {
    at,
    pass: report.pass,
    fail: report.fail,
    flaky: report.flaky || 0,
    attempts: report.attempts || 1,
    durationMs: (report.results || []).reduce((sum, result) => sum + (result.durationMs || 0), 0),
  };
}

function saveHistory(dir, report, limit = 50) {
  const stateDir = path.join(dir, '.taskflow');
  const file = path.join(stateDir, 'http-contract-history.json');
  fs.mkdirSync(stateDir, { recursive: true });
  let history = [];
  try { history = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  if (!Array.isArray(history)) history = [];
  history = [...history, historyEntry(report)].slice(-Math.max(1, limit));
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(history, null, 2));
  fs.renameSync(temp, file);
  return history;
}

module.exports = { resultKey, runWithRetries, historyEntry, saveHistory };
