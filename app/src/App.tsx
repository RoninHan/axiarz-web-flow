import { useEffect, useState } from 'react';
import Header from './components/Header';
import StartScreen from './components/StartScreen';
import PipelineBar from './components/PipelineBar';
import ArtifactPanel from './components/ArtifactPanel';
import ChatPanel from './components/ChatPanel';
import PromptCenter from './components/PromptCenter';
import TemplateCenter from './components/TemplateCenter';
import StackAdapterCenter from './components/StackAdapterCenter';
import Toast from './components/Toast';
import SideRail from './components/SideRail';
import ResourceExplorer from './components/ResourceExplorer';
import ExtensionsWorkbench from './components/ExtensionsWorkbench';
import SettingsWorkbench from './components/SettingsWorkbench';
import SourceControlWorkbench from './components/SourceControlWorkbench';
import GlobalStatusBar, { type EditorStatus } from './components/GlobalStatusBar';
import { getTaskflow } from './bridge';
import { pickProjectFolder, usePipeline } from './store';
import { useAgentStream } from './hooks/useAgentStream';
import { applyTheme, storedTheme, type AppTheme } from './theme';
import { applyExtensionTheme, refreshExtensionRuntime, storedExtensionTheme } from './extension-runtime';

export default function App() {
  const { currentProject, openProject } = usePipeline();
  const [workspaceView, setWorkspaceView] = useState<'home' | 'explorer' | 'source-control' | 'extensions' | 'settings'>('home');
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [adaptersOpen, setAdaptersOpen] = useState(false);
  const [editorStatus, setEditorStatus] = useState<EditorStatus>({ branch: 'main', language: '', line: 1, column: 1, dirty: false, file: '' });
  const syncStackAdapters = usePipeline((state) => state.syncStackAdapters);
  useAgentStream();
  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    void tf.getSettings().then((settings) => {
      const theme: AppTheme = settings.theme === 'light' ? 'light' : settings.theme === 'dark' ? 'dark' : storedTheme();
      applyTheme(theme);
      if (settings.modelReady !== true) setWorkspaceView('settings');
    }).catch(() => {});
  }, []);
  useEffect(() => { void refreshExtensionRuntime().then(() => applyExtensionTheme(storedExtensionTheme())).catch(() => {}); }, []);
  // Cmd+, 原生菜單 → 開啟設定
  useEffect(() => {
    const tf = getTaskflow();
    if (tf) {
      tf.onOpenSettings(() => setWorkspaceView('settings'));
      tf.onOpenTool((tool) => {
        if (tool === 'prompts') setPromptsOpen(true);
        if (tool === 'templates') setTemplatesOpen(true);
        if (tool === 'adapters') setAdaptersOpen(true);
      });
      tf.onMenuCommand((command) => {
        if (command === 'home') setWorkspaceView('home');
        if (command === 'explorer') setWorkspaceView('explorer');
        if (command === 'extensions') setWorkspaceView('extensions');
        if (command === 'source-control') setWorkspaceView('source-control');
        if (command === 'settings') setWorkspaceView('settings');
        if (command === 'open-workspace') void pickProjectFolder().then((dir) => { if (dir) openProject(dir); });
        window.dispatchEvent(new CustomEvent('taskflow:menu-command', { detail: command }));
      });
    }
  }, []);
  useEffect(() => {
    const open = () => setWorkspaceView('settings');
    window.addEventListener('taskflow:model-setup-required', open);
    return () => window.removeEventListener('taskflow:model-setup-required', open);
  }, []);
  useEffect(() => {
    const openAdapters = () => setAdaptersOpen(true);
    window.addEventListener('taskflow:open-stack-adapters', openAdapters);
    return () => window.removeEventListener('taskflow:open-stack-adapters', openAdapters);
  }, []);
  useEffect(() => { const tf = getTaskflow(); if (tf) void tfCallSafe(tf.listStackAdapters, syncStackAdapters); }, [syncStackAdapters]);
  useEffect(() => {
    const update = (event: Event) => setEditorStatus((event as CustomEvent<EditorStatus>).detail);
    window.addEventListener('taskflow:editor-status', update);
    return () => window.removeEventListener('taskflow:editor-status', update);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setPromptsOpen(false); setTemplatesOpen(false); setAdaptersOpen(false); }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'p') { event.preventDefault(); setPromptsOpen(true); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">跳到主要内容</a>
      <Header locationLabel={workspaceView === 'explorer' ? '文件' : workspaceView === 'source-control' ? '源代码管理' : workspaceView === 'extensions' ? '扩展' : workspaceView === 'settings' ? '设置' : '主页'} />
      <div className="workbench-shell">
        <SideRail
          activeView={workspaceView}
          onOpenHome={() => setWorkspaceView('home')}
          onOpenExplorer={() => setWorkspaceView('explorer')}
          onOpenSourceControl={() => setWorkspaceView('source-control')}
          onOpenExtensions={() => setWorkspaceView('extensions')}
          onOpenSettings={() => setWorkspaceView('settings')}
        />
        <div className="workspace-shell">
          <div className="workspace-content">
            {workspaceView === 'explorer' ? <ResourceExplorer /> : workspaceView === 'source-control' ? <SourceControlWorkbench /> : workspaceView === 'extensions' ? <ExtensionsWorkbench /> : workspaceView === 'settings' ? <SettingsWorkbench /> : <>
              {currentProject && <PipelineBar />}
              <div id="main" className="app-main">
                {currentProject ? <ArtifactPanel /> : <StartScreen />}
              </div>
            </>}
          </div>
          <ChatPanel />
        </div>
      </div>
      <PromptCenter open={promptsOpen} onClose={() => setPromptsOpen(false)} />
      <TemplateCenter open={templatesOpen} onClose={() => setTemplatesOpen(false)} />
      <StackAdapterCenter open={adaptersOpen} onClose={() => setAdaptersOpen(false)} />
      <Toast />
      <GlobalStatusBar status={editorStatus} />
    </div>
  );
}

async function tfCallSafe<T>(call: () => Promise<T>, accept: (value: T) => void) {
  try { accept(await call()); } catch { /* 桌面桥接未就绪时保留内置技术栈 */ }
}
