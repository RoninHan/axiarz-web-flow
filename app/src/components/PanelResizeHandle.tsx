import { useEffect, type KeyboardEvent, type PointerEvent } from 'react';

type Props = {
  side: 'left' | 'right';
  width: number;
  setWidth: (width: number) => void;
  min: number;
  max: number;
  initial: number;
  storageKey: string;
  label: string;
};

export function storedPanelWidth(key: string, initial: number, min: number, max: number) {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : initial;
  } catch { return initial; }
}

export default function PanelResizeHandle({ side, width, setWidth, min, max, initial, storageKey, label }: Props) {
  useEffect(() => {
    try { localStorage.setItem(storageKey, String(width)); } catch {}
  }, [storageKey, width]);

  const clamp = (value: number) => Math.min(max, Math.max(min, value));
  const start = (event: PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const originX = event.clientX;
    const originWidth = width;
    const node = event.currentTarget;
    node.setPointerCapture(event.pointerId);
    document.documentElement.classList.add('panel-resizing');
    const move = (moveEvent: globalThis.PointerEvent) => {
      const delta = side === 'right' ? moveEvent.clientX - originX : originX - moveEvent.clientX;
      setWidth(clamp(originWidth + delta));
    };
    const stop = () => {
      document.documentElement.classList.remove('panel-resizing');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop, { once: true });
    window.addEventListener('pointercancel', stop, { once: true });
  };
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    setWidth(clamp(width + direction * (side === 'right' ? 12 : -12)));
  };
  return <div className={`panel-resize-handle ${side}`} role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0} onPointerDown={start} onKeyDown={keydown} onDoubleClick={() => setWidth(initial)} />;
}
