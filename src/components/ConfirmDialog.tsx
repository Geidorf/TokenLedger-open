import { AlertTriangle } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { ConfirmationRequest } from '../utils/confirmation';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { t } from '../i18n';

interface ConfirmDialogProps extends ConfirmationRequest {
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel = t('ui.confirm'),
  cancelLabel = t('ui.cancel'),
  tone = 'primary',
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const { dialogRef, cancelRef } = useModalDialogFocus({ onEscape: onCancel });

  const dialog = (
    <div
      className="modal-overlay confirm-overlay"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section
        ref={dialogRef}
        className={`modal-content confirm-dialog confirm-dialog-${tone}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-description"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="confirm-dialog-icon" aria-hidden="true">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="confirm-dialog-copy">
          <h2 id="confirm-dialog-title" className="confirm-dialog-title">{title}</h2>
          <p id="confirm-dialog-description" className="confirm-dialog-description">{description}</p>
        </div>
        <footer className="confirm-dialog-actions">
          <button ref={cancelRef} className="ghost-inline" type="button" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button className={tone === 'danger' ? 'danger-inline' : 'primary-inline'} type="button" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </footer>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
