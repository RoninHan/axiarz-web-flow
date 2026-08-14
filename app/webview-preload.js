// webview 預載入:捕捉頁面元素點擊,回報給宿主(UI 確認閘門用)
const { ipcRenderer } = require('electron');

function buildSelector(el) {
  if (el.id) return '#' + el.id;
  const p = el.parentElement;
  if (!p) return el.tagName.toLowerCase();
  const idx = Array.prototype.indexOf.call(p.children, el) + 1;
  return buildSelector(p) + ' > ' + el.tagName.toLowerCase() + ':nth-child(' + idx + ')';
}

window.addEventListener('click', (e) => {
  let el = e.target;
  while (el && el !== document.body && !(el.textContent || '').trim()) el = el.parentElement;
  if (!el || el === document.body || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') return;
  const rect = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  ipcRenderer.sendToHost('ui:element', {
    sel: buildSelector(el),
    tag: el.tagName,
    text: (el.textContent || '').trim().slice(0, 60),
    color: cs.color,
    bg: cs.backgroundColor,
    fontSize: cs.fontSize,
    x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width),
  });
}, true);
