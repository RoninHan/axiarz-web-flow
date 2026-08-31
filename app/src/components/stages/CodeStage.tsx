import { Check, CircleAlert, X } from 'lucide-react';
import { usePipeline } from '../../store';

export default function CodeStage() {
  const { fileContents, curFile, selectFile, contractIssues, codeBatchErrors, codeValidation, stages } = usePipeline();
  const files = Object.keys(fileContents);
  const failed = stages.find((stage) => stage.id === 4)?.status === 'failed';
  return (
    <div>
      {contractIssues.length > 0 && (
        <div className="contract-block" role="alert">
          <b>{failed ? '生成失敗，已保留有效文件' : '契約檢查未通過，不能進入測試階段'}</b>
          <p>請使用右上角「重跑」補齊缺失項；全部門禁通過後才會出現確認狀態。</p>
          {codeBatchErrors.length > 0 && (
            <details>
              <summary>生成批次異常（{codeBatchErrors.length}）</summary>
              {codeBatchErrors.map((error, index) => <div key={`${error.round}-${error.batch}-${index}`}><CircleAlert aria-hidden="true" /> 第 {error.round} 輪／{error.batch}：{error.message}</div>)}
            </details>
          )}
          {codeValidation?.runtime && (
            <div className="gate-steps" aria-label="可運行性門禁結果">
              {codeValidation.runtime.steps.map((step) => (
                <div className={`gate-step ${step.ok ? 'ok' : 'fail'}`} key={step.name} title={step.output || undefined}>
                  <span aria-hidden="true">{step.ok ? <Check /> : <X />}</span>
                  <span>{step.name}</span>
                </div>
              ))}
            </div>
          )}
          {contractIssues.map((issue) => <div key={issue}><CircleAlert aria-hidden="true" /> {issue}</div>)}
        </div>
      )}
      <div className="code-view">
      <div className="file-tree">
        {files.map((f) => (
          <div key={f} className={`tree-item ${f === curFile ? 'active' : ''}`} onClick={() => selectFile(f)}>
            {f}
          </div>
        ))}
      </div>
      <pre className="code-content">{fileContents[curFile] || '// 無內容'}</pre>
      </div>
    </div>
  );
}
