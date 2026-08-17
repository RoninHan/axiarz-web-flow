import { usePipeline } from '../../store';

export default function CodeStage() {
  const { fileContents, curFile, selectFile } = usePipeline();
  const files = Object.keys(fileContents);
  return (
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
  );
}
