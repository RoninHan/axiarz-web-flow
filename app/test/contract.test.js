const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { contractCheck } = require('../modules/codegen/contract');

function makeDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tf-contract-')); }
function writeFiles(dir, files) {
  for (const [p, c] of Object.entries(files)) {
    const fp = path.join(dir, p);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    fs.writeFileSync(fp, c);
  }
}

const spec = {
  dataModels: [{ table: 'users' }, { table: 'tasks' }],
  apiContracts: [
    { method: 'GET', path: '/api/v1/projects' },
    { method: 'POST', path: '/api/v1/projects/:projectId/tasks' },
  ],
};

test('完整專案無契約缺失', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.get("/api/v1/projects"); app.post("/api/v1/projects/:projectId/tasks"); CREATE TABLE users; CREATE TABLE tasks;',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'public/app.js': 'void 0;',
    'package.json': '{}',
    '.gitignore': 'node_modules/\n.env\n*.db',
    'README.md': '# 專案',
  });
  assert.deepEqual(contractCheck(dir, spec), []);
});

test('工程化文件(.gitignore/README)缺失被偵測', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.get("/api/v1/projects"); CREATE TABLE users; CREATE TABLE tasks;',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'public/app.js': 'void 0;',
    'package.json': '{}',
  });
  const issues = contractCheck(dir, spec);
  assert.ok(issues.includes('缺 .gitignore'), issues.join(';'));
  assert.ok(issues.includes('缺 README.md'), issues.join(';'));
});

test('缺表與缺 API 被偵測', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.get("/api/v1/projects"); CREATE TABLE users;',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'package.json': '{}',
  });
  const issues = contractCheck(dir, spec);
  assert.ok(issues.includes('缺數據表 tasks'), issues.join(';'));
  assert.ok(issues.includes('缺 API POST /api/v1/projects/:projectId/tasks'), issues.join(';'));
});

test('缺必要文件被偵測', () => {
  const dir = makeDir();
  writeFiles(dir, { 'server.js': 'CREATE TABLE users; CREATE TABLE tasks;' });
  const issues = contractCheck(dir, spec);
  assert.ok(issues.includes('缺前端 public/index.html'));
  assert.ok(issues.includes('缺前端 public/style.css'));
  assert.ok(issues.includes('缺 package.json'));
});

test('路徑參數正規化(:projectId → :param)比對', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.post("/api/v1/projects/:param/tasks"); CREATE TABLE users; CREATE TABLE tasks;',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'package.json': '{}',
  });
  const issues = contractCheck(dir, spec);
  assert.ok(!issues.includes('缺 API POST /api/v1/projects/:projectId/tasks'), issues.join(';'));
});

test('方法不匹配被偵測(路徑在但方法錯)', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.get("/api/v1/projects"); CREATE TABLE users; CREATE TABLE tasks;',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'package.json': '{}',
  });
  // 契約要求 DELETE,代碼只有 GET
  const s = { dataModels: [], apiContracts: [{ method: 'DELETE', path: '/api/v1/projects' }] };
  assert.ok(contractCheck(dir, s).includes('缺 API DELETE /api/v1/projects'));
});

test('分層後端(routes/controllers/models 目錄)被契約檢查識別', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.use(require("./routes")); app.use(express.static("public"));',
    'db.js': 'CREATE TABLE users; CREATE TABLE tasks;',
    'routes/index.js': 'router.get("/api/v1/projects", projectsController.list); router.post("/api/v1/projects/:projectId/tasks", tasksController.create);',
    'controllers/projects.controller.js': 'exports.list=(req,res)=>res.status(200).json({});',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'public/app.js': 'void 0;',
    'package.json': '{}',
    '.gitignore': 'node_modules/',
    'README.md': '# x',
  });
  assert.deepEqual(contractCheck(dir, spec), []);
});

test('FastAPI 路由(@router.get 裝飾器)被契約檢查識別', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'main.py': 'from fastapi import FastAPI; app=FastAPI();',
    'database.py': 'CREATE TABLE users; CREATE TABLE tasks;',
    'routers/projects.py': '@router.get("/api/v1/projects")\n@router.post("/api/v1/projects/:projectId/tasks")',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'public/app.js': 'void 0;',
    'requirements.txt': 'fastapi\nuvicorn',
    '.gitignore': '__pycache__/',
    'README.md': '# x',
  });
  const pySpec = Object.assign({}, spec, { techStack: { selected: 'python' } });
  assert.deepEqual(contractCheck(dir, pySpec), []);
});

test('契約聲明語意狀態碼但代碼缺失 → 偵測', () => {
  const dir = makeDir();
  writeFiles(dir, {
    'server.js': 'app.post("/api/v1/projects"); CREATE TABLE users;',
    'public/index.html': '<html></html>',
    'public/style.css': 'body{}',
    'package.json': '{}',
  });
  const s = { dataModels: [{ table: 'users' }], apiContracts: [{ method: 'POST', path: '/api/v1/projects', response: { 201: 'Project', 404: 'error' } }] };
  const issues = contractCheck(dir, s);
  const issue = issues.find(i => i.includes('缺狀態碼'));
  assert.ok(issue, issues.join(';'));
  assert.ok(issue.includes('201') && issue.includes('404'), issue);
});
