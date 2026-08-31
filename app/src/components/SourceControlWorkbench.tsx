import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronDown, FileCode2, GitBranch, LoaderCircle, Minus, Plus, RefreshCw } from 'lucide-react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';

type GitFile = { code: string; path: string; staged: boolean; working: boolean; untracked: boolean };
type Summary = { available: boolean; branch: string | null; head: string | null; files: GitFile[]; staged: number; working: number; untracked: number };

export default function SourceControlWorkbench() {
  const { currentProject } = usePipeline();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [selected, setSelected] = useState<GitFile | null>(null);
  const [diff, setDiff] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const tf = getTaskflow(); if (!tf || !currentProject) return;
    setError('');
    try { setSummary(await tfCall(() => tf.getGitSummary(currentProject))); }
    catch (e) { setError((e as Error).message); }
  }, [currentProject]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [load]);
  const openDiff = async (file: GitFile) => {
    const tf = getTaskflow(); if (!tf || !currentProject) return;
    setSelected(file);
    try { setDiff((await tfCall(() => tf.getGitDiff(currentProject, file.path, file.staged && !file.working))).content || '文件没有可显示的文本差异。'); }
    catch (e) { setDiff(`无法读取差异：${(e as Error).message}`); }
  };
  const mutate = async (action: 'stage' | 'unstage' | 'stage-all' | 'unstage-all' | 'commit', rel = '') => {
    const tf = getTaskflow(); if (!tf || !currentProject) return;
    setBusy(true); setError('');
    try {
      const next = await tfCall(() => tf.mutateGit(currentProject, action, rel, message));
      setSummary(next);
      if (action === 'commit') { setMessage(''); setSelected(null); setDiff(''); }
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const initialize = async () => {
    const tf = getTaskflow(); if (!tf || !currentProject) return;
    setBusy(true); setError('');
    try {
      const next = await tfCall(() => tf.initializeGit(currentProject, 'main'));
      setSummary(next);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  if (!currentProject) return <main id="main" className="scm-empty"><GitBranch /><h2>尚未打开工作区</h2><p>打开 Git 工作区后即可查看和管理变更。</p></main>;
  if (summary && !summary.available) return <main id="main" className="scm-empty"><GitBranch /><h2>当前工作区不是 Git 仓库</h2><p>初始化后即可跟踪文件、审阅 Diff 和提交版本。</p><button className="btn primary scm-init-button" disabled={busy} onClick={() => void initialize()}>{busy ? <LoaderCircle className="icon-spin" /> : <GitBranch />}{busy ? '正在初始化…' : '初始化 Git 仓库'}</button><small>默认分支：main · 不会自动暂存或提交文件</small>{error && <p className="scm-error">{error}</p>}</main>;
  const staged = summary?.files.filter((file) => file.staged) || [];
  const changes = summary?.files.filter((file) => file.working || file.untracked) || [];
  return <main id="main" className="scm-workbench">
    <aside className="scm-sidebar">
      <header className="scm-title"><b>源代码管理</b><button title="刷新" aria-label="刷新 Git 状态" onClick={() => void load()}><RefreshCw /></button></header>
      <section className="scm-repository"><GitBranch /><b>{summary?.branch || 'HEAD'}</b><span>{summary?.head || ''}</span></section>
      <div className="scm-commit-box">
        <textarea value={message} onChange={(event) => setMessage(event.target.value)} placeholder="提交信息（⌘Enter 提交）" onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void mutate('commit'); }} />
        <button className="scm-commit" disabled={busy || !message.trim() || !summary?.staged} onClick={() => void mutate('commit')}><Check />提交</button>
        {error && <p className="scm-error">{error}</p>}
      </div>
      <ChangeGroup title="已暂存的更改" files={staged} actionIcon={<Minus />} actionLabel="取消暂存" onAll={() => void mutate('unstage-all')} onAction={(file) => void mutate('unstage', file.path)} onOpen={openDiff} selected={selected} />
      <ChangeGroup title="更改" files={changes} actionIcon={<Plus />} actionLabel="暂存更改" onAll={() => void mutate('stage-all')} onAction={(file) => void mutate('stage', file.path)} onOpen={openDiff} selected={selected} />
    </aside>
    <section className="scm-diff">
      <header>{selected ? <><FileCode2 /><span>{selected.path}</span><small>{selected.staged ? 'INDEX' : 'WORKTREE'}</small></> : <span>选择一个变更以查看差异</span>}</header>
      <pre>{diff || 'Git Diff 将显示在这里。'}</pre>
    </section>
  </main>;
}

function ChangeGroup({ title, files, actionIcon, actionLabel, onAll, onAction, onOpen, selected }: { title: string; files: GitFile[]; actionIcon: ReactNode; actionLabel: string; onAll: () => void; onAction: (file: GitFile) => void; onOpen: (file: GitFile) => void; selected: GitFile | null }) {
  return <section className="scm-group">
    <header><ChevronDown /><b>{title}</b><span>{files.length}</span><button title={`${actionLabel}全部`} aria-label={`${actionLabel}全部`} onClick={onAll}>{actionIcon}</button></header>
    {files.map((file) => <div className={`scm-file ${selected?.path === file.path && selected.staged === file.staged ? 'active' : ''}`} key={`${title}-${file.path}`}>
      <button className="scm-file-open" title={file.path} onClick={() => void onOpen(file)}><FileCode2 /><span><b>{file.path.split('/').pop()}</b><small>{file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''}</small></span><i>{file.untracked ? 'U' : file.code.trim() || 'M'}</i></button>
      <button className="scm-file-action" title={actionLabel} aria-label={`${actionLabel} ${file.path}`} onClick={() => onAction(file)}>{actionIcon}</button>
    </div>)}
  </section>;
}
