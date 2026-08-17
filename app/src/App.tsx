import { useEffect, useState } from 'react';
import Header from './components/Header';
import StartScreen from './components/StartScreen';
import PipelineBar from './components/PipelineBar';
import ArtifactPanel from './components/ArtifactPanel';
import ChatPanel from './components/ChatPanel';
import SettingsModal from './components/SettingsModal';
import Toast from './components/Toast';
import { getTaskflow } from './bridge';
import { usePipeline } from './store';
import { useAgentStream } from './hooks/useAgentStream';

export default function App() {
  const { currentProject } = usePipeline();
  const [settingsOpen, setSettingsOpen] = useState(false);
  useAgentStream();
  // Cmd+, 原生菜單 → 開啟設定
  useEffect(() => {
    const tf = getTaskflow();
    if (tf) tf.onOpenSettings(() => setSettingsOpen(true));
  }, []);
  return (
    <div className="app-shell">
      <Header onOpenSettings={() => setSettingsOpen(true)} />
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
      <Toast />
    </div>
  );
}
