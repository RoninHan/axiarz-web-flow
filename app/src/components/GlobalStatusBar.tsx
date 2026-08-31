import { Bell, Braces, CircleX, GitBranch, Radio } from 'lucide-react';

export type EditorStatus = { branch: string; language: string; line: number; column: number; dirty: boolean; file: string };
export default function GlobalStatusBar({ status }: { status: EditorStatus }) {
  return <footer className="global-statusbar" aria-label="工作台状态栏">
    <div><span><GitBranch />{status.branch || 'main'}{status.dirty ? '*' : ''}</span><span title="错误"><CircleX />0</span><span>△ 0</span></div>
    <div><span><Radio />本地</span>{status.file && <><span>Ln {status.line}, Col {status.column}</span><span>Spaces: 2</span><span>UTF-8</span><span>LF</span><span><Braces />{status.language}</span></>}<span><Bell /></span></div>
  </footer>;
}
