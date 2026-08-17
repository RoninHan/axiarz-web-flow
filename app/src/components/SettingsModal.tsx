import { useEffect, useState } from 'react';
import { getTaskflow, tfCall } from '../bridge';

const LLM_PRESETS: Record<string, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  glm: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  kimi: { baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  anthropic: { baseUrl: '', model: 'claude-sonnet-4-20250514' },
};

export default function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [engine, setEngine] = useState('auto');
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('gpt-4o');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');

  useEffect(() => {
    if (!open) return;
    const tf = getTaskflow();
    if (!tf) return;
    tfCall(() => tf.getSettings())
      .then((s) => {
        const st = (s || {}) as Record<string, string>;
        setEngine(st.engine || 'auto');
        setProvider(st.provider || 'openai');
        setModel(st.model || LLM_PRESETS[st.provider || 'openai'].model);
        setBaseUrl(st.baseUrl || LLM_PRESETS[st.provider || 'openai'].baseUrl);
        setApiKey(st.apiKey || '');
      })
      .catch(() => {});
  }, [open]);

  const save = () => {
    const tf = getTaskflow();
    if (tf) {
      tfCall(() => tf.setSettings({ engine, provider, model, baseUrl, apiKey })).catch(() => {});
    }
    onClose();
  };

  if (!open) return null;
  return (
    <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-box">
        <h3>設定</h3>
        <div className="set-row"><label>引擎</label>
          <select value={engine} onChange={(e) => setEngine(e.target.value)}>
            <option value="auto">自動路由(預設)</option>
            <option value="prompt">自建 prompt(全部)</option>
            <option value="pi">pi 子進程(全部)</option>
          </select>
        </div>
        <div className="set-row"><label>Provider</label>
          <select value={provider} onChange={(e) => { const p = e.target.value; setProvider(p); setModel(LLM_PRESETS[p].model); setBaseUrl(LLM_PRESETS[p].baseUrl); }}>
            {Object.keys(LLM_PRESETS).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </div>
        <div className="set-row"><label>Model</label><input value={model} onChange={(e) => setModel(e.target.value)} /></div>
        <div className="set-row"><label>Base URL</label><input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} /></div>
        <div className="set-row"><label>API Key</label><input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} /></div>
        <div className="modal-actions">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={save}>儲存</button>
        </div>
      </div>
    </div>
  );
}
