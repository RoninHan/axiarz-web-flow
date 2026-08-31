import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { ExtensionManifest, getTaskflow, StackAdapter, tfCall } from '../bridge';
import { usePipeline } from '../store';

const capabilityLabels: Array<[keyof StackAdapter['capabilities'], string]> = [
  ['codegen', '代码生成'], ['test', '测试生成'], ['contract', '契约测试'], ['preview', '本机预览'], ['browser', '浏览器 E2E'],
];

export default function StackAdapterCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [items, setItems] = useState<StackAdapter[]>([]);
  const emptyDraft = { id: 'custom-', label: '', family: 'fullstack-js' as const, entry: 'src/main.ts', depFile: 'package.json', frontend: 'React', backend: 'NestJS', database: 'PostgreSQL + Prisma', auth: 'JWT + Passport', packageManager: 'pnpm', agentInstructions: '' };
  const [draft, setDraft] = useState<Omit<StackAdapter, 'builtin' | 'lang' | 'routeStyle' | 'capabilities'>>(emptyDraft);
  const [error, setError] = useState('');
  const sync = usePipeline((state) => state.syncStackAdapters);
  const showToast = usePipeline((state) => state.showToast);
  const load = async () => {
    const tf = getTaskflow(); if (!tf) return;
    const next = await tfCall(() => tf.listStackAdapters()); setItems(next); sync(next);
  };
  useEffect(() => { if (open) void load().catch((e) => setError(String(e))); }, [open]);
  const family = (value: 'fullstack-js' | 'python') => setDraft((old) => ({ ...old, family: value, entry: value === 'python' ? 'main.py' : 'src/main.ts', depFile: value === 'python' ? 'pyproject.toml' : 'package.json', packageManager: value === 'python' ? 'uv' : 'pnpm' }));
  const preset = (kind: 'nest' | 'next' | 'django') => {
    if (kind === 'nest') setDraft({ ...emptyDraft, id: 'custom-nest-postgres', label: 'NestJS + PostgreSQL' });
    if (kind === 'next') setDraft({ ...emptyDraft, id: 'custom-next-postgres', label: 'Next.js + PostgreSQL', entry: 'src/app/page.tsx', frontend: 'Next.js App Router', backend: 'Next.js Route Handlers', auth: 'Auth.js' });
    if (kind === 'django') setDraft({ ...emptyDraft, id: 'custom-django-postgres', label: 'Django + PostgreSQL', family: 'python', entry: 'manage.py', depFile: 'pyproject.toml', frontend: 'Django Templates', backend: 'Django + DRF', database: 'PostgreSQL', auth: 'Django Auth', packageManager: 'uv' });
  };
  const save = async () => {
    const tf = getTaskflow(); if (!tf) return;
    setError('');
    try { const saved = await tfCall(() => tf.saveStackAdapter(draft)); await load(); usePipeline.getState().selectStack(saved.id); showToast('技术栈已保存并设为当前选择'); setDraft(emptyDraft); }
    catch (e) { setError((e as Error).message); }
  };
  const remove = async (id: string) => {
    const tf = getTaskflow(); if (!tf) return;
    await tfCall(() => tf.removeStackAdapter(id)); await load(); showToast('适配器已移除');
  };
  if (!open) return null;
  return <div className="modal-overlay"><div className="modal-box adapter-center">
    <div className="adapter-head"><div><small>Stack Composer</small><h3>自定义技术栈</h3><p>组合工程技术并交给通用 Agent 实施；执行仍受 Phase 4 安全门禁保护。</p></div><button className="btn" onClick={onClose}>关闭</button></div>
    <div className="adapter-layout"><section className="adapter-list">
      {items.map((item) => <article className="adapter-card" key={item.id}><div><b>{item.label}</b><code>{item.id}</code></div><span className={item.builtin ? 'tag' : 'tag ready'}>{item.builtin ? '内置' : '自定义'}</span><small>{item.builtin ? (item.family === 'python' ? 'Python · FastAPI · SQLite' : 'Node.js · Express · SQLite') : [item.frontend, item.backend, item.database].filter(Boolean).join(' · ')}</small><div className="adapter-caps">{capabilityLabels.map(([key, label]) => <span key={key}>{item.capabilities[key] ? <Check aria-hidden="true" /> : '—'} {label}</span>)}</div>{!item.builtin && <button className="link danger" onClick={() => void remove(item.id)}>移除</button>}</article>)}
    </section><section className="adapter-form"><h4>技术栈配置器</h4><div className="stack-presets"><button onClick={() => preset('nest')}>NestJS</button><button onClick={() => preset('next')}>Next.js</button><button onClick={() => preset('django')}>Django</button></div><div className="adapter-form-grid"><label>ID<input value={draft.id} onChange={(e) => setDraft({ ...draft, id: e.target.value.toLowerCase() })} placeholder="custom-nest-postgres" /></label><label>显示名称<input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="NestJS + PostgreSQL" /></label><label>运行时族<select value={draft.family} onChange={(e) => family(e.target.value as 'fullstack-js' | 'python')}><option value="fullstack-js">Node.js / TypeScript</option><option value="python">Python</option></select></label><label>包管理器<input list="package-managers" value={draft.packageManager} onChange={(e) => setDraft({ ...draft, packageManager: e.target.value })} /><datalist id="package-managers"><option>pnpm</option><option>npm</option><option>yarn</option><option>uv</option><option>poetry</option></datalist></label><label>前端<input list="frontends" value={draft.frontend} onChange={(e) => setDraft({ ...draft, frontend: e.target.value })} /><datalist id="frontends"><option>React</option><option>Next.js App Router</option><option>Vue</option><option>Angular</option><option>SvelteKit</option><option>无前端</option></datalist></label><label>后端<input list="backends" value={draft.backend} onChange={(e) => setDraft({ ...draft, backend: e.target.value })} /><datalist id="backends"><option>NestJS</option><option>Express</option><option>Fastify</option><option>Next.js Route Handlers</option><option>Django + DRF</option><option>FastAPI</option></datalist></label><label>数据库 / ORM<input list="databases" value={draft.database} onChange={(e) => setDraft({ ...draft, database: e.target.value })} /><datalist id="databases"><option>PostgreSQL + Prisma</option><option>PostgreSQL + TypeORM</option><option>MySQL + Prisma</option><option>MongoDB + Mongoose</option><option>SQLite</option></datalist></label><label>认证<input list="auth-methods" value={draft.auth} onChange={(e) => setDraft({ ...draft, auth: e.target.value })} /><datalist id="auth-methods"><option>JWT + Passport</option><option>Session</option><option>OAuth 2.0</option><option>Auth.js</option><option>Django Auth</option></datalist></label><label>入口文件<input value={draft.entry} onChange={(e) => setDraft({ ...draft, entry: e.target.value })} /></label><label>工程清单<input value={draft.depFile} onChange={(e) => setDraft({ ...draft, depFile: e.target.value })} /></label></div><label>Agent 工程约束<textarea rows={3} value={draft.agentInstructions} onChange={(e) => setDraft({ ...draft, agentInstructions: e.target.value })} placeholder="例如：采用模块化单体、Prisma migration、Jest + Supertest，并生成 Dockerfile" /></label><div className="security-note ok">仅保存声明式配置，不允许注入执行命令；生成、测试与文件写入继续接受安全门禁和质量门禁。</div>{error && <div className="settings-error">{error}</div>}<button className="btn primary" onClick={() => void save()}>保存并选择此技术栈</button></section></div>
    <ExtensionRegistry />
  </div></div>;
}

function ExtensionRegistry() {
  const [items, setItems] = useState<ExtensionManifest[]>([]);
  const [draft, setDraft] = useState<ExtensionManifest>({ taskflowExtension: 1, id: 'ext-', name: '', version: '1.0.0', description: '', capabilities: ['read:spec'] });
  const showToast = usePipeline((state) => state.showToast);
  const load = async () => { const tf = getTaskflow(); if (tf) setItems(await tfCall(() => tf.listExtensions())); };
  useEffect(() => { void load(); }, []);
  const toggle = (capability: ExtensionManifest['capabilities'][number]) => setDraft((old) => ({ ...old, capabilities: old.capabilities.includes(capability) ? old.capabilities.filter((item) => item !== capability) : [...old.capabilities, capability] }));
  const save = async () => { const tf = getTaskflow(); if (!tf) return; await tfCall(() => tf.registerExtension(draft)); await load(); showToast('受限扩展清单已注册'); };
  const remove = async (id: string) => { const tf = getTaskflow(); if (!tf) return; await tfCall(() => tf.removeExtension(id)); await load(); };
  return <section className="extension-registry"><div><small>声明式扩展 API</small><h4>能力授权</h4><p>扩展不加载脚本，只能通过受控 Host 读取规格/报告或写入隔离产物目录。</p></div><div className="extension-items">{items.map((item) => <article key={item.id}><b>{item.name}</b><code>{item.id}@{item.version}</code><div>{item.capabilities.map((cap) => <span key={cap}>{cap}</span>)}</div><button className="link danger" onClick={() => void remove(item.id)}>移除</button></article>)}</div><div className="extension-form"><input value={draft.id} onChange={(e) => setDraft({ ...draft, id: e.target.value.toLowerCase() })} placeholder="ext-audit-export" /><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="扩展名称" /><input value={draft.version} onChange={(e) => setDraft({ ...draft, version: e.target.value })} placeholder="1.0.0" /><div>{(['read:spec', 'read:reports', 'write:artifacts'] as const).map((cap) => <label key={cap}><input type="checkbox" checked={draft.capabilities.includes(cap)} onChange={() => toggle(cap)} />{cap}</label>)}</div><button className="btn primary" onClick={() => void save()}>注册清单</button></div></section>;
}
