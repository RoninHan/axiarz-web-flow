import { useEffect, useRef } from 'react';
import { usePipeline } from '../store';

export default function ChatPanel() {
  const { chatLog, streamText, chatInput, setChatInput, sendChat } = usePipeline();
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [chatLog, streamText]);
  return (
    <aside className="chat">
      <div className="chat-head">Agent 對話</div>
      <div className="msgs" ref={boxRef}>
        {chatLog.map((m, i) => (
          <div key={i} className={`msg ${m.who}`}>
            <div className="who">{m.who === 'me' ? '你' : 'TaskFlow Agent'}</div>
            <div className="txt">{m.text}</div>
          </div>
        ))}
        {streamText && (
          <div className="msg ai">
            <div className="who">TaskFlow Agent</div>
            <div className="txt">{streamText}</div>
          </div>
        )}
      </div>
      <div className="input">
        <input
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
          className="btn primary"
          onClick={() => {
            sendChat(chatInput);
            setChatInput('');
          }}
        >
          ➤
        </button>
      </div>
    </aside>
  );
}
