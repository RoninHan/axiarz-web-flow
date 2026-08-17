import { useState } from 'react';
import Header from './components/Header';
import StartScreen from './components/StartScreen';
import PipelineBar from './components/PipelineBar';
import ArtifactPanel from './components/ArtifactPanel';
import ChatPanel from './components/ChatPanel';
import SettingsModal from './components/SettingsModal';
import Toast from './components/Toast';
import { usePipeline } from './store';
import { useAgentStream } from './hooks/useAgentStream';

export default function App() {
  const { currentProject } = usePipeline();
  const [settingsOpen, setSettingsOpen] = useState(false);
  useAgentStream();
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
