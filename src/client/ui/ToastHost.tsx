import { X } from 'lucide-react';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from '../shell/shell.module.css';

export function ToastHost() {
  const toasts = useWorkbenchStore((s) => s.toasts);
  const dismiss = useWorkbenchStore((s) => s.dismissToast);
  if (toasts.length === 0) return null;

  return (
    <div className={styles.toastStack} role="status" aria-live="polite">
      {toasts.map((t) => {
        const cls =
          t.tone === 'success'
            ? styles.toastSuccess
            : t.tone === 'error'
              ? styles.toastError
              : t.tone === 'warning'
                ? styles.toastWarning
                : styles.toastInfo;
        return (
          <div key={t.id} className={`${styles.toast} ${cls}`}>
            <span>{t.text}</span>
            <button className="bsb-icon-btn" onClick={() => dismiss(t.id)} aria-label="关闭通知">
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
