import { useEffect, useRef, useState } from 'react';

type Item = { label: string; run: () => void; disabled?: boolean; testId?: string; danger?: boolean };

export function Menu({ label, items }: { label: string; items: (Item | null)[] }) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const last = useRef(false);
  const options = () => Array.from(panel.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? []);
  function close() {
    setAnchor(null);
    button.current?.focus();
  }
  function open(end = false) {
    last.current = end;
    setAnchor(button.current!.getBoundingClientRect());
  }
  useEffect(() => {
    if (!anchor) return;
    options().at(last.current ? -1 : 0)?.focus();
    function outside(event: PointerEvent) {
      if (!button.current?.parentElement?.contains(event.target as Node)) setAnchor(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [anchor]);
  return (
    <div onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setAnchor(null);
    }}>
      <button type="button" ref={button} className="menu-button" aria-haspopup="menu" aria-expanded={!!anchor} onClick={() => anchor ? close() : open()}
        onKeyDown={event => {
          if (event.key === 'Escape' && anchor) {
            event.preventDefault();
            event.stopPropagation();
            close();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            open(event.key === 'ArrowUp');
          }
        }}>{label} <span aria-hidden="true">▾</span></button>
      {anchor && <div ref={panel} className="menu" role="menu" aria-label={label}
        style={{ left: Math.max(4, Math.min(anchor.left, innerWidth - 238)), top: anchor.bottom + 4 }}
        onKeyDown={event => {
          const buttons = options();
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          switch (event.key) {
            case 'Escape': close(); break;
            case 'Home': buttons[0]?.focus(); break;
            case 'End': buttons.at(-1)?.focus(); break;
            case 'ArrowDown': buttons[(index + 1) % buttons.length]?.focus(); break;
            case 'ArrowUp': buttons.at(index - 1)?.focus(); break;
            default: return;
          }
          event.preventDefault();
          event.stopPropagation();
        }}>
        {items.map((item, index) => item ?
          <button role="menuitem" key={item.label} disabled={item.disabled} data-testid={item.testId}
            className={item.danger ? 'danger' : 'ghost'} onClick={() => { close(); item.run(); }}>{item.label}</button>
          : <hr key={index} />)}
      </div>}
    </div>
  );
}
