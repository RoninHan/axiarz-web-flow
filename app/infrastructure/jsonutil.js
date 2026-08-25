// 從 LLM 輸出提取 JSON 物件(容忍 ```json 包裝 / 前後雜訊)
// 純函數,不依賴 Electron,可單元測試
function extractJSON(text) {
  const s = String(text || '');
  const m = s.match(/```json\s*([\s\S]*?)```/) || s.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('無法解析 LLM 的 JSON 輸出');
  return JSON.parse(m[1] || m[0]);
}

// 去除 markdown 代碼圍欄(```lang ... ```)
function stripFences(text) {
  return String(text || '').replace(/^```[a-zA-Z]*\n?/, '').replace(/\n?```\s*$/, '').trim();
}

module.exports = { extractJSON, stripFences };
