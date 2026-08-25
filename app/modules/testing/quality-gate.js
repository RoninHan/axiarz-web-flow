const fs = require('fs');
const path = require('path');

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory() && ['node_modules', 'vendor', 'target', 'build', 'dist', '.git', '.taskflow'].includes(entry.name)) return [];
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

function assessTestQuality(dir, adapter) {
  const roots = adapter && Array.isArray(adapter.roots) ? adapter.roots : ['tests'];
  const files = [...new Set(roots.flatMap((root) => walk(path.join(dir, root))))]
    .filter((file) => /\.(?:[cm]?[jt]s|py|java|kt|php|go|rs)$/i.test(file))
    .filter((file) => adapter && adapter.id === 'go' ? /_test\.go$/i.test(file) : adapter && adapter.id === 'cargo' ? true : /(?:^|[\\/])(?:tests?|__tests__|src[\\/]test)(?:[\\/]|$)|\.(?:test|spec)\.[^.]+$/i.test(file));
  const issues = [];
  let tests = 0;
  let assertions = 0;
  let skipped = 0;
  let focused = 0;
  let tautologies = 0;

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    const ext = path.extname(file).toLowerCase(); const isPy = ext === '.py';
    const testPattern = isPy ? /\bdef\s+test_[A-Za-z0-9_]+\s*\(/g : ext === '.java' || ext === '.kt' ? /@Test\b/g : ext === '.php' ? /\bfunction\s+test[A-Za-z0-9_]*\s*\(|#\[Test\]/g : ext === '.go' ? /\bfunc\s+Test[A-Za-z0-9_]*\s*\(/g : ext === '.rs' ? /#\[test\]/g : /\b(?:test|it)\s*\(/g;
    const assertionPattern = isPy ? /\bassert\s+[^\n]+/g : ext === '.java' || ext === '.kt' ? /\bassert[A-Z][A-Za-z]+\s*\(/g : ext === '.php' ? /\b(?:assert|self::assert|\$this->assert)[A-Za-z]*\s*\(/g : ext === '.go' ? /\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail)\s*\(/g : ext === '.rs' ? /\bassert(?:_eq|_ne)?!\s*\(/g : /\b(?:assert(?:\.[A-Za-z]+)?|expect)\s*\(/g;
    tests += (source.match(testPattern) || []).length; assertions += (source.match(assertionPattern) || []).length;
    skipped += (source.match(isPy ? /@(?:pytest\.mark\.skip|unittest\.skip)|pytest\.skip\s*\(/g : /\b(?:test|it|describe)\.skip\s*\(|@Disabled\b|#\[ignore\]/g) || []).length;
    focused += (source.match(isPy ? /-k\s+\S+/g : /\b(?:test|it|describe)\.only\s*\(/g) || []).length;
    tautologies += (source.match(isPy ? /\bassert\s+(?:True|1\s*==\s*1)\b/g : /\bassert(?:\.ok)?\s*\(\s*true\s*\)|\bassert\.(?:equal|strictEqual)\s*\(\s*(true|1)\s*,\s*\1\s*\)/g) || []).length;
  }

  if (!files.length) issues.push(`${roots.join('、')} 下没有可执行测试文件`);
  if (!tests) issues.push('没有识别到任何测试用例');
  if (!assertions) issues.push('测试中没有有效断言');
  if (skipped) issues.push(`存在 ${skipped} 个跳过的测试`);
  if (focused) issues.push(`存在 ${focused} 个 only/聚焦测试，会漏跑其余用例`);
  if (tautologies) issues.push(`存在 ${tautologies} 个恒真断言`);
  return { ok: issues.length === 0, files: files.map((file) => path.relative(dir, file)), tests, assertions, skipped, focused, tautologies, issues };
}

module.exports = { assessTestQuality };
