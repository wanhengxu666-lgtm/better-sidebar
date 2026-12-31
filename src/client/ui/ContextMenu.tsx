import { useEffect, useRef } from 'react';
import styles from '../shell/shell.module.css';

export interface ContextMenuItem {
  id: string;
  label?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  shortcut?: string;
  onSelect?: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const safeLeft = Math.min(x, window.innerWidth - 210);
  const safeTop = Math.min(y, window.innerHeight - Math.min(items.length * 30 + 16, 360));

  return (
    <div
      ref={ref}
      className={styles.contextMenu}
      style={{ left: Math.max(6, safeLeft), top: Math.max(6, safeTop) }}
    >
      {items.map((item) =>
        item.separator ? (
          <div key={item.id} className={styles.contextMenuSep} />
        ) : (
          <button
            key={item.id}
            disabled={item.disabled}
            className={`${styles.contextMenuItem} ${item.danger ? styles.contextMenuDanger : ''}`}
            onClick={() => {
              onClose();
              item.onSelect?.();
            }}
          >
            <span>{item.label}</span>
            {item.shortcut && (
              <span style={{ fontSize: 11, color: 'var(--bsb-fg-muted)' }}>{item.shortcut}</span>
            )}
          </button>
        ),
      )}
    </div>
  );
}
