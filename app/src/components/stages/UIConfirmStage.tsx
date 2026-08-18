import { useEffect, useState } from 'react';
import { getTaskflow, tfCall } from '../../bridge';
import { usePipeline } from '../../store';

// Phase 0:只展示真實生成頁面；元素級微調在完成安全、可回驗的編輯鏈路前暫時下線。
export default function UIConfirmStage() {
  const { uiPreviewUrl, currentProject, showToast, designQuality, setDesignQuality } = usePipeline();
  const [openPencil, setOpenPencil] = useState<{ available: boolean; version: string | null; error: string | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [designPath, setDesignPath] = useState('');
  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    tf.getOpenPencilStatus().then(setOpenPencil).catch((error) => setOpenPencil({ available: false, version: null, error: String(error) }));
  }, []);
  const importDesign = async () => {
    const tf = getTaskflow();
    if (!tf || !currentProject || importing) return;
    setImporting(true);
    try {
      const result = await tfCall(() => tf.importOpenPencilDesign(currentProject));
      setDesignPath(result.path);
      const report = await tfCall(() => tf.analyzeOpenPencilDesign(currentProject));
      setDesignQuality(report);
      showToast(`OpenPencil 设计检查完成：错误 ${report.lint?.errorCount ?? 0}，警告 ${report.lint?.warningCount ?? 0}`);
    } catch (error) { showToast(error instanceof Error ? error.message : String(error)); }
    finally { setImporting(false); }
  };
  return (
    <div className="body">
      <div className="preview-mock">
        <div className="preview-top">
          <span className="url">{uiPreviewUrl || 'mock://ui-preview'}</span>
          <span className="tag green">{uiPreviewUrl ? '本機' : '演示'}</span>
        </div>
        {uiPreviewUrl && uiPreviewUrl !== 'mock://ui-preview' ? (
          <iframe
            className="generated-preview"
            src={uiPreviewUrl}
            title="生成 UI 預覽"
            sandbox="allow-forms allow-scripts"
          />
        ) : (
          <div className="empty">演示模式不生成真實頁面；桌面模式將在此載入本機生成結果。</div>
        )}
      </div>
      <div className="openpencil-panel">
        <div>
          <b>OpenPencil 设计层</b>
          <span className={`tag ${openPencil?.available ? 'green' : 'amber'}`}>
            {openPencil === null ? '检测中' : openPencil.available ? `CLI ${openPencil.version}` : '不可用'}
          </span>
          <p className="muted">把当前 HTML/CSS 预览转换为可编辑的 .fig 节点树，并检查设计结构、颜色、字体与间距；不会修改业务代码。</p>
          {designPath && <code>{designPath}</code>}
          {designQuality && <div className="design-metrics">
            <span>页面 <b>{designQuality.info?.pages ?? 0}</b></span>
            <span>节点 <b>{designQuality.info?.totalNodes ?? 0}</b></span>
            <span className={(designQuality.lint?.errorCount || 0) > 0 ? 'bad' : ''}>错误 <b>{designQuality.lint?.errorCount ?? 0}</b></span>
            <span>警告 <b>{designQuality.lint?.warningCount ?? 0}</b></span>
            <span>字体 <b>{designQuality.info?.fonts?.length ?? 0}</b></span>
          </div>}
          {!openPencil?.available && openPencil?.error && <small className="muted">{openPencil.error}</small>}
        </div>
        <button className="btn" disabled={!openPencil?.available || !uiPreviewUrl || importing} onClick={importDesign}>
          {importing ? '正在生成并检查…' : designPath ? '重新生成并检查' : '生成并检查设计'}
        </button>
      </div>
      {designQuality?.previewDataUrl && <div className="design-preview"><img src={designQuality.previewDataUrl} alt="OpenPencil 设计预览" /></div>}
      {designQuality && designQuality.previewValid === false && <div className="design-preview-warning">
        <b>OpenPencil 视觉预览不可用</b>
        <span>{designQuality.previewError}</span>
        <small>上方 HTML 页面仍是当前 UI 确认基准；节点树和质量检查结果已保留，但不会展示失真的白色方块。</small>
      </div>}
      <div className="hint muted">右侧指令会修改 OpenPencil 设计并刷新下方预览；确认后，AI Coding 将读取当前设计版本、节点结构和视觉 Token。</div>
    </div>
  );
}
