const { app } = require('electron');
const path = require('path');
app.setName('taskflow');
app.setPath('userData', path.join(app.getPath('appData'), 'taskflow'));
const engine = require('./modules/codegen/engine');
const workflow = require('./packages/application/workflow-store');

app.whenReady().then(async () => {
  const dir = path.resolve(process.argv[2] || '');
  if (!process.argv[2]) {
    console.error('用法: electron repair-project.cjs <项目目录>');
    app.exit(2);
    return;
  }
  try {
    const started = workflow.dispatchWorkflow(dir, { type: 'BEGIN_STAGE', stageId: 4, rerun: true }).state;
    console.log(`[Phase 4] attempt ${started.attempts[4]} started`);
    engine.setEventHandler((event) => {
      if (event.type === 'tool_execution_start') console.log(`[progress] ${event.toolName}`);
      if (event.type === 'quality_gate_step') console.log(`[gate] ${event.ok ? 'PASS' : 'FAIL'} ${event.name}`);
    });
    const result = await engine.generateCode(dir, { dir, operation: 'AI Coding 增量修复' });
    if (result.success) {
      workflow.dispatchWorkflow(dir, { type: 'STAGE_READY', stageId: 4, checksPassed: true });
      console.log(`[PASS] ${result.written.length} files, ${result.rounds} round(s)`);
      app.exit(0);
    } else {
      workflow.dispatchWorkflow(dir, { type: 'FAIL_STAGE', stageId: 4, error: result.contract.join('；') });
      console.error(`[FAIL] ${result.contract.join('\n')}`);
      app.exit(1);
    }
  } catch (error) {
    try {
      const state = workflow.loadWorkflow(dir);
      if (state.stages[4] === 'running') workflow.dispatchWorkflow(dir, { type: 'FAIL_STAGE', stageId: 4, error: error.message });
    } catch {}
    console.error(`[ERROR] ${error.message}`);
    app.exit(1);
  }
});
