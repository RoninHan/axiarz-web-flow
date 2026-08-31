import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { usePipeline } from '../store';
import StageActions from './StageActions';

export default function PipelineBar() {
  const { stages, activeStage, selectStage } = usePipeline();
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);
  const active = stages.find((stage) => stage.id === activeStage) || stages[0];

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);

  const choose = (id: number) => {
    selectStage(id);
    setOpen(false);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const availableStages = stages.filter((stage) => stage.status !== 'idle');
    const index = Math.max(0, availableStages.findIndex((stage) => stage.id === activeStage));
    if (event.key === 'Escape') { setOpen(false); return; }
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen((value) => !value); return; }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const offset = event.key === 'ArrowDown' ? 1 : -1;
      choose(availableStages[(index + offset + availableStages.length) % availableStages.length].id);
    }
  };

  return (
    <nav id="pipeline" className="pipeline" aria-label="开发流程阶段">
      <div className="stage-picker" ref={pickerRef}>
        <span>阶段</span>
        <button className="stage-picker-trigger" type="button" aria-label="选择开发流程阶段" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((value) => !value)} onKeyDown={onKeyDown}>
          <span>{active?.name}</span><ChevronDown aria-hidden="true" />
        </button>
        {open && <div className="stage-picker-menu" role="listbox" aria-label="开发流程阶段">
          {stages.map((stage) => {
            const unavailable = stage.status === 'idle';
            return <button type="button" role="option" aria-selected={stage.id === activeStage} aria-disabled={unavailable} disabled={unavailable} className={stage.id === activeStage ? 'active' : ''} key={stage.id} onClick={() => choose(stage.id)}>
              <Check aria-hidden="true" /><span>{stage.name}</span>{unavailable && <small>尚未到达</small>}
            </button>;
          })}
        </div>}
      </div>
      <StageActions />
    </nav>
  );
}
