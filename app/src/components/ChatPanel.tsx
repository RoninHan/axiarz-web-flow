import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChevronDown, ChevronRight, Code2, File, Folder, GitCompare, ListTree, LoaderCircle, MoreHorizontal, PanelRightOpen, Plus, Send, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';
import { sanitizeAgentMessage } from '../agent-messages';
import PanelResizeHandle, { storedPanelWidth } from './PanelResizeHandle';

type AgentMode = 'plan' | 'agent' | 'ask';
type PermissionMode = 'ask' | 'workspace' | 'full';
type EditorContext = { file: string; language: string; selection: string; startLine: number; endLine: number; symbol: string };
type Session = { id: string; title: string; createdAt: number; messages: Array<{ who: 'ai' | 'me'; text: string }> };
type GitFile = { code: string; path: string; staged: boolean; working: boolean; untracked: boolean };

const SESSION_KEY = 'taskflow.agent.sessions.v2';
const internalEvent = (text: string) => /^(?:▶|✓|✗|⚠|↻|◆|●|■)|LLM|Agent|工具|批量回修|浏览器/.test(text.trim());

export default function ChatPanel() {
  const pipeline = usePipeline();
  const { chatLog, streamText, chatInput, setChatInput, sendChat, agentActivity, repairActivity, currentProject, usage } = pipeline;
  const [collapsed, setCollapsed] = useState(false);
  const [panelWidth, setPanelWidth] = useState(() => storedPanelWidth('taskflow.panel.chat', 390, 320, 760));
  const [mode, setMode] = useState<AgentMode>('agent');
  const [permission, setPermission] = useState<PermissionMode>('ask');
  const [model, setModel] = useState('默认模型');
  const [context, setContext] = useState<EditorContext | null>(null);
  const [attached, setAttached] = useState(true);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [paths, setPaths] = useState<string[]>([]);
  const [mentions, setMentions] = useState<string[]>([]);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [sessions, setSessions] = useState<Session[]>(() => readSessions());
  const [sessionId, setSessionId] = useState(() => readSessions()[0]?.id || 'workspace');
  const [logsOpen, setLogsOpen] = useState(false);
  const [changesOpen, setChangesOpen] = useState(true);
  const [gitFiles, setGitFiles] = useState<GitFile[]>([]);
  const [selectedDiff, setSelectedDiff] = useState<{ path: string; content: string } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (event: Event) => setContext((event as CustomEvent<EditorContext>).detail);
    window.addEventListener('taskflow:editor-context', handler);
    return () => window.removeEventListener('taskflow:editor-context', handler);
  }, []);
  useEffect(() => {
    const handler = (event: Event) => { if ((event as CustomEvent<string>).detail === 'toggle-chat') setCollapsed((v) => !v); };
    window.addEventListener('taskflow:menu-command', handler); return () => window.removeEventListener('taskflow:menu-command', handler);
  }, []);
  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    void tf.getSettings().then((s) => setModel(String(s.model || '默认模型'))).catch(() => {});
  }, []);
  useEffect(() => {
    const tf = getTaskflow(); if (!tf || !currentProject) { setPaths([]); setGitFiles([]); return; }
    void Promise.all([tfCall(() => tf.tree(currentProject)), tfCall(() => tf.getGitSummary(currentProject))]).then(([tree, git]) => { setPaths(tree); setGitFiles(git.files || []); }).catch(() => {});
  }, [currentProject]);
  useEffect(() => { localStorage.setItem(SESSION_KEY, JSON.stringify(sessions)); }, [sessions]);
  useEffect(() => { if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight; }, [chatLog, streamText, sessionId]);

  const currentSession = sessions.find((s) => s.id === sessionId);
  const rawMessages = sessionId === 'workspace' ? chatLog : currentSession?.messages || [];
  const messages = rawMessages.filter((m) => !internalEvent(m.text)).map((m) => ({ ...m, text: sanitizeAgentMessage(m.text) }));
  const logs = chatLog.filter((m) => m.who === 'ai' && internalEvent(m.text)).map((m) => sanitizeAgentMessage(m.text));
  const contextTokens = Math.ceil(((attached ? context?.selection || context?.file || '' : '') + mentions.join('') + chatInput).length / 3.5);
  const maxTokens = 131072;
  const mentionQuery = chatInput.match(/@([^\s@]*)$/)?.[1]?.toLowerCase();
  const mentionItems = useMemo(() => {
    if (mentionQuery === undefined) return [];
    const files = paths.filter((p) => p.toLowerCase().includes(mentionQuery)).slice(0, 7).map((p) => ({ label: p, kind: 'file' as const }));
    const dirs = [...new Set(paths.map((p) => p.split('/').slice(0, -1).join('/')).filter(Boolean))].filter((p) => p.toLowerCase().includes(mentionQuery)).slice(0, 4).map((p) => ({ label: p, kind: 'directory' as const }));
    const symbol = context?.symbol && context.symbol.toLowerCase().includes(mentionQuery) ? [{ label: context.symbol, kind: 'symbol' as const }] : [];
    return [...symbol, ...files, ...dirs].slice(0, 10);
  }, [context?.symbol, mentionQuery, paths]);

  const submit = async () => {
    const value = chatInput.trim(); if (!value) return;
    const contextLabel = [attached && context?.file ? `当前文件：${context.file}${context.selection ? `（选中 ${context.startLine}-${context.endLine} 行）` : ''}` : '', ...mentions.map((m) => `引用：${m}`)].filter(Boolean).join('\n');
    const payload = `[${mode === 'plan' ? 'Plan' : mode === 'ask' ? 'Ask' : 'Agent'} 模式]\n${contextLabel}${contextLabel ? '\n\n' : ''}${value}`;
    if (mode === 'agent' && sessionId === 'workspace') sendChat(payload);
    else {
      const previous = sessionId === 'workspace' ? rawMessages : currentSession?.messages || [];
      if (sessionId === 'workspace') {
        usePipeline.setState((state) => ({ chatLog: [...state.chatLog, { who: 'me', text: payload }] }));
      }
      else setSessions((all) => all.map((s) => s.id === sessionId ? { ...s, title: s.messages.length ? s.title : value.slice(0, 28), messages: [...s.messages, { who: 'me', text: payload }] } : s));
      const tf = getTaskflow();
      if (tf && currentProject) {
        try {
          const result = await tfCall(() => tf.askAgent(currentProject, { mode: mode === 'agent' ? 'plan' : mode, message: value, context: contextLabel, history: previous.filter((m) => !internalEvent(m.text)).slice(-10).map((m) => ({ role: m.who === 'me' ? 'user' as const : 'assistant' as const, content: m.text })) }));
          if (sessionId === 'workspace') pipeline.chatAI(result.text);
          else setSessions((all) => all.map((s) => s.id === sessionId ? { ...s, messages: [...s.messages, { who: 'ai', text: result.text }] } : s));
        } catch (error) {
          const text = `请求失败：${(error as Error).message}`;
          if (sessionId === 'workspace') pipeline.chatAI(text);
          else setSessions((all) => all.map((s) => s.id === sessionId ? { ...s, messages: [...s.messages, { who: 'ai', text }] } : s));
        }
      }
    }
    setChatInput(''); setMentionOpen(false);
  };
  const createSession = () => { const next = { id: crypto.randomUUID(), title: '新建任务', createdAt: Date.now(), messages: [] as Session['messages'] }; setSessions((all) => [next, ...all]); setSessionId(next.id); setSessionsOpen(false); };
  const openDiff = async (file: GitFile) => { const tf = getTaskflow(); if (!tf || !currentProject) return; const result = await tfCall(() => tf.getGitDiff(currentProject, file.path, file.staged)); setSelectedDiff({ path: file.path, content: result.content || '无可显示差异' }); };
  const acceptDiff = async (file: GitFile) => { const tf = getTaskflow(); if (!tf || !currentProject) return; const result = await tfCall(() => tf.mutateGit(currentProject, file.staged ? 'unstage' : 'stage', file.path)); setGitFiles(result.files || []); };

  if (collapsed) return <aside className="chat chat-collapsed"><button aria-label="展开 Agent 面板" onClick={() => setCollapsed(false)}><PanelRightOpen /></button></aside>;
  return <aside className="chat agent-workbench" style={{ width: panelWidth, minWidth: panelWidth }}>
    <PanelResizeHandle side="left" width={panelWidth} setWidth={setPanelWidth} min={320} max={760} initial={390} storageKey="taskflow.panel.chat" label="调整 Agent 面板宽度" />
    <header className="agent-topbar">
      <div className="agent-session-switch"><button onClick={() => setSessionsOpen((v) => !v)}><Bot /><span>{sessionId === 'workspace' ? '当前工作区' : currentSession?.title}</span><ChevronDown /></button>{sessionsOpen && <div className="agent-popover session-popover"><button onClick={() => setSessionId('workspace')}><ListTree />当前工作区<small>{chatLog.filter((m) => m.who === 'me').length} 条消息</small></button>{sessions.map((s) => <button key={s.id} onClick={() => { setSessionId(s.id); setSessionsOpen(false); }}><Bot />{s.title}<small>{s.messages.length} 条消息</small></button>)}<button className="new-session" onClick={createSession}><Plus />新建独立会话</button></div>}</div>
      <button title="新建会话" onClick={createSession}><Plus /></button><button title="更多"><MoreHorizontal /></button><button title="收起" onClick={() => setCollapsed(true)}><X /></button>
    </header>
    <div className="agent-meta"><button className="model-pill"><Sparkles />{model}</button><button className="permission-pill" onClick={() => setPermission(permission === 'ask' ? 'workspace' : permission === 'workspace' ? 'full' : 'ask')}><ShieldCheck />{permission === 'ask' ? '每次确认' : permission === 'workspace' ? '工作区权限' : '完全访问'}</button><span title={`${contextTokens} / ${maxTokens} tokens`}><i style={{ width: `${Math.max(2, contextTokens / maxTokens * 100)}%` }} />上下文 {Math.round(contextTokens / maxTokens * 100)}%</span></div>
    <div className="agent-scroll" ref={boxRef}>
      {messages.length === 0 && <div className="agent-empty"><Bot /><b>从代码开始对话</b><p>选择代码或使用 @ 引用文件、目录和符号。每个会话具有独立上下文。</p></div>}
      {messages.map((m, i) => <article key={i} className={`agent-message ${m.who}`}><span>{m.who === 'me' ? <UserRound /> : <Bot />}</span><div>{m.text}</div></article>)}
      {streamText && <article className="agent-message ai"><span><LoaderCircle className="icon-spin" /></span><div>{streamText}</div></article>}
      {(agentActivity || repairActivity || logs.length > 0) && <section className="agent-run-log"><button onClick={() => setLogsOpen((v) => !v)}>{logsOpen ? <ChevronDown /> : <ChevronRight />}<span><b>{agentActivity?.running || repairActivity?.running ? '正在执行' : '执行日志'}</b><small>{logs.length} 项事件{agentActivity?.lastTool ? ` · ${agentActivity.lastTool}` : ''}</small></span>{agentActivity?.running && <LoaderCircle className="icon-spin" />}</button>{logsOpen && <div>{logs.slice(-40).map((log, i) => <p key={i}>{log}</p>)}</div>}</section>}
      {gitFiles.length > 0 && <section className="agent-changes"><button className="section-toggle" onClick={() => setChangesOpen((v) => !v)}>{changesOpen ? <ChevronDown /> : <ChevronRight />}<GitCompare /><b>文件变更</b><span>{gitFiles.length}</span></button>{changesOpen && gitFiles.slice(0, 12).map((file) => <div className="agent-change" key={file.path}><button onClick={() => void openDiff(file)}><File /><span>{file.path}</span><em>{file.code.trim() || 'M'}</em></button><button className={file.staged ? 'accepted' : ''} onClick={() => void acceptDiff(file)}>{file.staged ? '已接受' : '接受'}</button><button disabled title="仅 Agent 待审变更可安全拒绝">拒绝</button></div>)}{selectedDiff && <div className="agent-diff"><header>{selectedDiff.path}<button onClick={() => setSelectedDiff(null)}><X /></button></header><pre>{selectedDiff.content}</pre></div>}</section>}
    </div>
    <footer className="agent-composer">
      {(attached && context?.file || mentions.length > 0) && <div className="context-chips">{attached && context?.file && <button onClick={() => setAttached(false)}>{context.selection ? <Code2 /> : <File />}{context.file}{context.selection ? `:${context.startLine}-${context.endLine}` : ''}<X /></button>}{mentions.map((m) => <button key={m} onClick={() => setMentions((all) => all.filter((v) => v !== m))}>@{m}<X /></button>)}</div>}
      <div className="composer-box"><textarea rows={3} value={chatInput} onChange={(e) => { setChatInput(e.target.value); setMentionOpen(/@[^\s@]*$/.test(e.target.value)); }} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }} placeholder="描述要构建或修改的内容，输入 @ 添加上下文…" />{mentionOpen && mentionItems.length > 0 && <div className="agent-popover mention-popover">{mentionItems.map((item) => <button key={`${item.kind}:${item.label}`} onClick={() => { setMentions((all) => all.includes(item.label) ? all : [...all, item.label]); setChatInput(chatInput.replace(/@[^\s@]*$/, '')); setMentionOpen(false); }}>{item.kind === 'directory' ? <Folder /> : item.kind === 'symbol' ? <Code2 /> : <File />}<span>{item.label}</span><small>{item.kind === 'directory' ? '目录' : item.kind === 'symbol' ? '代码符号' : '文件'}</small></button>)}</div>}<div className="composer-actions"><button className={attached ? 'active' : ''} onClick={() => setAttached((v) => !v)} title="附带当前编辑器上下文"><Plus />上下文</button><span /><button className="send-agent" disabled={!chatInput.trim()} onClick={() => void submit()}><Send /></button></div></div>
      <div className="agent-mode-switch">{(['plan','agent','ask'] as AgentMode[]).map((item) => <button className={mode === item ? 'active' : ''} key={item} onClick={() => setMode(item)}>{item === 'plan' ? 'Plan' : item === 'agent' ? 'Agent' : 'Ask'}</button>)}<small>{usage ? `${(usage.promptTokens + usage.completionTokens).toLocaleString()} tokens` : '独立上下文'}</small></div>
    </footer>
  </aside>;
}

function readSessions(): Session[] { try { const value = JSON.parse(localStorage.getItem(SESSION_KEY) || '[]'); return Array.isArray(value) ? value : []; } catch { return []; } }
