import { useEffect, useMemo, useRef, useState } from 'react';
import { BadgeCheck, Blocks, Check, Download, ExternalLink, FileCode2, PackageOpen, RefreshCw, Search, ShieldAlert, ShieldCheck, Star, Trash2, Upload } from 'lucide-react';
import { getTaskflow, tfCall, type ExtensionManifest, type MarketplaceExtension } from '../bridge';
import { usePipeline } from '../store';
import { refreshExtensionRuntime } from '../extension-runtime';

type ExtensionEntry = MarketplaceExtension | ExtensionManifest;
type DetailTab = 'details' | 'contributions' | 'changelog';

const CAPABILITY_LABELS: Record<ExtensionManifest['capabilities'][number], string> = {
  'read:spec': '读取规格', 'read:reports': '读取质量报告', 'write:artifacts': '写入隔离产物',
};

function isMarketplace(item: ExtensionEntry): item is MarketplaceExtension {
  return 'kind' in item && item.kind === 'open-vsx';
}

function labelOf(item: ExtensionEntry) {
  return isMarketplace(item) ? item.displayName : item.name;
}

function compactNumber(value: number) {
  return new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(value || 0);
}

function ExtensionMark({ item, large = false }: { item: ExtensionEntry; large?: boolean }) {
  if (isMarketplace(item) && item.iconUrl) return <img className={large ? 'large' : ''} src={item.iconUrl} alt="" />;
  return <FileCode2 aria-hidden="true" />;
}

export default function ExtensionsWorkbench() {
  const showToast = usePipeline((state) => state.showToast);
  const [legacyInstalled, setLegacyInstalled] = useState<ExtensionManifest[]>([]);
  const [marketInstalled, setMarketInstalled] = useState<MarketplaceExtension[]>([]);
  const [results, setResults] = useState<MarketplaceExtension[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'marketplace' | 'installed'>('marketplace');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MarketplaceExtension | null>(null);
  const [tab, setTab] = useState<DetailTab>('details');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const searchSequence = useRef(0);

  const loadInstalled = async () => {
    const tf = getTaskflow();
    if (!tf) return;
    const [legacy, marketplace] = await Promise.all([
      tfCall(() => tf.listExtensions()), tfCall(() => tf.listMarketplaceExtensions()),
    ]);
    setLegacyInstalled(legacy); setMarketInstalled(marketplace);
  };

  const search = async (needle: string, offset = 0, append = false) => {
    const tf = getTaskflow();
    if (!tf) return;
    const sequence = ++searchSequence.current;
    append ? setLoadingMore(true) : setLoading(true);
    setError('');
    try {
      const response = await tfCall(() => tf.searchMarketplaceExtensions({ query: needle, offset, size: 20 }));
      if (sequence !== searchSequence.current) return;
      setResults((current) => append ? [...current, ...response.entries.filter((entry) => !current.some((item) => item.id === entry.id))] : response.entries);
      setTotal(response.total);
      if (!append && response.entries.length && !selectedId) setSelectedId(response.entries[0].id);
    } catch (cause) {
      if (sequence === searchSequence.current) setError((cause as Error).message || '扩展市场暂时不可用');
    } finally {
      if (sequence === searchSequence.current) { setLoading(false); setLoadingMore(false); }
    }
  };

  useEffect(() => { void loadInstalled(); }, []);
  useEffect(() => {
    if (view !== 'marketplace') return;
    const timer = window.setTimeout(() => void search(query.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [query, view]);

  const entries = useMemo<ExtensionEntry[]>(() => {
    if (view === 'installed') return [...marketInstalled, ...legacyInstalled];
    return results;
  }, [view, results, marketInstalled, legacyInstalled]);
  const selected = entries.find((item) => item.id === selectedId)
    || marketInstalled.find((item) => item.id === selectedId)
    || legacyInstalled.find((item) => item.id === selectedId)
    || entries[0];
  const installedRecord = selected && isMarketplace(selected) ? marketInstalled.find((item) => item.id === selected.id) : null;

  useEffect(() => {
    if (!selected || !isMarketplace(selected)) { setDetail(null); return; }
    const tf = getTaskflow();
    if (!tf) return;
    const id = selected.id;
    setDetail((current) => current?.id === id ? current : null);
    tfCall(() => tf.getMarketplaceExtension({ namespace: selected.namespace, name: selected.name, version: 'latest' }))
      .then((next) => {
        if (id !== selectedId && selectedId !== null) return;
        const installed = marketInstalled.find((item) => item.id === id);
        setDetail({ ...next, ...(installed ? { installedAt: installed.installedAt, enabled: installed.enabled, packageBytes: installed.packageBytes, packageSha256: installed.packageSha256 } : {}) });
      })
      .catch((cause) => showToast(`详情加载失败：${(cause as Error).message}`));
  }, [selected?.id]);

  useEffect(() => {
    if (entries.length && !entries.some((item) => item.id === selectedId)) setSelectedId(entries[0].id);
    if (!entries.length) setSelectedId(null);
  }, [view, entries.length]);

  const install = async (item: MarketplaceExtension) => {
    const tf = getTaskflow(); if (!tf) return;
    setBusy(item.id);
    try {
      const installed = await tfCall(() => tf.installMarketplaceExtension({ namespace: item.namespace, name: item.name, version: item.version }));
      setMarketInstalled((current) => [...current.filter((entry) => entry.id !== installed.id), installed]);
      setDetail((current) => current?.id === installed.id ? { ...current, ...installed } : current);
      await refreshExtensionRuntime();
      showToast(`扩展“${installed.displayName}”已安装，${installed.contributions?.declarative ? '声明式贡献已生效' : '正在检查运行时兼容性'}`);
    } catch (cause) { showToast(`安装失败：${(cause as Error).message}`); }
    finally { setBusy(null); }
  };

  const uninstall = async (item: MarketplaceExtension) => {
    const tf = getTaskflow(); if (!tf) return;
    setBusy(item.id);
    try {
      await tfCall(() => tf.removeMarketplaceExtension({ namespace: item.namespace, name: item.name }));
      setMarketInstalled((current) => current.filter((entry) => entry.id !== item.id));
      setDetail((current) => current?.id === item.id ? { ...current, installedAt: undefined, enabled: undefined, packageBytes: undefined, packageSha256: undefined } : current);
      showToast(`扩展“${item.displayName}”已卸载`);
    } catch (cause) { showToast(`卸载失败：${(cause as Error).message}`); }
    finally { setBusy(null); }
  };

  const toggleEnabled = async (item: MarketplaceExtension) => {
    const tf = getTaskflow(); if (!tf) return;
    setBusy(item.id);
    try {
      const next = await tfCall(() => tf.setMarketplaceExtensionEnabled({ namespace: item.namespace, name: item.name, enabled: item.enabled === false }));
      setMarketInstalled((current) => current.map((entry) => entry.id === next.id ? next : entry));
      setDetail((current) => current?.id === next.id ? { ...current, enabled: next.enabled } : current);
      await refreshExtensionRuntime();
    } catch (cause) { showToast(`状态更新失败：${(cause as Error).message}`); }
    finally { setBusy(null); }
  };

  const uninstallLegacy = async (item: ExtensionManifest) => {
    const tf = getTaskflow(); if (!tf) return;
    setBusy(item.id);
    try { await tfCall(() => tf.removeExtension(item.id)); setLegacyInstalled((current) => current.filter((entry) => entry.id !== item.id)); showToast(`扩展“${item.name}”已卸载`); }
    catch (cause) { showToast(`卸载失败：${(cause as Error).message}`); }
    finally { setBusy(null); }
  };

  const installLocal = async () => {
    const tf = getTaskflow(); if (!tf) { showToast('桌面桥接未就绪'); return; }
    try {
      const result = await tfCall(() => tf.installExtensionFromFile());
      if (!result.canceled && result.manifest) { await loadInstalled(); setView('installed'); setSelectedId(result.manifest.id); showToast(`扩展“${result.manifest.name}”已安装`); }
    } catch (cause) { showToast(`无法安装本地扩展：${(cause as Error).message}`); }
  };

  const shown = detail?.id === selected?.id ? detail : selected;
  const selectedMarket = shown && isMarketplace(shown) ? shown : null;
  const updateAvailable = Boolean(selectedMarket && installedRecord && selectedMarket.version !== installedRecord.version);

  return <main id="main" className="extensions-workbench">
    <aside className="extensions-sidebar">
      <div className="extensions-title"><h2>扩展</h2><button onClick={() => void installLocal()} title="安装 TaskFlow 扩展清单" aria-label="安装本地扩展"><Upload aria-hidden="true" /></button></div>
      <label className="extensions-search"><Search aria-hidden="true" /><input value={query} onFocus={() => setView('marketplace')} onChange={(event) => setQuery(event.target.value)} placeholder="在 Open VSX 中搜索" aria-label="搜索扩展市场" /></label>
      <div className="extensions-view-tabs">
        <button className={view === 'marketplace' ? 'active' : ''} onClick={() => setView('marketplace')}>市场</button>
        <button className={view === 'installed' ? 'active' : ''} onClick={() => setView('installed')}>已安装 <span>{marketInstalled.length + legacyInstalled.length}</span></button>
      </div>
      <div className="extensions-section-title">{view === 'installed' ? '本机扩展' : query ? `搜索结果 · ${total}` : '热门扩展'}</div>
      <div className="extensions-list">
        {loading && view === 'marketplace' && <div className="extensions-loading"><RefreshCw aria-hidden="true" />正在连接 Open VSX…</div>}
        {!loading && error && <div className="extensions-market-error"><ShieldAlert aria-hidden="true" /><span>{error}</span><button onClick={() => void search(query.trim())}>重试</button></div>}
        {!loading && !error && entries.map((item) => <button className={`extension-list-item ${selected?.id === item.id ? 'active' : ''}`} key={item.id} onClick={() => { setSelectedId(item.id); setTab('details'); }}>
          <span className="extension-list-mark"><ExtensionMark item={item} /></span>
          <span><b>{labelOf(item)}</b><small>{item.description}</small><em>{isMarketplace(item) ? `${item.namespace} · ${compactNumber(item.downloadCount)} 次安装` : `${item.id} · v${item.version}`}</em></span>
          {(isMarketplace(item) ? marketInstalled.some((entry) => entry.id === item.id) : true) && <Check className="extension-installed-check" aria-label="已安装" />}
        </button>)}
        {!loading && !error && !entries.length && <div className="extensions-empty"><PackageOpen aria-hidden="true" /><span>{view === 'installed' ? '尚未安装扩展' : '未找到相关扩展'}</span></div>}
        {view === 'marketplace' && results.length < total && <button className="extensions-load-more" disabled={loadingMore} onClick={() => void search(query.trim(), results.length, true)}>{loadingMore ? '加载中…' : '加载更多'}</button>}
      </div>
    </aside>

    <section className="extension-detail">
      {shown ? <>
        <div className="extension-hero">
          <div className="extension-hero-mark"><ExtensionMark item={shown} large /></div>
          <div className="extension-identity"><h1>{labelOf(shown)}</h1><p>{isMarketplace(shown) ? `${shown.namespace}.${shown.name}` : shown.id}</p><div>
            {isMarketplace(shown) && <span className={shown.verified ? '' : 'unverified'}>{shown.verified ? <BadgeCheck aria-hidden="true" /> : <ShieldAlert aria-hidden="true" />}{shown.verified ? '发布者已验证' : '发布者未验证'}</span>}
            <span>v{shown.version}</span>
            {isMarketplace(shown) && <span><Download aria-hidden="true" />{compactNumber(shown.downloadCount)}</span>}
            {isMarketplace(shown) && shown.averageRating > 0 && <span><Star aria-hidden="true" />{shown.averageRating.toFixed(1)}</span>}
          </div></div>
          <div className="extension-actions">
            {selectedMarket ? installedRecord
              ? <>{updateAvailable && <button className="btn primary" disabled={busy === selectedMarket.id} onClick={() => void install(selectedMarket)}><RefreshCw aria-hidden="true" />更新</button>}<button className="btn" disabled={busy === selectedMarket.id} onClick={() => void toggleEnabled({ ...selectedMarket, enabled: installedRecord.enabled })}>{installedRecord.enabled === false ? '启用' : '禁用'}</button><button className="btn extension-uninstall" disabled={busy === selectedMarket.id} onClick={() => void uninstall(selectedMarket)}><Trash2 aria-hidden="true" />卸载</button></>
              : <button className="btn primary" disabled={busy === selectedMarket.id || selectedMarket.deprecated} onClick={() => void install(selectedMarket)}><Download aria-hidden="true" />{busy === selectedMarket.id ? '安装中…' : selectedMarket.deprecated ? '已弃用' : '安装'}</button>
              : <button className="btn extension-uninstall" disabled={busy === shown.id} onClick={() => void uninstallLegacy(shown as ExtensionManifest)}><Trash2 aria-hidden="true" />卸载</button>}
          </div>
        </div>
        <nav className="extension-detail-tabs"><button className={tab === 'details' ? 'active' : ''} onClick={() => setTab('details')}>详细信息</button><button className={tab === 'contributions' ? 'active' : ''} onClick={() => setTab('contributions')}>功能贡献</button><button className={tab === 'changelog' ? 'active' : ''} onClick={() => setTab('changelog')}>变更日志</button></nav>
        <div className="extension-readme">
          {tab === 'details' && <>
            <h2>{labelOf(shown)}</h2><p>{shown.description || '此扩展没有提供说明。'}</p>
            {selectedMarket && <div className="extension-metrics"><span><b>{compactNumber(selectedMarket.downloadCount)}</b>安装</span><span><b>{selectedMarket.averageRating ? selectedMarket.averageRating.toFixed(1) : '—'}</b>评分</span><span><b>{selectedMarket.license || '未声明'}</b>许可证</span><span><b>{selectedMarket.version}</b>最新版</span></div>}
            {selectedMarket?.readme && <div className="extension-marketplace-copy">{selectedMarket.readme}</div>}
            {selectedMarket && <div className="extension-security"><ShieldCheck aria-hidden="true" /><div><b>{installedRecord?.runtimeStatus === 'declarative-active' ? '扩展贡献已激活' : installedRecord ? '已加载声明式贡献' : 'Open VSX 兼容包'}</b><span>{installedRecord ? `主题 ${installedRecord.contributions?.themes || 0} · 语言 ${installedRecord.contributions?.languages || 0} · 语法 ${installedRecord.contributions?.grammars || 0} · 代码片段 ${installedRecord.contributions?.snippets || 0}${installedRecord.contributions?.requiresRuntime ? '；扩展主程序需要的 VS Code API 正在兼容检测中。' : '，已在 IDE 中生效。'}` : '安装后会安全解包并注册可兼容的声明式贡献。'}</span></div></div>}
            {!selectedMarket && <div className="extension-security"><ShieldCheck aria-hidden="true" /><div><b>受限 TaskFlow 扩展</b><span>扩展不加载 JavaScript，也不能执行命令，只能使用安装时批准的数据能力。</span></div></div>}
            {selectedMarket && (selectedMarket.homepage || selectedMarket.repository) && <div className="extension-links">{selectedMarket.homepage && <a href={selectedMarket.homepage} onClick={(event) => event.preventDefault()}><ExternalLink aria-hidden="true" />主页</a>}{selectedMarket.repository && <a href={selectedMarket.repository} onClick={(event) => event.preventDefault()}><ExternalLink aria-hidden="true" />源代码</a>}</div>}
          </>}
          {tab === 'contributions' && <>
            <h2>功能贡献</h2>
            {selectedMarket ? <><p>安装后 TaskFlow 会解析并注册扩展清单。声明式贡献立即可用，需要 VS Code API 的主程序按兼容状态运行。</p><div className="extension-capabilities">{installedRecord?.contributions && Object.entries(installedRecord.contributions).filter(([key, value]) => typeof value === 'number' && value > 0 && key !== 'declarative').map(([key, value]) => <span key={key}><Check aria-hidden="true" />{key} · {String(value)}</span>)}{[...selectedMarket.categories, ...selectedMarket.tags.slice(0, 8)].map((item) => <span key={item}><Check aria-hidden="true" />{item}</span>)}</div></> : <><p>该声明式扩展仅能使用批准的数据能力。</p><div className="extension-capabilities">{(shown as ExtensionManifest).capabilities.map((capability) => <span key={capability}><Check aria-hidden="true" />{CAPABILITY_LABELS[capability]}</span>)}</div></>}
          </>}
          {tab === 'changelog' && <><h2>变更日志</h2><div className="extension-marketplace-copy">{selectedMarket?.changelog || '发布者没有提供变更日志。'}</div></>}
        </div>
      </> : <div className="extension-detail-empty"><Blocks aria-hidden="true" /><p>{loading ? '正在加载扩展市场…' : '选择一个扩展以查看详细信息'}</p></div>}
    </section>
  </main>;
}
