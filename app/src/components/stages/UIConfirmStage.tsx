import { useEffect, useState } from 'react';
import { getTaskflow, tfCall } from '../../bridge';
import { usePipeline } from '../../store';

// Phase 0:只展示真實生成頁面；元素級微調在完成安全、可回驗的編輯鏈路前暫時下線。
export default function UIConfirmStage() {
  const { uiPreviewUrl, currentProject, showToast } = usePipeline();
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
      showToast(`OpenPencil 可编辑设计已生成：${result.path}`);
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
          <p className="muted">把当前 HTML/CSS 预览转换为可编辑的 .fig 节点树；不会修改业务代码。</p>
          {designPath && <code>{designPath}</code>}
          {!openPencil?.available && openPencil?.error && <small className="muted">{openPencil.error}</small>}
        </div>
        <button className="btn" disabled={!openPencil?.available || !uiPreviewUrl || importing} onClick={importDesign}>
          {importing ? '正在转换…' : '生成可编辑设计'}
        </button>
      </div>
      <div className="hint muted">当前仅确认真实渲染结果；修改请通过右侧指令提交后重跑 AI Coding。</div>
    </div>
  );
}
