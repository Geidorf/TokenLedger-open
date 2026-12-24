import { FolderOpen } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { useState } from 'react';
import { t } from '../i18n';

export type PathPickerKind = 'folder' | 'file';

export interface PathPickerButtonProps {
  kind: PathPickerKind;
  /** 用户选好之后拿到完整路径；取消时不调用。 */
  onPick: (path: string) => void;
  disabled?: boolean;
  /** 给读屏用的完整说法，例如「为备份文件夹选择文件夹」。不给就用按钮上的字。 */
  ariaLabel?: string;
  className?: string;
}

/**
 * 文本框旁边的「浏览…」：弹出系统的文件或文件夹选择框，把选中的路径交给调用方。
 * 文本框照旧可以手输；选择框打不开（例如浏览器预览）时按钮什么都不改。
 */
export function PathPickerButton({ kind, onPick, disabled, ariaLabel, className = 'secondary-inline' }: PathPickerButtonProps) {
  const [open, setOpen] = useState(false);
  const pick = async () => {
    setOpen(true);
    try {
      const picked = await (async () => invoke<unknown>('pick_local_path', { kind }))();
      if (typeof picked === 'string' && picked !== '') onPick(picked);
    } catch {
      // 打不开选择框时保持原值，文本框仍可手输。
    } finally {
      setOpen(false);
    }
  };
  return (
    <button
      className={className}
      type="button"
      onClick={() => void pick()}
      disabled={disabled || open}
      aria-label={ariaLabel}
      aria-busy={open || undefined}
      title={t(kind === 'folder' ? 'pathPicker.folderTitle' : 'pathPicker.fileTitle')}
    >
      <FolderOpen className="h-4 w-4" />
      {t('pathPicker.browse')}
    </button>
  );
}
