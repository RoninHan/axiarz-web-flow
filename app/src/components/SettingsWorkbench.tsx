import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bot, Check, Circle, Cpu, Database, Download, Eye, EyeOff, Gauge, KeyRound, Moon, Palette, Save, Settings2, ShieldCheck, Sun, TestTube2 } from 'lucide-react';
import anthropicLogo from '@lobehub/icons-static-svg/icons/anthropic.svg';
import chatGlmLogo from '@lobehub/icons-static-svg/icons/chatglm-color.svg';
import deepSeekLogo from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import kimiLogo from '@lobehub/icons-static-svg/icons/kimi-color.svg';
import openAiLogo from '@lobehub/icons-static-svg/icons/openai.svg';
import xiaomiMiMoLogo from '@lobehub/icons-static-svg/icons/xiaomimimo.svg';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';
import { applyTheme, storedTheme, type AppTheme } from '../theme';
import { applyExtensionTheme, extensionCatalog, refreshExtensionRuntime, storedExtensionTheme } from '../extension-runtime';

type SettingsTab = 'models' | 'agent' | 'appearance' | 'advanced';
type ProviderPreset = { id: string; name: string; baseUrl: string; model: string; models: string[]; icon: ReactNode; tone: string };

const PROVIDERS: ProviderPreset[] = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', models: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'], icon: <img src={deepSeekLogo} alt="" />, tone: 'deepseek' },
  { id: 'anthropic', name: 'Anthropic', baseUrl: '', model: 'claude-sonnet-4-20250514', models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'], icon: <img src={anthropicLogo} alt="" />, tone: 'anthropic' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', models: ['gpt-4o', 'gpt-4.1', 'o3'], icon: <img src={openAiLogo} alt="" />, tone: 'openai' },
  { id: 'glm', name: 'GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash', models: ['glm-4-flash', 'glm-4-plus', 'glm-4-air'], icon: <img src={chatGlmLogo} alt="" />, tone: 'glm' },
  { id: 'kimi', name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'], icon: <img src={kimiLogo} alt="" />, tone: 'kimi' },
  { id: 'mimo', name: '小米 MiMo', baseUrl: 'https://api.xiaomimimo.com/v1', model: 'mimo-v2.5', models: ['mimo-v2.5', 'mimo-v2.5-pro'], icon: <img src={xiaomiMiMoLogo} alt="" />, tone: 'mimo' },
];

const STAGE_ROUTES = [['analysis', '需求 / 规格'], ['design', 'UI 设计生成'], ['designVision', 'UI 视觉评审'], ['code', 'AI Coding'], ['test', 'AI Test'], ['review', 'AI Review']] as const;

export default function SettingsWorkbench() {
  const currentProject = usePipeline((state) => state.currentProject);
  const showToast = usePipeline((state) => state.showToast);
  const [tab, setTab] = useState<SettingsTab>('models');
  const [engine, setEngine] = useState('auto');
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('gpt-4o');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [encryptionAvailable, setEncryptionAvailable] = useState(true);
  const [keyStorage, setKeyStorage] = useState<'system' | 'session'>('system');
  const [stageModels, setStageModels] = useState<Record<string, string>>({ analysis: '', design: '', designVision: '', code: '', test: '', review: '' });
  const [temperature, setTemperature] = useState(0.3);
  const [maxTokens, setMaxTokens] = useState(8192);
  const [compactExplorer, setCompactExplorer] = useState(true);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [theme, setTheme] = useState<AppTheme>(storedTheme());
  const [extensionTheme, setExtensionTheme] = useState(storedExtensionTheme());
  const [extensionThemes, setExtensionThemes] = useState(extensionCatalog().themes);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState('');
  const [modelReady, setModelReady] = useState(false);
  const [error, setError] = useState('');
  const providerKeyRequest = useRef(0);

  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    void tfCall(() => tf.getSettings()).then((raw) => {
      const value = (raw || {}) as Record<string, unknown>;
      const savedProvider = typeof value.provider === 'string' ? value.provider : 'openai';
      const preset = PROVIDERS.find((item) => item.id === savedProvider) || PROVIDERS[2];
      setEngine(typeof value.engine === 'string' ? value.engine : 'auto');
      setProvider(savedProvider);
      setModel(typeof value.model === 'string' ? value.model : preset.model);
      setBaseUrl(typeof value.baseUrl === 'string' ? value.baseUrl : preset.baseUrl);
      setApiKey(typeof value.apiKey === 'string' ? value.apiKey : '');
      setModelReady(value.modelReady === true);
      setEncryptionAvailable(value.encryptionAvailable !== false);
      setKeyStorage(value.encryptionAvailable === false ? 'session' : value.keyStorage === 'session' ? 'session' : 'system');
      setTemperature(Math.min(typeof value.temperature === 'number' ? value.temperature : 0.3, savedProvider === 'mimo' ? 1.5 : 2));
      setMaxTokens(Math.min(typeof value.maxTokens === 'number' ? value.maxTokens : 8192, savedProvider === 'mimo' ? 131072 : 32768));
      setCompactExplorer(value.compactExplorer !== false);
      setReduceMotion(value.reduceMotion === true);
      const savedTheme: AppTheme = value.theme === 'light' ? 'light' : 'dark';
      setTheme(savedTheme); applyTheme(savedTheme);
      if (value.stageModels && typeof value.stageModels === 'object') setStageModels((current) => ({ ...current, ...(value.stageModels as Record<string, string>) }));
    }).catch(() => {});
  }, []);
  useEffect(() => { void refreshExtensionRuntime().then((catalog) => setExtensionThemes(catalog.themes)).catch(() => {}); }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('reduce-motion', reduceMotion);
    document.documentElement.classList.toggle('compact-explorer', compactExplorer);
    applyTheme(theme);
    if (extensionTheme) applyExtensionTheme(extensionTheme);
  }, [reduceMotion, compactExplorer, theme, extensionTheme]);

  const selectProvider = (nextProvider: string) => {
    const preset = PROVIDERS.find((item) => item.id === nextProvider);
    if (!preset) return;
    setProvider(preset.id); setModel(preset.model); setBaseUrl(preset.baseUrl); setApiKey(''); setShowKey(false); setTestResult(''); setModelReady(false);
    if (nextProvider === 'mimo') setTemperature((value) => Math.min(value, 1.5));
    setMaxTokens((value) => Math.min(value, nextProvider === 'mimo' ? 131072 : 32768));
    const request = ++providerKeyRequest.current;
    const tf = getTaskflow();
    if (tf) void tfCall(() => tf.getProviderApiKey(nextProvider)).then((result) => {
      if (request === providerKeyRequest.current) setApiKey(result.apiKey || '');
    }).catch(() => {});
  };
  const save = async () => {
    const tf = getTaskflow(); setSaving(true); setError('');
    try {
      if (tf) await tfCall(() => tf.setSettings({ engine, provider, model, baseUrl, apiKey, keyStorage, stageModels, temperature, maxTokens, compactExplorer, reduceMotion, theme }));
      showToast('设置已保存');
    } catch (saveError) { setError((saveError as Error).message); }
    finally { setSaving(false); }
  };
  const testConnection = async () => {
    const tf = getTaskflow(); if (!tf) return;
    setTesting(true); setTestResult('');
    try {
      await tfCall(() => tf.setSettings({ engine, provider, model, baseUrl, apiKey, keyStorage, stageModels, temperature, maxTokens, compactExplorer, reduceMotion, theme }));
      const result = await tfCall(() => tf.testSettings({ provider, model, baseUrl, apiKey, temperature, maxTokens }));
      setModelReady(result.ok);
      setTestResult(result.ok ? `连接成功 · ${result.model} · ${result.durationMs}ms` : `连接失败 · ${result.error}`);
    } catch (testError) { setTestResult(`连接失败 · ${(testError as Error).message}`); }
    finally { setTesting(false); }
  };
  const exportDiagnostics = async () => {
    const tf = getTaskflow();
    if (!tf || !currentProject) { setError('请先打开工作区'); return; }
    try { const result = await tfCall(() => tf.exportDiagnostics(currentProject)); if (!result.canceled) showToast(`诊断包已导出：${result.path}`); }
    catch (exportError) { setError((exportError as Error).message); }
  };
  const preset = PROVIDERS.find((item) => item.id === provider) || PROVIDERS[0];
  const routeModelOptions = [...new Set([model, ...preset.models, ...Object.values(stageModels).filter(Boolean)])];
  const automaticVisionModel = provider === 'deepseek' ? 'deepseek-v4-flash-vision-exp' : provider === 'mimo' ? 'mimo-v2.5' : '';
  const maximumTemperature = provider === 'mimo' ? 1.5 : 2;
  const maximumTokens = provider === 'mimo' ? 131072 : 32768;

  return <main id="main" className="settings-workbench">
    <aside className="settings-nav">
      <div className="settings-nav-title">设置</div>
      <button className={tab === 'models' ? 'active' : ''} onClick={() => setTab('models')}><Cpu aria-hidden="true" />模型配置</button>
      <button className={tab === 'agent' ? 'active' : ''} onClick={() => setTab('agent')}><Bot aria-hidden="true" />Agent 设置</button>
      <button className={tab === 'appearance' ? 'active' : ''} onClick={() => setTab('appearance')}><Palette aria-hidden="true" />外观</button>
      <button className={tab === 'advanced' ? 'active' : ''} onClick={() => setTab('advanced')}><Settings2 aria-hidden="true" />高级</button>
    </aside>
    <section className="settings-content">
      <div className="settings-scroll">
        {tab === 'models' && <>
          <div className="settings-page-head"><h1>模型配置</h1><p>选择 AI 供应商与模型，并填写对应的 API Key。</p></div>
          <div className={`settings-notice ${modelReady ? 'success' : 'warning'} onboarding-model-gate`}>{modelReady ? '模型已验证，可以运行 AI 工作流。' : '开始之前：必须配置至少一个模型并点击“测试连接”，连接成功后才能运行任何 AI 阶段。'}</div>
          <SettingsLabel>供应商</SettingsLabel>
          <div className="provider-grid">{PROVIDERS.map((item) => <button className={`provider-card ${provider === item.id ? 'active' : ''}`} key={item.id} onClick={() => selectProvider(item.id)}>
            <span className={`provider-icon ${item.tone}`}>{item.icon}</span><span><b>{item.name}</b><small>{item.models.length} 个模型</small></span>{provider === item.id && <Check className="provider-check" aria-hidden="true" />}
          </button>)}</div>
          <div className="settings-field-grid">
            <label><span>{preset.name} 模型</span><input list={`models-${preset.id}`} value={model} onChange={(event) => { setModel(event.target.value); setModelReady(false); }} /><datalist id={`models-${preset.id}`}>{preset.models.map((item) => <option value={item} key={item} />)}</datalist></label>
            <label className="wide"><span>{preset.name} API Key</span><div className="secret-input"><input type={showKey ? 'text' : 'password'} value={apiKey} onChange={(event) => { setApiKey(event.target.value); setModelReady(false); }} placeholder="输入 API Key" /><button aria-label={showKey ? '隐藏 API Key' : '显示 API Key'} onClick={() => setShowKey((value) => !value)}>{showKey ? <EyeOff /> : <Eye />}</button></div><small>Key 仅存储在本地，不会上传至任何 TaskFlow 服务器。</small></label>
            <label className="wide"><span>Base URL</span><input value={baseUrl} onChange={(event) => { setBaseUrl(event.target.value); setModelReady(false); }} /></label>
          </div>
          <div className="settings-divider" />
          <div className="settings-section-head"><h2>生成参数</h2><button className="btn" disabled={testing || !apiKey} onClick={() => void testConnection()}><TestTube2 aria-hidden="true" />{testing ? '测试中…' : '测试连接'}</button></div>
          <label className="range-setting"><span>Temperature <b>{temperature.toFixed(1)}</b></span><input type="range" min="0" max={maximumTemperature} step="0.1" value={Math.min(temperature, maximumTemperature)} onChange={(event) => setTemperature(Number(event.target.value))} /><small><span>精确 0.0</span><span>平衡 1.0</span><span>创意 {maximumTemperature.toFixed(1)}</span></small></label>
          <label className="range-setting"><span>Max Tokens <b>{maxTokens.toLocaleString()}</b></span><input type="range" min="1024" max={maximumTokens} step="1024" value={Math.min(maxTokens, maximumTokens)} onChange={(event) => setMaxTokens(Number(event.target.value))} /><small><span>1,024</span><span>{Math.round(maximumTokens / 2).toLocaleString()}</span><span>{maximumTokens.toLocaleString()}</span></small></label>
          {testResult && <div className={`settings-notice ${testResult.startsWith('连接成功') ? 'success' : 'warning'}`}>{testResult}</div>}
        </>}
        {tab === 'agent' && <>
          <div className="settings-page-head"><h1>Agent 设置</h1><p>配置执行引擎以及不同阶段使用的模型。</p></div>
          <SettingsLabel>执行引擎</SettingsLabel>
          <div className="engine-options">{[['auto', 'TaskFlow Agent 自动路由', '根据任务类型选择最佳执行方式'], ['taskflow', 'TaskFlow Agent Harness', '使用受控工具循环与质量门禁'], ['prompt', '结构化 Prompt 兼容模式', '适合兼容 OpenAI 格式模型'], ['pi', 'Pi 兼容模式', '通过内置 Pi Runtime 执行']] .map(([id, name, description]) => <button className={engine === id ? 'active' : ''} key={id} onClick={() => setEngine(id)}><span>{engine === id ? <Check /> : <Circle />}</span><b>{name}</b><small>{description}</small></button>)}</div>
          <div className="settings-divider" />
          <SettingsLabel>阶段模型路由 <small>留空时使用默认模型</small></SettingsLabel>
          <div className="stage-model-grid">{STAGE_ROUTES.map(([key, label]) => <label key={key}><span>{label}</span><select value={stageModels[key]} onChange={(event) => setStageModels({ ...stageModels, [key]: event.target.value })}><option value="">{key === 'designVision' && automaticVisionModel ? `自动使用 ${automaticVisionModel}` : `使用默认模型（${model}）`}</option>{routeModelOptions.map((item) => <option value={item} key={item}>{item}</option>)}</select></label>)}</div>
        </>}
        {tab === 'appearance' && <>
          <div className="settings-page-head"><h1>外观</h1><p>调整工作台的信息密度和动态效果。</p></div>
          <SettingsLabel>颜色主题</SettingsLabel>
          <div className="theme-options">
            <button className={theme === 'dark' ? 'active' : ''} onClick={() => setTheme('dark')} aria-pressed={theme === 'dark'}><ThemePreview theme="dark" /><span><Moon aria-hidden="true" /><b>Dark</b><small>深色工作台</small></span>{theme === 'dark' && <Check className="theme-check" aria-hidden="true" />}</button>
            <button className={theme === 'light' ? 'active' : ''} onClick={() => setTheme('light')} aria-pressed={theme === 'light'}><ThemePreview theme="light" /><span><Sun aria-hidden="true" /><b>Light</b><small>浅色工作台</small></span>{theme === 'light' && <Check className="theme-check" aria-hidden="true" />}</button>
          </div>
          {extensionThemes.length > 0 && <label className="extension-theme-select"><span><b>已安装的扩展主题</b><small>来自已启用的 Open VSX 扩展</small></span><select value={extensionTheme} onChange={(event) => { setExtensionTheme(event.target.value); applyExtensionTheme(event.target.value); }}><option value="">使用内置主题</option>{extensionThemes.map((item) => <option value={item.id} key={item.id}>{item.label}</option>)}</select></label>}
          <div className="settings-toggle-row"><div><b>紧凑资源管理器</b><span>减小文件行高，让更多文件同时可见。</span></div><button className={`switch ${compactExplorer ? 'on' : ''}`} role="switch" aria-checked={compactExplorer} onClick={() => setCompactExplorer((value) => !value)}><span /></button></div>
          <div className="settings-toggle-row"><div><b>减少动态效果</b><span>关闭加载旋转以外的大部分界面动画。</span></div><button className={`switch ${reduceMotion ? 'on' : ''}`} role="switch" aria-checked={reduceMotion} onClick={() => setReduceMotion((value) => !value)}><span /></button></div>
        </>}
        {tab === 'advanced' && <>
          <div className="settings-page-head"><h1>高级</h1><p>管理密钥存储、诊断信息和运行环境。</p></div>
          <div className="advanced-setting-card"><ShieldCheck aria-hidden="true" /><div><b>API Key 安全存储</b><p>{encryptionAvailable ? '系统钥匙串可用，密钥会加密后保存。' : '系统钥匙串不可用，密钥只能保存在当前会话。'}</p><select value={keyStorage} onChange={(event) => setKeyStorage(event.target.value as 'system' | 'session')}><option value="system" disabled={!encryptionAvailable}>系统安全存储</option><option value="session">仅当前会话</option></select></div></div>
          <div className="advanced-setting-card"><Database aria-hidden="true" /><div><b>工作区诊断</b><p>导出脱敏后的运行日志、环境信息和质量报告，不包含 API Key。</p><button className="btn" onClick={() => void exportDiagnostics()}><Download aria-hidden="true" />导出诊断包</button></div></div>
          <div className="advanced-setting-card"><Gauge aria-hidden="true" /><div><b>当前工作区</b><p>{currentProject || '尚未打开工作区'}</p></div></div>
        </>}
        {error && <div className="settings-notice warning">{error}</div>}
      </div>
      <footer className="settings-footer"><span><KeyRound aria-hidden="true" />设置保存在本机</span><button className="btn primary" disabled={saving} onClick={() => void save()}><Save aria-hidden="true" />{saving ? '保存中…' : '保存设置'}</button></footer>
    </section>
  </main>;
}

function SettingsLabel({ children }: { children: ReactNode }) { return <div className="settings-label">{children}</div>; }

function ThemePreview({ theme }: { theme: AppTheme }) {
  return <span className={`theme-preview ${theme}`}><i /><span><i /><i /><i /></span><main><i /><i /><i /><i /></main></span>;
}
