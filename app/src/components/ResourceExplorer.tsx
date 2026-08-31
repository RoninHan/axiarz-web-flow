import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronsDownUp, ChevronDown, ChevronRight, Circle, Ellipsis, File, FileCode2, FileJson2, FileText, Folder, FolderOpen, RefreshCw, Search, X } from 'lucide-react';
import { getTaskflow, tfCall } from '../bridge';
import { usePipeline } from '../store';
import PanelResizeHandle, { storedPanelWidth } from './PanelResizeHandle';
import { extensionLanguage } from '../extension-runtime';
import CodeEditor from './CodeEditor';

type ExplorerNode = {
  name: string;
  path: string;
  directory: boolean;
  children: ExplorerNode[];
};

const CODE_FILE = /\.(?:[cm]?[jt]sx?|css|scss|less|html?|vue|svelte|json|ya?ml|md|py|go|rs|java|kt|php|sql|sh|toml|ini)$/i;

function buildTree(paths: string[]) {
  const root: ExplorerNode[] = [];
  for (const rawPath of paths) {
    const filePath = rawPath.replace(/\\/g, '/');
    const parts = filePath.split('/').filter(Boolean);
    let level = root;
    let walked = '';
    parts.forEach((name, index) => {
      walked = walked ? `${walked}/${name}` : name;
      const directory = index < parts.length - 1;
      let node = level.find((item) => item.name === name && item.directory === directory);
      if (!node) {
        node = { name, path: walked, directory, children: [] };
        level.push(node);
      }
      level = node.children;
    });
  }
  const sort = (nodes: ExplorerNode[]) => {
    nodes.sort((a, b) => Number(b.directory) - Number(a.directory) || a.name.localeCompare(b.name));
    nodes.forEach((node) => sort(node.children));
  };
  sort(root);
  return root;
}

function filterTree(nodes: ExplorerNode[], query: string): ExplorerNode[] {
  if (!query) return nodes;
  return nodes.flatMap((node) => {
    const children = filterTree(node.children, query);
    if (node.name.toLowerCase().includes(query) || children.length > 0) return [{ ...node, children }];
    return [];
  });
}

function fileTone(path: string) {
  if (/\.(?:tsx?|jsx?)$/i.test(path)) return 'teal';
  if (/\.css$/i.test(path)) return 'blue';
  if (/\.json$/i.test(path)) return 'yellow';
  if (/\.(?:md|txt)$/i.test(path)) return 'white';
  return 'muted';
}

function FileGlyph({ path }: { path: string }) {
  const className = `file-icon ${fileTone(path)}`;
  if (/\.(?:tsx?|jsx?|css|scss|less|html?|vue|svelte|py|go|rs|java|kt|php|sql|sh)$/i.test(path)) return <FileCode2 className={className} aria-hidden="true" />;
  if (/\.(?:json|ya?ml|toml|ini)$/i.test(path)) return <FileJson2 className={className} aria-hidden="true" />;
  if (/\.(?:md|txt)$/i.test(path)) return <FileText className={className} aria-hidden="true" />;
  return <File className={className} aria-hidden="true" />;
}

function languageFor(path: string) {
  if (/\.tsx$/i.test(path)) return 'TypeScript React';
  if (/\.ts$/i.test(path)) return 'TypeScript';
  if (/\.jsx$/i.test(path)) return 'JavaScript React';
  if (/\.js$/i.test(path)) return 'JavaScript';
  if (/\.css$/i.test(path)) return 'CSS';
  if (/\.json$/i.test(path)) return 'JSON';
  if (/\.md$/i.test(path)) return 'Markdown';
  if (/\.py$/i.test(path)) return 'Python';
  return 'Plain Text';
}

function TreeRows(props: {
  nodes: ExplorerNode[];
  depth?: number;
  expanded: Set<string>;
  activeFile: string;
  searching: boolean;
  onToggle: (path: string) => void;
  onOpen: (path: string) => void;
}) {
  const depth = props.depth ?? 0;
  return <>{props.nodes.map((node) => {
    const open = props.searching || props.expanded.has(node.path);
    return <div key={node.path}>
      <button
        className={`explorer-row ${node.directory ? 'directory' : ''} ${node.path === props.activeFile ? 'active' : ''}`}
        style={{ paddingLeft: 12 + depth * 17 }}
        title={node.path}
        onClick={() => node.directory ? props.onToggle(node.path) : props.onOpen(node.path)}
      >
        {node.directory
          ? <><span className="tree-chevron" aria-hidden="true">{open ? <ChevronDown /> : <ChevronRight />}</span>{open ? <FolderOpen className="tree-folder" aria-hidden="true" /> : <Folder className="tree-folder" aria-hidden="true" />}</>
          : <><span className="tree-chevron placeholder" /><FileGlyph path={node.path} /></>}
        <span className="explorer-name">{node.name}</span>
      </button>
      {node.directory && open && node.children.length > 0 && <TreeRows {...props} nodes={node.children} depth={depth + 1} />}
    </div>;
  })}</>;
}

export default function ResourceExplorer() {
  const { currentProject, fileContents: generatedFiles } = usePipeline();
  const [paths, setPaths] = useState<string[]>([]);
  const [contents, setContents] = useState<Record<string, string>>({});
  const [tabs, setTabs] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['src', 'src/components', 'public']));
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lineNumber, setLineNumber] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [openEditorsExpanded, setOpenEditorsExpanded] = useState(true);
  const [workspaceExpanded, setWorkspaceExpanded] = useState(true);
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(() => new Set());
  const [, setSaving] = useState(false);
  const [columnNumber, setColumnNumber] = useState(1);
  const [explorerWidth, setExplorerWidth] = useState(() => storedPanelWidth('taskflow.panel.explorer', 295, 210, 560));

  const readFile = useCallback(async (path: string) => {
    setActiveFile(path);
    setLineNumber(1);
    setTabs((current) => current.includes(path) ? current : [...current, path]);
    if (Object.prototype.hasOwnProperty.call(contents, path)) return;
    if (Object.prototype.hasOwnProperty.call(generatedFiles, path)) {
      setContents((current) => ({ ...current, [path]: generatedFiles[path] }));
      return;
    }
    const tf = getTaskflow();
    if (!tf || !currentProject) return;
    try {
      const content = await tfCall(() => tf.readFile(currentProject, path));
      setContents((current) => ({ ...current, [path]: content }));
    } catch (readError) {
      setContents((current) => ({ ...current, [path]: `// 无法读取文件\n// ${(readError as Error).message}` }));
    }
  }, [contents, currentProject, generatedFiles]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    const load = async () => {
      try {
        const tf = getTaskflow();
        const listed = tf && currentProject
          ? await tfCall(() => tf.tree(currentProject))
          : Object.keys(generatedFiles);
        if (!alive) return;
        const normalized = listed.map((path) => path.replace(/\\/g, '/'));
        setPaths(normalized);
        const preferred = ['src/App.tsx', 'src/main.tsx', 'src/index.css', 'vite.config.ts', 'package.json'];
        const initialTabs = preferred.filter((path) => normalized.includes(path)).slice(0, 3);
        const first = initialTabs[0] || normalized.find((path) => CODE_FILE.test(path)) || normalized[0] || '';
        const nextTabs = initialTabs.length ? initialTabs : first ? [first] : [];
        setTabs(nextTabs);
        setActiveFile(first);
        if (first) {
          const content = Object.prototype.hasOwnProperty.call(generatedFiles, first)
            ? generatedFiles[first]
            : tf && currentProject ? await tfCall(() => tf.readFile(currentProject, first)) : '';
          if (alive) setContents({ [first]: content });
        } else setContents({});
      } catch (loadError) {
        if (alive) setError((loadError as Error).message);
      } finally {
        if (alive) setLoading(false);
      }
    };
    void load();
    return () => { alive = false; };
  }, [currentProject, generatedFiles, reloadToken]);

  const tree = useMemo(() => buildTree(paths), [paths]);
  const filteredTree = useMemo(() => filterTree(tree, query.trim().toLowerCase()), [tree, query]);
  const source = contents[activeFile] ?? (activeFile ? '// 正在读取…' : '// 选择左侧文件以查看内容');
  const projectName = currentProject?.split(/[\\/]/).pop() || '工作区';
  const closeTab = (path: string) => {
    if (dirtyFiles.has(path) && !window.confirm(`${path.split('/').pop()} 尚未保存，仍要关闭吗？`)) return;
    const next = tabs.filter((tab) => tab !== path);
    setTabs(next);
    if (activeFile === path) {
      const replacement = next[Math.max(0, tabs.indexOf(path) - 1)] || '';
      setActiveFile(replacement);
      if (replacement) void readFile(replacement);
    }
  };
  const saveActiveFile = useCallback(async () => {
    if (!activeFile || !currentProject || !dirtyFiles.has(activeFile)) return;
    const tf = getTaskflow();
    if (!tf) return;
    setSaving(true);
    setError('');
    try {
      await tfCall(() => tf.writeFile(currentProject, activeFile, contents[activeFile] ?? ''));
      setDirtyFiles((current) => { const next = new Set(current); next.delete(activeFile); return next; });
    } catch (saveError) { setError(`保存失败：${(saveError as Error).message}`); }
    finally { setSaving(false); }
  }, [activeFile, contents, currentProject, dirtyFiles]);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('taskflow:editor-status', { detail: { branch: 'main', language: extensionLanguage(activeFile) || languageFor(activeFile), line: lineNumber, column: columnNumber, dirty: dirtyFiles.has(activeFile), file: activeFile } }));
  }, [activeFile, columnNumber, dirtyFiles, lineNumber]);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void saveActiveFile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveActiveFile]);
  useEffect(() => {
    const onMenu = (event: Event) => {
      const command = (event as CustomEvent<string>).detail;
      if (command === 'save' || command === 'save-all') void saveActiveFile();
      if (command === 'close-editor' && activeFile) closeTab(activeFile);
    };
    window.addEventListener('taskflow:menu-command', onMenu);
    return () => window.removeEventListener('taskflow:menu-command', onMenu);
  });

  return (
    <main id="main" className="resource-workbench">
      <aside className="explorer-pane" aria-label="资源管理器" style={{ width: explorerWidth, minWidth: explorerWidth }}>
        <div className="explorer-title-row">
          <h2>资源管理器</h2>
          <button type="button" aria-label="折叠文件夹" title="折叠文件夹" onClick={() => setExpanded(new Set())}><Ellipsis aria-hidden="true" /></button>
        </div>
        <label className="explorer-search">
          <Search aria-hidden="true" />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索文件…" aria-label="搜索文件" />
        </label>
        <div className="explorer-tree" aria-label={`${projectName} 文件树`}>
          <section className="explorer-group open-editors-group">
            <button className="explorer-group-header" onClick={() => setOpenEditorsExpanded((value) => !value)}>
              {openEditorsExpanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}<b>打开的编辑器</b><span>{tabs.length}</span>
            </button>
            {openEditorsExpanded && <div className="open-editor-list">{tabs.map((tab) => <div className={`open-editor-row ${tab === activeFile ? 'active' : ''}`} key={tab}>
              <button onClick={() => void readFile(tab)}><FileGlyph path={tab} /><span>{tab.split('/').pop()}</span></button>
              <button className={`open-editor-close ${dirtyFiles.has(tab) ? 'dirty' : ''}`} aria-label={`关闭 ${tab}`} onClick={() => closeTab(tab)}>{dirtyFiles.has(tab) ? <Circle aria-hidden="true" /> : <X aria-hidden="true" />}</button>
            </div>)}</div>}
          </section>
          <section className="explorer-group workspace-files-group">
            <div className="explorer-group-header workspace-group-header">
              <button onClick={() => setWorkspaceExpanded((value) => !value)}>{workspaceExpanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}<b>{projectName}</b></button>
              <span className="workspace-tree-actions">
                <button aria-label="刷新资源管理器" title="刷新资源管理器" onClick={() => setReloadToken((value) => value + 1)}><RefreshCw aria-hidden="true" /></button>
                <button aria-label="折叠文件夹" title="折叠文件夹" onClick={() => setExpanded(new Set())}><ChevronsDownUp aria-hidden="true" /></button>
              </span>
            </div>
            {workspaceExpanded && <div className="workspace-tree-rows">
              {loading && <div className="explorer-message">正在读取项目…</div>}
              {!loading && error && <div className="explorer-message error">读取失败：{error}</div>}
              {!loading && !error && filteredTree.length === 0 && <div className="explorer-message">{query ? '没有匹配的文件' : '项目中暂无文件'}</div>}
              {!loading && !error && <TreeRows
                nodes={filteredTree}
                expanded={expanded}
                activeFile={activeFile}
                searching={query.trim().length > 0}
                onToggle={(path) => setExpanded((current) => {
                  const next = new Set(current);
                  if (next.has(path)) next.delete(path); else next.add(path);
                  return next;
                })}
                onOpen={(path) => void readFile(path)}
              />}
            </div>}
          </section>
        </div>
      </aside>
      <PanelResizeHandle side="right" width={explorerWidth} setWidth={setExplorerWidth} min={210} max={560} initial={295} storageKey="taskflow.panel.explorer" label="调整资源管理器宽度" />
      <section className="editor-pane" aria-label="代码编辑器">
        <div className="editor-tabs" role="tablist">
          {tabs.map((tab) => <div className={`editor-tab ${tab === activeFile ? 'active' : ''}`} role="tab" aria-selected={tab === activeFile} key={tab}>
            <button className="editor-tab-open" type="button" title={tab} onClick={() => void readFile(tab)}>
              <FileGlyph path={tab} />
              <span>{tab.split('/').pop()}</span>
            </button>
            <button className={`editor-tab-close ${dirtyFiles.has(tab) ? 'dirty' : ''}`} type="button" aria-label={`关闭 ${tab}`} onClick={() => closeTab(tab)}>{dirtyFiles.has(tab) ? <Circle aria-hidden="true" /> : <X aria-hidden="true" />}</button>
          </div>)}
        </div>
        <div className="code-editor" role="region" aria-label={activeFile || '未打开文件'}>
          <CodeEditor key={activeFile || 'empty'} path={activeFile} project={currentProject} value={source} readOnly={!activeFile || !CODE_FILE.test(activeFile)} onCursor={(line, column) => { setLineNumber(line); setColumnNumber(column); }} onChange={(next) => { setContents((current) => ({ ...current, [activeFile]: next })); setDirtyFiles((current) => new Set(current).add(activeFile)); }} />
        </div>
      </section>
    </main>
  );
}
