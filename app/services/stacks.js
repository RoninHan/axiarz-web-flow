// 技術棧註冊表(多棧支援):生成/契約檢查/測試/預覽共用
// 目前支援:fullstack-js(Express+SQLite)、python(FastAPI+SQLite);其餘回退 fullstack-js
const STACKS = {
  'fullstack-js': {
    label: 'Express + SQLite',
    lang: 'node',
    entry: 'server.js',          // 契約檢查的入口檔
    depFile: 'package.json',     // 依賴檔(判斷是否需要安裝)
    installCmd: 'npm install --no-audit --no-fund',
    startCmd: 'npm start',
    testCmd: 'node --test',
    routeStyle: 'express',       // app.METHOD('path') / router.METHOD('path')
  },
  'python': {
    label: 'FastAPI + SQLite',
    lang: 'python',
    entry: 'main.py',
    depFile: 'requirements.txt',
    installCmd: 'pip install -r requirements.txt',
    startCmd: 'uvicorn main:app --host 127.0.0.1',
    testCmd: 'pytest',
    routeStyle: 'fastapi',       // @app.get('/path') / @router.get('/path')
  },
};

function resolveStack(key) {
  return STACKS[key] || STACKS['fullstack-js'];
}

module.exports = { STACKS, resolveStack };
