import { AlertTriangle } from 'lucide-react';
import { createPortal } from 'react-dom';
import type { ConfirmationRequest } from '../utils/confirmation';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { t } from '../i18n';
import { ModalDialogShell } from './ModalDialogShell';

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
  alternative,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const { dialogRef, cancelRef } = useModalDialogFocus({ onEscape: onCancel });

  const dialog = (
    <ModalDialogShell
      title={title}
      titleId="confirm-dialog-title"
      describedBy="confirm-dialog-description"
      role="alertdialog"
      variantClass={`confirm-dialog-${tone}`}
      icon={<AlertTriangle className="h-5 w-5" />}
      onClose={onCancel}
      sectionRef={dialogRef}
      stopPropagation
      footer={
        <>
          <button ref={cancelRef} className="ghost-inline" type="button" onClick={onCancel}>
            {cancelLabel}
          </button>
          {alternative && (
            <button
              className="ghost-inline"
              type="button"
              onClick={() => {
                alternative.onSelect();
                onConfirm();
              }}
            >
              {alternative.label}
            </button>
          )}
          <button className={tone === 'danger' ? 'danger-inline' : 'primary-inline'} type="button" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p id="confirm-dialog-description" className="confirm-dialog-description">{description}</p>
    </ModalDialogShell>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
