// 遷自 index.html 的 mock 資料(瀏覽器演示模式用;桌面模式走真實 IPC)

export const EXAMPLES = [
  { label: '待辦事項 API', text: '一個極簡待辦事項 API:列出 / 新增 / 勾選完成待辦。單一資料表 todos(id、標題 title、是否完成 done、建立時間 createdAt),RESTful,本機 SQLite,純 HTML 前端。' },
  { label: '內部工單系統', text: '一個內部工單系統:員工登入、提交工單、主管分派與處理、狀態追蹤(待處理 / 處理中 / 已關閉)、列表分頁與統計儀表板。含角色權限(員工 / 主管 / 管理員)。' },
];

export interface SpecFeature { id: string; name: string; desc: string; priority: string; dependsOn?: string[]; acceptanceCriteria?: string[]; }
export interface SpecField { name: string; type: string; cons: string[]; fk: string; enumVals: string; }
export interface SpecModel { name: string; fields: SpecField[]; featureIds?: string[]; }
export interface SpecApi { method: string; path: string; req: string; resp: string; auth: string; featureIds?: string[]; }
export interface StackOpt { id: string; label: string; frontend: string; backend: string; db: string; auth: string; custom?: boolean; }
export interface DeployOpt { id: string; label: string; desc: string; custom?: boolean; }

export const MOCK_FEATURES: SpecFeature[] = [
  { id: 'F-01', name: '用戶註冊 / 登入', desc: 'JWT 認證,密碼 bcrypt 存儲', priority: 'P0' },
  { id: 'F-02', name: '專案 CRUD', desc: '僅管理員可建立/刪除專案', priority: 'P0' },
  { id: 'F-03', name: '任務 CRUD', desc: '含指派、截止日期、優先級', priority: 'P0' },
  { id: 'F-04', name: '任務看板', desc: '依狀態分欄,拖拽改狀態', priority: 'P1' },
  { id: 'F-05', name: '儀表板統計', desc: '任務完成率、逾期數', priority: 'P1' },
  { id: 'F-06', name: '角色權限', desc: 'admin / member,成員只讀他人任務', priority: 'P0' },
];

export const MOCK_MODELS: SpecModel[] = [
  { name: 'users', fields: [
    { name: 'id', type: 'uuid', cons: ['pk'], fk: '', enumVals: '' },
    { name: 'email', type: 'string', cons: ['nn', 'uq'], fk: '', enumVals: '' },
    { name: 'passwordHash', type: 'string', cons: ['nn'], fk: '', enumVals: '' },
    { name: 'role', type: 'enum', cons: ['nn'], fk: '', enumVals: 'ADMIN, MEMBER' },
    { name: 'createdAt', type: 'datetime', cons: ['def'], fk: '', enumVals: '' },
  ] },
  { name: 'projects', fields: [
    { name: 'id', type: 'uuid', cons: ['pk'], fk: '', enumVals: '' },
    { name: 'name', type: 'string', cons: ['nn'], fk: '', enumVals: '' },
    { name: 'ownerId', type: 'uuid', cons: ['nn'], fk: 'users.id', enumVals: '' },
    { name: 'createdAt', type: 'datetime', cons: ['def'], fk: '', enumVals: '' },
  ] },
  { name: 'tasks', fields: [
    { name: 'id', type: 'uuid', cons: ['pk'], fk: '', enumVals: '' },
    { name: 'projectId', type: 'uuid', cons: ['nn'], fk: 'projects.id', enumVals: '' },
    { name: 'assigneeId', type: 'uuid', cons: [], fk: 'users.id', enumVals: '' },
    { name: 'title', type: 'string', cons: ['nn'], fk: '', enumVals: '' },
    { name: 'status', type: 'enum', cons: ['nn'], fk: '', enumVals: 'TODO, IN_PROGRESS, DONE' },
    { name: 'priority', type: 'enum', cons: ['nn'], fk: '', enumVals: 'LOW, MEDIUM, HIGH' },
  ] },
];

export const MOCK_APIS: SpecApi[] = [
  { method: 'POST', path: '/api/v1/auth/login', req: '{"email":"string","password":"string"}', resp: '200/401', auth: 'none' },
  { method: 'GET', path: '/api/v1/projects', req: '?page&limit', resp: '200', auth: 'member+' },
  { method: 'POST', path: '/api/v1/projects', req: '{"name":"string"}', resp: '201', auth: 'admin' },
  { method: 'GET', path: '/api/v1/projects/:projectId', req: '—', resp: '200/404', auth: 'member+' },
  { method: 'POST', path: '/api/v1/projects/:projectId/tasks', req: '{"title":"string","assigneeId":"string?"}', resp: '201/404', auth: 'member+' },
  { method: 'PATCH', path: '/api/v1/tasks/:taskId', req: '{"status":"string?"}', resp: '200/403/404', auth: 'assignee/admin' },
  { method: 'GET', path: '/api/v1/stats', req: '?projectId', resp: '200', auth: 'member+' },
];

export const MOCK_STACKS: StackOpt[] = [
  { id: 'fullstack-js', label: 'JS 全棧', frontend: 'React + Vite', backend: 'Node.js + Express', db: 'Postgres + Prisma', auth: 'JWT' },
  { id: 'next', label: 'Next.js 全棧', frontend: 'Next.js (App Router)', backend: 'Next.js API Routes', db: 'Postgres + Prisma', auth: 'NextAuth' },
  { id: 'python', label: 'Python 全棧', frontend: 'React + Vite', backend: 'FastAPI', db: 'SQLite + SQLAlchemy', auth: 'JWT' },
  { id: 'custom', label: '自訂技術棧', frontend: '', backend: '', db: '', auth: '', custom: true },
];

export const MOCK_DEPLOYS: DeployOpt[] = [
  { id: 'local', label: '本機運行', desc: 'localhost 直接跑,零雲基建' },
  { id: 'vercel', label: 'Vercel', desc: '前端部署 Vercel' },
  { id: 'docker', label: 'Docker', desc: '容器化部署' },
  { id: 'custom', label: '自訂部署', desc: '', custom: true },
];

export const MOCK_FILES: Record<string, string> = {
  'server.js': 'const express = require("express");\nconst app = express();\napp.use(express.json());\n// 路由…\napp.listen(3000, () => console.log("listening on http://127.0.0.1:3000"));',
  'db.js': 'const Database = require("better-sqlite3");\nconst db = new Database("data.db");\n// CREATE TABLE users / projects / tasks…',
  'public/index.html': '<!doctype html>\n<html><head><link rel="stylesheet" href="style.css"></head>\n<body><div id="app"></div><script src="app.js"></script></body></html>',
  'public/app.js': '// fetch 後端 API,渲染看板…',
};

export const MOCK_TESTS = { pass: 24, fail: 1, code: 1, rounds: 1, output: '# pass 24\n# fail 1\n✗ 任務權限檢查(PATCH /api/v1/tasks/:taskId)' };

export const MOCK_FINDINGS = [
  { severity: 'high', file: 'server.js', line: '47', desc: '錯誤響應未統一 JSON 格式,應集中處理並返回 {error} 結構' },
  { severity: 'mid', file: 'db.js', line: '12', desc: '資料表缺少索引,列表查詢可能緩慢' },
  { severity: 'low', file: 'public/app.js', line: '33', desc: '表單提交未做非空校驗' },
];
