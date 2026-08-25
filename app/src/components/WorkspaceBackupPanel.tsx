import { useState } from 'react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';

export default function WorkspaceBackupPanel() {
  const dir = usePipeline((s) => s.currentProject); const showToast = usePipeline((s) => s.showToast); const openProject = usePipeline((s) => s.openProject);
  const [restore, setRestore] = useState<{ id: string; preview: { workspaceName: string; createdAt: string; files: number; bytes: number; paths: string[]; truncated: boolean } } | null>(null);
  const exportBackup = async () => { const tf = getTaskflow(); if (tf && dir) { const result = await tfCall(() => tf.exportWorkspaceBackup(dir)); if (!result.canceled) showToast(`备份已导出：${result.path}`); } };
  const inspect = async () => { const tf = getTaskflow(); if (!tf) return; const result = await tfCall(() => tf.inspectWorkspaceBackup()); if (!result.canceled && result.id && result.preview) setRestore({ id: result.id, preview: result.preview }); };
  const apply = async () => { const tf = getTaskflow(); if (!tf || !dir || !restore) return; const result = await tfCall(() => tf.restoreWorkspaceBackup(dir, restore.id)); showToast(`已恢复 ${result.restored} 个文件；原文件备份于 ${result.backupRoot}`); setRestore(null); openProject(dir); };
  return <section className="backup-panel"><div><h4>可移植工作区备份</h4><p>包含需求、设计、源码与质量证据；自动排除依赖、构建产物、密钥和数据库。</p></div><div className="backup-actions"><button className="btn" onClick={() => void exportBackup()}>导出备份</button><button className="btn" onClick={() => void inspect()}>选择备份并校验</button></div>{restore && <div className="restore-preview"><div><b>{restore.preview.workspaceName}</b><span>{new Date(restore.preview.createdAt).toLocaleString()}</span><span>{restore.preview.files} 文件 · {(restore.preview.bytes / 1024).toFixed(1)} KB</span></div><details><summary>查看文件清单</summary><pre>{restore.preview.paths.join('\n')}{restore.preview.truncated ? '\n…清单已截断' : ''}</pre></details><button className="btn danger" onClick={() => void apply()}>确认恢复到当前工作区</button></div>}</section>;
}
