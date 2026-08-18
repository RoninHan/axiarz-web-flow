import { useEffect, useState } from 'react';
import { getTaskflow } from '../../bridge';
import { usePipeline } from '../../store';

// Phase 0:只展示真實生成頁面；元素級微調在完成安全、可回驗的編輯鏈路前暫時下線。
export default function UIConfirmStage() {
  const { designQuality } = usePipeline();
  const [openPencil, setOpenPencil] = useState<{ available: boolean; version: string | null; error: string | null } | null>(null);
  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    tf.getOpenPencilStatus().then(setOpenPencil).catch((error) => setOpenPencil({ available: false, version: null, error: String(error) }));
  }, []);
  return (
    <div className="body">
      <div className="openpencil-panel">
        <div>
          <b>OpenPencil 原生设计</b>
          <span className={`tag ${openPencil?.available ? 'green' : 'amber'}`}>
            {openPencil === null ? '检测中' : openPencil.available ? `CLI ${openPencil.version}` : '不可用'}
          </span>
          <p className="muted">根据已确认规格生成可编辑的 .fig 节点树、Auto Layout 与视觉变量；本阶段不生成 HTML、CSS 或业务 JavaScript。</p>
          {designQuality && <code>.taskflow/design/source.fig</code>}
          {designQuality && <div className="design-metrics">
            <span>页面 <b>{designQuality.info?.pages ?? 0}</b></span>
            <span>节点 <b>{designQuality.info?.totalNodes ?? 0}</b></span>
            <span className={(designQuality.lint?.errorCount || 0) > 0 ? 'bad' : ''}>错误 <b>{designQuality.lint?.errorCount ?? 0}</b></span>
            <span>警告 <b>{designQuality.lint?.warningCount ?? 0}</b></span>
            <span>字体 <b>{designQuality.info?.fonts?.length ?? 0}</b></span>
          </div>}
          {!openPencil?.available && openPencil?.error && <small className="muted">{openPencil.error}</small>}
        </div>
      </div>
      {designQuality?.previewDataUrl ? <div className="design-preview native-design-preview"><img src={designQuality.previewDataUrl} alt="OpenPencil 原生设计预览" /></div> : !designQuality && (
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
