import { usePipeline } from '../store';

export default function Toast() {
  const toastMsg = usePipeline((s) => s.toastMsg);
  if (!toastMsg) return null;
  return <div className="toast show">{toastMsg}</div>;
}
