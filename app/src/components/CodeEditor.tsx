import { useEffect, useMemo, useRef } from 'react';
import Editor, { loader, type Monaco } from '@monaco-editor/react';
import * as monacoApi from 'monaco-editor';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import { getTaskflow, tfCall } from '../bridge';
import { extensionCatalog, extensionLanguage } from '../extension-runtime';

self.MonacoEnvironment = { getWorker(_moduleId: string, label: string) {
  if (label === 'json') return new jsonWorker();
  if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
  if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
  if (label === 'typescript' || label === 'javascript') return new tsWorker();
  return new editorWorker();
} };
loader.config({ monaco: monacoApi });

function monacoLanguage(path: string) {
  const extension = extensionLanguage(path); if (extension) return extension;
  if (/\.tsx$/i.test(path)) return 'typescript'; if (/\.ts$/i.test(path)) return 'typescript';
  if (/\.jsx?$/i.test(path)) return 'javascript'; if (/\.css$/i.test(path)) return 'css'; if (/\.scss$/i.test(path)) return 'scss';
  if (/\.html?$/i.test(path)) return 'html'; if (/\.json$/i.test(path)) return 'json'; if (/\.md$/i.test(path)) return 'markdown';
  if (/\.py$/i.test(path)) return 'python'; if (/\.go$/i.test(path)) return 'go'; if (/\.rs$/i.test(path)) return 'rust'; return 'plaintext';
}

export default function CodeEditor({ path, project, value, readOnly, onChange, onCursor }: { path: string; project: string | null; value: string; readOnly: boolean; onChange: (value: string) => void; onCursor: (line: number, column: number) => void }) {
  const language = monacoLanguage(path);
  const completionDisposable = useRef<{ dispose(): void } | null>(null);
  const snippetDisposables = useRef<Array<{ dispose(): void }>>([]);
  const modelPath = useMemo(() => `file:///${path || 'untitled.txt'}`, [path]);
  useEffect(() => () => { completionDisposable.current?.dispose(); snippetDisposables.current.forEach((item) => item.dispose()); }, []);
  const mount = (editor: monacoApi.editor.IStandaloneCodeEditor, monaco: Monaco) => {
    editor.onDidChangeCursorPosition((event) => onCursor(event.position.lineNumber, event.position.column));
    const publishContext = () => {
      const model = editor.getModel();
      const selection = editor.getSelection();
      if (!model || !selection) return;
      window.dispatchEvent(new CustomEvent('taskflow:editor-context', { detail: {
        file: path,
        language,
        selection: model.getValueInRange(selection),
        startLine: selection.startLineNumber,
        endLine: selection.endLineNumber,
        symbol: model.getWordAtPosition(selection.getStartPosition())?.word || '',
      } }));
    };
    editor.onDidChangeCursorSelection(publishContext);
    editor.onDidFocusEditorText(publishContext);
    publishContext();
    completionDisposable.current?.dispose();
    completionDisposable.current = monaco.languages.registerInlineCompletionsProvider(language, {
      async provideInlineCompletions(model, position, _context, token) {
        if (!project || readOnly || token.isCancellationRequested) return { items: [] };
        const offset = model.getOffsetAt(position); const text = model.getValue();
        const before = text.slice(Math.max(0, offset - 18000), offset); const after = text.slice(offset, offset + 3000);
        if (before.trim().length < 8) return { items: [] };
        await new Promise((resolve) => setTimeout(resolve, 550));
        if (token.isCancellationRequested) return { items: [] };
        const tf = getTaskflow(); if (!tf) return { items: [] };
        try {
          const result = await tfCall(() => tf.getInlineCompletion(project, path, before, after, language));
          return result.text ? { items: [{ insertText: result.text, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) }] } : { items: [] };
        } catch { return { items: [] }; }
      }, freeInlineCompletions() {},
    });
    snippetDisposables.current.forEach((item) => item.dispose()); snippetDisposables.current = [];
    for (const contribution of extensionCatalog().snippets.filter((item) => !item.language || item.language === language)) {
      try {
        const snippets = JSON.parse(contribution.content) as Record<string, { prefix?: string | string[]; body?: string | string[]; description?: string }>;
        snippetDisposables.current.push(monaco.languages.registerCompletionItemProvider(language, {
          provideCompletionItems(model, position) {
            const word = model.getWordUntilPosition(position);
            const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
            const suggestions = Object.entries(snippets).flatMap(([label, snippet]) => {
              const prefixes = (Array.isArray(snippet.prefix) ? snippet.prefix : [snippet.prefix]).filter(Boolean);
              return prefixes.map((prefix) => ({ label, detail: snippet.description, insertText: Array.isArray(snippet.body) ? snippet.body.join('\n') : String(snippet.body || ''), insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet, kind: monaco.languages.CompletionItemKind.Snippet, filterText: String(prefix), range }));
            });
            return { suggestions };
          },
        }));
      } catch {}
    }
  };
  return <div className="monaco-editor-host"><Editor path={modelPath} language={language} value={value} theme={document.documentElement.classList.contains('theme-light') ? 'vs' : 'vs-dark'} onMount={mount} onChange={(next) => onChange(next ?? '')} options={{ readOnly, automaticLayout: true, fontSize: 13, lineHeight: 22, minimap: { enabled: true }, wordWrap: 'off', tabSize: 2, insertSpaces: true, smoothScrolling: true, cursorSmoothCaretAnimation: 'on', suggestOnTriggerCharacters: true, quickSuggestions: true, inlineSuggest: { enabled: true }, padding: { top: 12, bottom: 20 }, scrollBeyondLastLine: false, renderWhitespace: 'selection', bracketPairColorization: { enabled: true } }} /></div>;
}
