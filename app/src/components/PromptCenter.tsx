import { useEffect, useState } from 'react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';

type PromptItem = { id: string; operation: string; at: string | null; model: string | null; provider: string | null; promptVersion: string | null };
type PromptDetail = PromptItem & { system: string; user: string };

export default function PromptCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dir = usePipeline((state) => state.currentProject);
  const [items, setItems] = useState<PromptItem[]>([]);
  const [selected, setSelected] = useState<PromptDetail | null>(null);
  useEffect(() => {
    if (!open || !dir) return;
    const tf = getTaskflow(); if (!tf) return;
    void tfCall(() => tf.listPrompts(dir)).then(setItems);
  }, [open, dir]);
  const choose = async (item: PromptItem) => {
    const tf = getTaskflow(); if (!tf || !dir) return;
    setSelected({ ...item, ...await tfCall(() => tf.readPrompt(dir, item.id)) });
  };
  if (!open) return null;
  return <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}><div className="modal-box prompt-center">
    <div className="prompt-head"><h3>Prompt 资产</h3><button className="btn small" onClick={onClose}>关闭</button></div>
    <div className="prompt-layout"><aside>{items.length ? items.map((item) => <button className={`prompt-item ${selected?.id === item.id ? 'active' : ''}`} key={item.id} onClick={() => void choose(item)}><b>{item.operation}</b><small>{item.model || '旧版本'} · {item.promptVersion || '未标记'}</small><small>{item.at ? new Date(item.at).toLocaleString() : ''}</small></button>) : <p className="muted">当前工作区还没有 Prompt 快照。</p>}</aside>
      <main>{selected ? <><div className="prompt-meta"><b>{selected.operation}</b><span>{selected.provider}/{selected.model}</span><code>{selected.promptVersion}</code></div><h4>System Prompt</h4><pre>{selected.system}</pre><h4>User Prompt</h4><pre>{selected.user}</pre></> : <div className="empty-state">选择一个运行版本查看完整 Prompt</div>}</main></div>
  </div></div>;
}
