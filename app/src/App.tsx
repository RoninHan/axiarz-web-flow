import Header from './components/Header';
import StartScreen from './components/StartScreen';
import PipelineBar from './components/PipelineBar';
import ArtifactPanel from './components/ArtifactPanel';
import { usePipeline } from './store';

export default function App() {
  const { currentProject } = usePipeline();
  return (
    <div className="app-shell">
      <Header />
      {!currentProject ? (
        <StartScreen />
      ) : (
        <>
          <PipelineBar />
          <div id="main" className="app-main">
            <ArtifactPanel />
          </div>
        </>
      )}
    </div>
  );
}
