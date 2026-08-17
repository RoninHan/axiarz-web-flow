import { usePipeline } from '../../store';
import { EXAMPLES } from '../../mock-data';

export default function RequirementStage() {
  const { reqText, setReqText, fillExample, confirmStage } = usePipeline();
  return (
    <div className="body">
      <div className="req-label">需求描述</div>
      <textarea
        className="req-input"
        value={reqText}
        onChange={(e) => setReqText(e.target.value)}
        placeholder="輸入你的需求,例如:一個客戶管理系統,支持登入、客戶 CRUD、儀表板統計…"
      />
      <div className="examples-row">
        <span className="muted">示例:</span>
        {EXAMPLES.map((x, i) => (
          <button key={x.label} className="btn small" onClick={() => fillExample(i)}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="actions-row">
        <button className="btn primary" onClick={() => confirmStage(1)}>確認需求</button>
        <span className="muted">確認後進入規格分析(演示:自動推進)</span>
      </div>
    </div>
  );
}
