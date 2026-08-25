import { useEffect, useState } from 'react';
import Header from './components/Header';
import StartScreen from './components/StartScreen';
import PipelineBar from './components/PipelineBar';
import ArtifactPanel from './components/ArtifactPanel';
import ChatPanel from './components/ChatPanel';
import SettingsModal from './components/SettingsModal';
import PromptCenter from './components/PromptCenter';
import WorkspaceInsights from './components/WorkspaceInsights';
import TemplateCenter from './components/TemplateCenter';
import StackAdapterCenter from './components/StackAdapterCenter';
import Toast from './components/Toast';
import { getTaskflow } from './bridge';
import { usePipeline } from './store';
import { useAgentStream } from './hooks/useAgentStream';

export default function App() {
  const { currentProject } = usePipeline();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [adaptersOpen, setAdaptersOpen] = useState(false);
  const syncStackAdapters = usePipeline((state) => state.syncStackAdapters);
  useAgentStream();
  // Cmd+, 原生菜單 → 開啟設定
  useEffect(() => {
    const tf = getTaskflow();
    if (tf) {
      tf.onOpenSettings(() => setSettingsOpen(true));
      tf.onOpenTool((tool) => {
        if (tool === 'prompts') setPromptsOpen(true);
        if (tool === 'insights') setInsightsOpen(true);
        if (tool === 'templates') setTemplatesOpen(true);
        if (tool === 'adapters') setAdaptersOpen(true);
      });
    }
  }, []);
  useEffect(() => {
    const openAdapters = () => setAdaptersOpen(true);
    window.addEventListener('taskflow:open-stack-adapters', openAdapters);
    return () => window.removeEventListener('taskflow:open-stack-adapters', openAdapters);
  }, []);
  useEffect(() => { const tf = getTaskflow(); if (tf) void tfCallSafe(tf.listStackAdapters, syncStackAdapters); }, [syncStackAdapters]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setSettingsOpen(false); setPromptsOpen(false); setInsightsOpen(false); setTemplatesOpen(false); setAdaptersOpen(false); }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setInsightsOpen(true); }
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'p') { event.preventDefault(); setPromptsOpen(true); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">跳到主要内容</a>
      <Header />
      {!currentProject ? (
        <StartScreen />
      ) : (
        <>
          <PipelineBar />
          <div id="main" className="app-main">
            <ArtifactPanel />
            <ChatPanel />
          </div>
        </>
      )}
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <PromptCenter open={promptsOpen} onClose={() => setPromptsOpen(false)} />
      <WorkspaceInsights open={insightsOpen} onClose={() => setInsightsOpen(false)} />
      <TemplateCenter open={templatesOpen} onClose={() => setTemplatesOpen(false)} />
      <StackAdapterCenter open={adaptersOpen} onClose={() => setAdaptersOpen(false)} />
      <Toast />
    </div>
  );
}

async function tfCallSafe<T>(call: () => Promise<T>, accept: (value: T) => void) {
  try { accept(await call()); } catch { /* 桌面桥接未就绪时保留内置技术栈 */ }
}
