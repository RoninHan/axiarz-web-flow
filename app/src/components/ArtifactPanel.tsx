import RequirementStage from './stages/RequirementStage';
import SpecStage from './stages/SpecStage';
import UIConfirmStage from './stages/UIConfirmStage';
import CodeStage from './stages/CodeStage';
import TestStage from './stages/TestStage';
import ReviewStage from './stages/ReviewStage';
import StageActions from './StageActions';
import { usePipeline } from '../store';

export default function ArtifactPanel() {
  const { activeStage, stages, revertTo } = usePipeline();
  const s = stages.find((x) => x.id === activeStage);
  const canGoBack = !!s && s.id > 1 && stages.some((stage) => stage.id < s.id && (stage.status === 'done' || stage.status === 'review'));
  const render = () => {
    switch (activeStage) {
      case 1: return <RequirementStage />;
      case 2: return <SpecStage />;
      case 3: return <UIConfirmStage />;
      case 4: return <CodeStage />;
      case 5: return <TestStage />;
      case 6: return <ReviewStage />;
      default: return null;
    }
  };
  return (
    <section id="artifact" className="artifact">
      <div className="card">
        <div className="head">
          <div className="stage-title-group">
            {canGoBack && <button className="stage-back" aria-label="返回上一阶段" title="返回上一阶段" onClick={() => revertTo(Math.max(1, s!.id - 1))}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
            </button>}
            <span className="stage-heading">{s?.name}</span>
          </div>
          <StageActions />
        </div>
        {render()}
      </div>
    </section>
  );
}
