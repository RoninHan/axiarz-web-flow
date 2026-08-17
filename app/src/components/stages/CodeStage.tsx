import { usePipeline } from '../../store';

export default function CodeStage() {
  const { fileContents, curFile, selectFile, contractIssues } = usePipeline();
  const files = Object.keys(fileContents);
  return (
    <div>
      {contractIssues.length > 0 && (
        <div className="contract-block">
          <b>契約檢查未通過，不能進入測試階段</b>
          {contractIssues.map((issue) => <div key={issue}>• {issue}</div>)}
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
