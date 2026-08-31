import { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { usePipeline } from '../../store';

// Phase 0:只展示真實生成頁面；元素級微調在完成安全、可回驗的編輯鏈路前暫時下線。
export default function UIConfirmStage() {
  const { designQuality } = usePipeline();
  const [zoom, setZoom] = useState(100);
  const [fullscreen, setFullscreen] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  return (
    <div className="body">
      {designQuality?.previewDataUrl ? <div className={`design-preview-shell${fullscreen ? ' fullscreen' : ''}`}>
        <div className="design-preview-toolbar">
          <b>设计画布</b>
          <span className="muted">{designQuality.previewRoot?.width || 0} × {designQuality.previewRoot?.height || 0}</span>
          <div className="design-preview-actions">
            <button className="btn small" onClick={() => setZoom(Math.max(50, zoom - 25))} aria-label="缩小">−</button>
            <button className="btn small" onClick={() => setZoom(100)}>适应宽度</button>
            <button className="btn small icon-only" onClick={() => setZoom(Math.min(200, zoom + 25))} aria-label="放大"><Plus aria-hidden="true" /></button>
            <button className="btn small" onClick={() => previewRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}>回到顶部</button>
            <button className="btn small" onClick={() => setFullscreen(!fullscreen)}>{fullscreen ? '退出全屏' : '全屏查看'}</button>
          </div>
        </div>
        <div ref={previewRef} className="design-preview native-design-preview">
          <img style={{ width: `${zoom}%` }} src={designQuality.previewDataUrl} alt="OpenPencil 原生设计预览" />
        </div>
      </div> : !designQuality && (
        <div className="design-preview-empty">正在规划页面并生成 OpenPencil 原生设计…</div>
      )}
      {designQuality && designQuality.previewValid === false && <div className="design-preview-warning">
        <b>OpenPencil 视觉预览不可用</b>
        <span>{designQuality.previewError}</span>
        <small>请点击“重跑”重新生成原生设计；无效布局不会进入 AI Coding。</small>
      </div>}
      <div className="hint muted">右侧指令会直接修改 OpenPencil 节点并刷新预览；确认后，第四步 AI Coding 才会生成真正的前端和后端代码。</div>
    </div>
  );
}
