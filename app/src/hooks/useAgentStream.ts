import { useEffect } from 'react';
import { getTaskflow } from '../bridge';
import { usePipeline } from '../store';

interface AgentEvent {
  type?: string;
  assistantMessageEvent?: { type?: string; delta?: string };
  toolName?: string;
  operation?: string;
  provider?: string;
  model?: string;
  status?: number;
  durationMs?: number;
  chars?: number;
  text?: string;
  truncated?: boolean;
  message?: string;
  path?: string | null;
  preview?: string;
  finishReason?: string;
  completionTokens?: number;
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
      } else if (e.type === 'prompt_saved') {
        chatAI(`📝 ${e.operation || 'Prompt'} 已保存：${e.path}${e.preview ? `\n\n${e.preview}` : ''}`);
      } else if (e.type === 'llm_request_start') {
        chatAI(`▶ ${e.operation || 'LLM'} · ${e.provider}/${e.model}`);
      } else if (e.type === 'llm_response') {
        chatAI(`✓ ${e.operation || 'LLM'} 响应 · HTTP ${e.status} · ${e.durationMs}ms · ${e.chars} 字符${e.finishReason ? ` · finish=${e.finishReason}` : ''}${e.completionTokens ? ` · ${e.completionTokens} tokens` : ''}`);
      } else if (e.type === 'llm_output') {
        chatAI(`输出（${e.operation || 'LLM'}${e.truncated ? '，已截断' : ''}）：\n\n${e.text || '（空响应）'}`);
      } else if (e.type === 'llm_parse_error') {
        chatAI(`⚠ ${e.operation || 'LLM'} JSON 解析失败：${e.message}${e.path ? `\n原始响应：${e.path}` : ''}${e.operation?.includes('修复') ? '\n自动修复仍未得到有效 JSON。' : '\n正在尝试自动修复…'}`);
      } else if (e.type === 'llm_error') {
        chatAI(`✗ ${e.operation || 'LLM'} 失败（${e.durationMs || 0}ms）：${e.message}`);
      } else if (e.type === 'agent_settled') {
        settleStream();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
