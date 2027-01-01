import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search } from 'lucide-react';
import { useExitTransition } from '../hooks/useExitTransition';
import { useModalDialogFocus } from '../hooks/useModalDialogFocus';
import { t, useLang } from '../i18n';

export interface PaletteCommand {
  id: string;
  readonly label: string;
  /** 右侧的小字：它属于哪一类，或此刻的状态。 */
  hint: string;
  /** 用户会拿来找它、但没写在名字里的说法，空格隔开。 */
  terms?: string;
  run: () => void;
}

const normalize = (text: string) => text.trim().toLowerCase();

/** 名字开头就对上的排前面，其次是名字里有，最后是别的说法对上。 */
export function matchCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...commands];
  return commands
    .map((command, index) => {
      const label = normalize(command.label);
      const rest = normalize(`${command.hint} ${command.terms ?? ''}`);
      if (!words.every((word) => label.includes(word) || rest.includes(word))) return null;
      return { command, index, rank: label.startsWith(words[0]) ? 0 : label.includes(words[0]) ? 1 : 2 };
    })
    .filter((entry) => entry !== null)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.command);
}

/** 搜索或跳转：页面、设置分区、时间范围和几件顺手的事，输入几个字、回车就到。 */
export function CommandPalette({ commands, onClose }: { commands: readonly PaletteCommand[]; onClose: () => void }) {
  useLang();
  const id = useId();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const overlay = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useExitTransition(overlay);
  const { dialogRef } = useModalDialogFocus<HTMLElement>({ onEscape: onClose, initialFocus: 'input' });
  const found = matchCommands(commands, query);
  const active = Math.min(at, found.length - 1);

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active, query]);

  const run = (command: PaletteCommand | undefined) => {
    if (!command) return;
    onClose();
    // 先让面板还回焦点，再做事：要去的页面自己会接走焦点。
    window.requestAnimationFrame(() => command.run());
  };

  return createPortal(
    <div ref={overlay} className="modal-overlay palette-overlay" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="palette" role="dialog" aria-modal="true" aria-label={t('palette.open')} tabIndex={-1}>
        <div className="palette-field">
          <Search aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-activedescendant={found[active] ? `${id}-${found[active].id}` : undefined}
            aria-autocomplete="list"
            aria-label={t('palette.open')}
            placeholder={t('palette.placeholder')}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setAt(0); }}
            onKeyDown={(event) => {
              // 输入法还在选字时，回车和方向键归它。
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                run(found[active]);
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (found.length) setAt((active + (event.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
              }
            }}
          />
        </div>
        <ul ref={list} id={`${id}-list`} className="palette-list tl-scrollbar" role="listbox" aria-label={t('palette.results')}>
          {found.map((command, index) => (
            <li
              key={command.id}
              id={`${id}-${command.id}`}
              role="option"
              aria-selected={index === active}
              onPointerMove={() => { if (index !== active) setAt(index); }}
              onClick={() => run(command)}
            >
              <span>{command.label}</span>
              <small>{command.hint}</small>
            </li>
          ))}
        </ul>
        {found.length === 0 && <p className="palette-none" role="status">{t('palette.none', { query: query.trim() })}</p>}
      </section>
    </div>,
    document.body,
  );
}
