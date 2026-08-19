import RequirementStage from './stages/RequirementStage';
import SpecStage from './stages/SpecStage';
import UIConfirmStage from './stages/UIConfirmStage';
import CodeStage from './stages/CodeStage';
import TestStage from './stages/TestStage';
import ReviewStage from './stages/ReviewStage';
import StageActions from './StageActions';
import { usePipeline } from '../store';

export default function ArtifactPanel() {
  const { activeStage, stages } = usePipeline();
  const s = stages.find((x) => x.id === activeStage);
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
          <span className="stage-heading">{s?.name}</span>
          <StageActions />
        </div>
        {render()}
      </div>
    </section>
  );
}
