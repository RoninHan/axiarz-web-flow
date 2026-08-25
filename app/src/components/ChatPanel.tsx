import { useEffect, useRef, useState } from 'react';
import { usePipeline } from '../store';
import { sanitizeAgentMessage } from '../agent-messages';

export default function ChatPanel() {
  const { chatLog, streamText, chatInput, setChatInput, sendChat, agentActivity, repairActivity } = usePipeline();
  const boxRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const [, tick] = useState(0);
  useEffect(() => {
    if (followRef.current && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [chatLog, streamText]);
  useEffect(() => {
    if (!agentActivity?.running && !repairActivity?.running) return;
    const timer = window.setInterval(() => tick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [agentActivity?.running, repairActivity?.running]);
  const elapsedMs = agentActivity ? (agentActivity.endedAt || Date.now()) - agentActivity.startedAt : 0;
  const repairElapsedMs = repairActivity ? (repairActivity.endedAt || Date.now()) - repairActivity.startedAt : 0;
  const repairProgress = repairActivity?.total ? Math.min(100, Math.round((repairActivity.completed / repairActivity.total) * 100)) : 0;
  const visibleMessages = chatLog.map((message) => ({ ...message, text: sanitizeAgentMessage(message.text) }));
  return (
    <aside className="chat" aria-label="Agent 对话">
      <div className="chat-head" id="agent-chat-title"><span>Agent 对话</span><small>{visibleMessages.length} 条记录</small></div>
      {(repairActivity?.running || agentActivity?.running) && <div className="chat-status-stack" aria-live="polite">
        {repairActivity?.running && <div className="repair-activity">
          <div className="repair-activity-head"><span className="activity-spinner" /><span><b>{repairActivity.total > 0 && repairActivity.completed >= repairActivity.total ? '正在执行完整回归' : '正在批量回修'}</b><small>{repairActivity.total > 0 ? `批次 ${Math.min(repairActivity.current, repairActivity.total)}/${repairActivity.total}` : '正在规划修复批次'}{repairActivity.failed ? ` · 失败 ${repairActivity.failed}` : ''}</small></span><time>{formatElapsed(repairElapsedMs)}</time></div>
          <div className="repair-progress"><span style={{ width: `${repairProgress}%` }} /></div>
          {(repairActivity.file || repairActivity.category) && <div className="repair-current" title={repairActivity.file}>{repairActivity.file || repairActivity.category}</div>}
        </div>}
        {agentActivity?.running && (
          <div className="agent-activity running">
            <span className="activity-spinner" />
            <span className="activity-copy">
              <b>正在执行工具</b>
              <small>{agentActivity.operationCount} 个操作{agentActivity.lastTool ? ` · ${friendlyTool(agentActivity.lastTool)}` : ''}</small>
            </span>
            <span className="activity-time">{formatElapsed(elapsedMs)}</span>
          </div>
        )}
      </div>}
      <div className="msgs" ref={boxRef} role="log" aria-live="polite" aria-labelledby="agent-chat-title" onScroll={() => { const box = boxRef.current; if (box) followRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 72; }}>
        {visibleMessages.map((m, i) => (
          <div key={i} className={`msg ${m.who} ${messageTone(m.text)}`}>
            {(i === 0 || visibleMessages[i - 1]?.who !== m.who) && <div className="who">{m.who === 'me' ? '你' : 'TaskFlow Agent'}</div>}
            <MessageText text={m.text} />
          </div>
        ))}
        {streamText && (
          <div className="msg ai">
            <div className="who">TaskFlow Agent</div>
            <MessageText text={streamText} streaming />
          </div>
        )}
      </div>
      <div className="input">
        <input
          aria-label="输入 Agent 修改指令"
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              sendChat(chatInput);
              setChatInput('');
            }
          }}
          placeholder="輸入修改指令…"
        />
        <button
          aria-label="发送修改指令"
          className="btn primary"
          onClick={() => {
            sendChat(chatInput);
            setChatInput('');
          }}
        >
          <span aria-hidden="true">➤</span>
        </button>
      </div>
    </aside>
  );
}

function MessageText({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 560 || text.split('\n').length > 10;
  const shown = long && !expanded && !streaming ? `${text.slice(0, 480).trimEnd()}…` : text;
  return <div className="txt"><span>{shown}</span>{long && !streaming && <button className="msg-toggle" onClick={() => setExpanded((value) => !value)}>{expanded ? '收起内容' : `展开完整内容 · ${text.length.toLocaleString()} 字`}</button>}</div>;
}

function messageTone(text: string) {
  const value = text.trim();
  if (value.startsWith('✗') || value.includes('失败')) return 'error';
  if (value.startsWith('⚠') || value.startsWith('↻')) return 'warning';
  if (value.startsWith('✓') || value.includes('完成') || value.includes('通过')) return 'success';
  return '';
}

function friendlyTool(tool: string) {
  const names: Record<string, string> = { bash: '执行命令', read: '读取文件', write: '写入文件', edit: '修改文件' };
  return names[tool] || (tool.startsWith('browser_') ? '浏览器操作' : tool);
}

function formatElapsed(durationMs: number) {
  const seconds = Math.max(0, Math.floor(durationMs / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
