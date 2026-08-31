import { useEffect, useState } from 'react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';

const LLM_PRESETS: Record<string, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  glm: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  kimi: { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  mimo: { baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5' },
  anthropic: { baseUrl: '', model: 'claude-sonnet-4-20250514' },
};

export default function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const currentProject = usePipeline((state) => state.currentProject);
  const [engine, setEngine] = useState('auto');
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('gpt-4o');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [encryptionAvailable, setEncryptionAvailable] = useState(true);
  const [keyStorage, setKeyStorage] = useState<'system' | 'session'>('system');
  const [stageModels, setStageModels] = useState<Record<string, string>>({ analysis: '', design: '', designVision: '', code: '', test: '', review: '' });
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const tf = getTaskflow();
    if (!tf) return;
    tfCall(() => tf.getSettings())
      .then((s) => {
        const st = (s || {}) as Record<string, unknown>;
        const savedProvider = typeof st.provider === 'string' ? st.provider : 'openai';
        setEngine(typeof st.engine === 'string' ? st.engine : 'auto');
        setProvider(savedProvider);
        setModel(typeof st.model === 'string' ? st.model : LLM_PRESETS[savedProvider].model);
        setBaseUrl(typeof st.baseUrl === 'string' ? st.baseUrl : LLM_PRESETS[savedProvider].baseUrl);
        setApiKey(typeof st.apiKey === 'string' ? st.apiKey : '');
        setEncryptionAvailable(st.encryptionAvailable !== false);
        setKeyStorage(st.encryptionAvailable === false ? 'session' : (st.keyStorage === 'session' ? 'session' : 'system'));
        if (st.stageModels && typeof st.stageModels === 'object') setStageModels((current) => ({ ...current, ...(st.stageModels as Record<string, string>) }));
      })
      .catch(() => {});
  }, [open]);

  const save = async () => {
    const tf = getTaskflow();
    if (tf) {
      try { await tfCall(() => tf.setSettings({ engine, provider, model, baseUrl, apiKey, keyStorage, stageModels })); }
      catch (e) { setError((e as Error).message); return; }
    }
    onClose();
  };
  const testConnection = async () => {
    const tf = getTaskflow(); if (!tf) return;
    setTesting(true); setTestResult('');
    try {
      const result = await tfCall(() => tf.testSettings({ provider, model, baseUrl, apiKey }));
      setTestResult(result.ok ? `连接成功 · ${result.model} · ${result.durationMs}ms` : `连接失败 · ${result.error}`);
    } catch (e) { setTestResult(`连接失败 · ${(e as Error).message}`); }
    finally { setTesting(false); }
  };
  const exportDiagnostics = async () => {
    const tf = getTaskflow(); if (!tf || !currentProject) { setError('请先打开工作区'); return; }
    try { const result = await tfCall(() => tf.exportDiagnostics(currentProject)); if (!result.canceled) setError(`诊断包已导出：${result.path}`); }
    catch (e) { setError((e as Error).message); }
  };
  const selectProvider = async (nextProvider: string) => {
    const preset = LLM_PRESETS[nextProvider];
    if (!preset) return;
    setProvider(nextProvider); setModel(preset.model); setBaseUrl(preset.baseUrl); setApiKey(''); setTestResult('');
    const tf = getTaskflow();
    if (!tf) return;
    try { const result = await tfCall(() => tf.getProviderApiKey(nextProvider)); setApiKey(result.apiKey || ''); } catch {}
  };

  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-box">
        <h3>設定</h3>
        <div className="set-row"><label>引擎</label>
          <select value={engine} onChange={(e) => setEngine(e.target.value)}>
            <option value="auto">TaskFlow Agent 自动路由（默认）</option>
            <option value="taskflow">TaskFlow Agent Harness</option>
            <option value="prompt">结构化 Prompt 兼容模式</option>
            <option value="pi">Pi 兼容模式</option>
          </select>
        </div>
        <div className="set-row"><label>Provider</label>
          <select value={provider} onChange={(e) => void selectProvider(e.target.value)}>
            {Object.keys(LLM_PRESETS).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <div className="set-row"><label>Model</label><input value={model} onChange={(e) => setModel(e.target.value)} /></div>
        <div className="set-row"><label>Base URL</label><input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></div>
        <div className="set-row"><label>API Key</label><input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></div>
        <div className="settings-section-title">阶段模型路由 <small>留空即使用默认模型</small></div>
        {([['analysis', '需求 / 规格'], ['design', 'UI 设计生成'], ['designVision', 'UI 视觉评审'], ['code', 'AI Coding'], ['test', 'AI Test'], ['review', 'AI Review']] as const).map(([key, label]) => <div className="set-row compact" key={key}><label>{label}</label><input placeholder={model} value={stageModels[key]} onChange={(e) => setStageModels({ ...stageModels, [key]: e.target.value })} /></div>)}
        <div className="set-row"><label>密钥存储</label><select value={keyStorage} onChange={(e) => setKeyStorage(e.target.value as 'system' | 'session')}><option value="system" disabled={!encryptionAvailable}>系统安全存储</option><option value="session">仅当前会话</option></select></div>
        <div className={`security-note ${encryptionAvailable ? 'ok' : 'warn'}`}>{encryptionAvailable ? 'API Key 将由系统钥匙串加密，不会明文写入磁盘。' : '系统钥匙串不可用：API Key 仅保存在当前进程内，退出后清除。'}</div>
        {testResult && <div className={`security-note ${testResult.startsWith('连接成功') ? 'ok' : 'warn'}`}>{testResult}</div>}
        {error && <div className="settings-error">{error}</div>}
        <div className="modal-actions">
          <button className="btn" disabled={testing || !apiKey} onClick={() => void testConnection()}>{testing ? '测试中…' : '测试连接'}</button>
          <button className="btn" onClick={() => void exportDiagnostics()}>导出诊断包</button>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={() => void save()}>儲存</button>
        </div>
      </div>
    </div>
  );
}
