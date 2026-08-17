import { useEffect } from 'react';
import { getTaskflow } from '../bridge';
import { usePipeline } from '../store';

interface AgentEvent {
  type?: string;
  assistantMessageEvent?: { type?: string; delta?: string };
  toolName?: string;
}

// 桌面模式:把 pi 引擎的 agent 事件接到 chat 串流
export function useAgentStream() {
  const appendStream = usePipeline((s) => s.appendStream);
  const settleStream = usePipeline((s) => s.settleStream);
  const chatAI = usePipeline((s) => s.chatAI);
  useEffect(() => {
    const tf = getTaskflow();
    if (!tf) return;
    tf.onAgentEvent((ev) => {
      const e = ev as AgentEvent;
      if (!e || !e.type) return;
      if (e.type === 'message_update' && e.assistantMessageEvent?.type === 'text_delta' && e.assistantMessageEvent.delta) {
        appendStream(e.assistantMessageEvent.delta);
      } else if (e.type === 'tool_execution_start') {
        chatAI('⚙ ' + (e.toolName || 'tool'));
      } else if (e.type === 'agent_settled') {
        settleStream();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
