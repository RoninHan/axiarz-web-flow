function xmlEscape(value) {
  return String(value == null ? '' : value).replace(/[<>&"']/g, (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[char]));
}

function contractJUnit(report) {
  const results = report.results || [];
  const duration = results.reduce((sum, result) => sum + (result.durationMs || 0), 0) / 1000;
  const cases = results.map((result) => {
    const name = `[${result.scenario}] ${result.method} ${result.endpoint || result.path}`;
    const failure = result.ok ? '' : `<failure message="${xmlEscape(result.issues.join('; '))}">${xmlEscape(JSON.stringify(result))}</failure>`;
    return `<testcase classname="TaskFlow.HTTPContract" name="${xmlEscape(name)}" time="${((result.durationMs || 0) / 1000).toFixed(3)}">${failure}</testcase>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><testsuite name="TaskFlow HTTP Contract" tests="${results.length}" failures="${report.fail || 0}" time="${duration.toFixed(3)}">${cases}</testsuite>`;
}

function contractSarif(report) {
  const failures = (report.results || []).filter((result) => !result.ok);
  return {
    version: '2.1.0',
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    runs: [{
      tool: { driver: { name: 'TaskFlow HTTP Contract', informationUri: 'https://github.com/taskflow/taskflow', rules: [] } },
      results: failures.map((result) => ({
        ruleId: `http-contract.${result.scenario}`,
        level: 'error',
        message: { text: `${result.method} ${result.endpoint || result.path}: ${result.issues.join('；')}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: '.taskflow/spec.json' } } }],
        properties: { scenario: result.scenario, actor: result.actor, tenantId: result.tenantId, status: result.status, expected: result.expected },
      })),
    }],
  };
}

module.exports = { contractJUnit, contractSarif, xmlEscape };
