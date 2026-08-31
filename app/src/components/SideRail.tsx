import { Blocks, Folder, GitBranch, House, Settings } from 'lucide-react';

type SideRailProps = {
  activeView: 'home' | 'explorer' | 'source-control' | 'extensions' | 'settings';
  onOpenHome: () => void;
  onOpenExplorer: () => void;
  onOpenExtensions: () => void;
  onOpenSourceControl: () => void;
  onOpenSettings: () => void;
};

export default function SideRail(props: SideRailProps) {
  return (
    <nav className="side-rail" aria-label="工作台工具">
      <button className={`rail-button ${props.activeView === 'home' ? 'active' : ''}`} aria-current={props.activeView === 'home' ? 'page' : undefined} aria-label="主页" data-tooltip="主页" onClick={props.onOpenHome}>
        <House className="rail-icon" aria-hidden="true" />
      </button>
      <button className={`rail-button ${props.activeView === 'explorer' ? 'active' : ''}`} aria-current={props.activeView === 'explorer' ? 'page' : undefined} aria-label="资源管理器" data-tooltip="资源管理器" onClick={props.onOpenExplorer}>
        <Folder className="rail-icon" aria-hidden="true" />
      </button>
      <button className={`rail-button ${props.activeView === 'source-control' ? 'active' : ''}`} aria-current={props.activeView === 'source-control' ? 'page' : undefined} aria-label="源代码管理" data-tooltip="源代码管理" onClick={props.onOpenSourceControl}>
        <GitBranch className="rail-icon" aria-hidden="true" />
      </button>
      <button className={`rail-button ${props.activeView === 'extensions' ? 'active' : ''}`} aria-current={props.activeView === 'extensions' ? 'page' : undefined} aria-label="扩展" data-tooltip="扩展" onClick={props.onOpenExtensions}>
        <Blocks className="rail-icon" aria-hidden="true" />
      </button>
      <div className="rail-spacer" />
      <button className={`rail-button ${props.activeView === 'settings' ? 'active' : ''}`} aria-current={props.activeView === 'settings' ? 'page' : undefined} aria-label="设置" data-tooltip="设置" onClick={props.onOpenSettings}>
        <Settings className="rail-icon" aria-hidden="true" />
      </button>
    </nav>
  );
}
