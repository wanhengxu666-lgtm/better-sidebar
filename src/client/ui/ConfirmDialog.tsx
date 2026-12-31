import { useState } from 'react';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from '../shell/shell.module.css';

export function ConfirmDialog() {
  const req = useWorkbenchStore((s) => s.confirmDialog);
  const close = useWorkbenchStore((s) => s.closeConfirm);
  const [busy, setBusy] = useState(false);

  if (!req) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await req.onConfirm();
    } finally {
      setBusy(false);
      close();
    }
  };

  return (
    <div className={styles.modalBackdrop} onClick={() => !busy && close()}>
      <div className={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ margin: 0, fontSize: 15 }}>{req.title}</h3>
        <p style={{ margin: 0, color: 'var(--bsb-fg-muted)', fontSize: 13 }}>{req.message}</p>
        <div className={styles.modalActions}>
          <button className="bsb-btn" onClick={close} disabled={busy}>
            取消
          </button>
          <button
            className={`bsb-btn ${req.danger ? 'bsb-btn-danger' : 'bsb-btn-primary'}`}
            onClick={() => void handleConfirm()}
            disabled={busy}
          >
            {busy ? '处理中…' : req.confirmLabel ?? '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}
