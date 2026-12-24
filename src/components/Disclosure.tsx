import { ChevronDown, ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { canHoldClosing, useDisclosure, useHeldContent } from '../hooks/useDisclosure';
import { moveRowDrawer } from '../utils/rowDrawers';

type HeldChildren = ReactNode | (() => ReactNode);

interface DisclosureProps extends Omit<ComponentProps<'div'>, 'children' | 'ref'> {
  open: boolean;
  /** 挂载时就开着的也播一次展开，给「列表里新来的一项」用。 */
  appear?: boolean;
  /** 收着时不渲染；要现算的内容传函数。 */
  children: HeldChildren;
}

/**
 * 一块会展开、收起的内容：设置里的说明、图表面板、出现又消失的提示行，都用它。
 * 只管这块内容怎么来去；开关按钮由调用方写，记得配 `aria-expanded` 与 `aria-controls`。
 */
export function Disclosure({ open, appear, children, className, ...rest }: DisclosureProps) {
  const { region, present } = useDisclosure<HTMLDivElement>(open, appear);
  const content = useHeldContent(open, children);
  if (!present) return null;
  return (
    <div {...rest} ref={region} className={className ? `tl-fold ${className}` : 'tl-fold'} inert={!open}>
      {content}
    </div>
  );
}

type DisclosureNoteProps = Pick<ComponentProps<'p'>, 'className' | 'role' | 'id' | 'children'>;

/** 时有时无的一行说明或错误：内容为空就收起，不把下面的按钮一下推开又拉回。 */
export function DisclosureNote(note: DisclosureNoteProps) {
  return <Disclosure open={Boolean(note.children)}><p {...note} /></Disclosure>;
}

interface DisclosureDetailsProps {
  className?: string;
  /** 标题行；箭头用 `DisclosureChevron`。 */
  summary: (open: boolean) => ReactNode;
  summaryProps?: Omit<ComponentProps<'summary'>, 'children' | 'onClick'>;
  onToggle?: (open: boolean) => void;
  children: ReactNode;
}

/** 自己记开合的那一种，仍是原生 `<details>`：读屏与键盘照旧，收起时内容不会瞬间消失。 */
export function DisclosureDetails({ className, summary, summaryProps, onToggle, children }: DisclosureDetailsProps) {
  const [open, setOpen] = useState(false);
  const { region, present } = useDisclosure<HTMLDivElement>(open);
  return (
    <details className={className} open={present} data-open={open || undefined}>
      <summary
        {...summaryProps}
        onClick={(event) => {
          // 原生行为会当场收掉内容，改由状态决定。
          event.preventDefault();
          setOpen(!open);
          onToggle?.(!open);
        }}
      >
        {summary(open)}
      </summary>
      <div ref={region} className="tl-fold" inert={!open}>{children}</div>
    </details>
  );
}

interface DisclosureRowProps {
  open: boolean;
  colSpan: number;
  id?: string;
  /** 写在 `<tr>` 上；底色与内边距写给里面的 `.tl-drawer-sheet`。 */
  className?: string;
  children: HeldChildren;
}

/** 表格里跟在某一行下面的详情行。怎么动见 `src/utils/rowDrawers.ts`。 */
export function DisclosureRow({ open, colSpan, id, className, children }: DisclosureRowProps) {
  const [present, setPresent] = useState(open);
  const row = useRef<HTMLTableRowElement>(null);
  const clip = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const shown = useRef(open);
  const release = useRef<(() => void) | null>(null);
  if (open && !present) setPresent(true);

  useLayoutEffect(() => {
    if (shown.current === open) return;
    shown.current = open;
    if (!row.current || !clip.current || !sheet.current) return;
    if (!open && !canHoldClosing()) {
      setPresent(false);
      return;
    }
    release.current = moveRowDrawer({
      row: row.current, clip: clip.current, sheet: sheet.current, onClosed: () => setPresent(false),
    }, open);
  }, [open]);

  useLayoutEffect(() => {
    if (!present) release.current?.();
  }, [present]);
  useLayoutEffect(() => () => release.current?.(), []);

  const content = useHeldContent(open, children);
  if (!present) return null;
  return (
    <tr ref={row} id={id} className={className ? `tl-drawer ${className}` : 'tl-drawer'} inert={!open}>
      <td colSpan={colSpan}>
        <div ref={clip} className="tl-drawer-clip">
          <div ref={sheet} className="tl-drawer-sheet">{content}</div>
        </div>
      </td>
    </tr>
  );
}

/** 展开箭头。`leading`（写在标题前面）收着朝右、打开朝下；写在行尾的收着朝下、打开朝上。 */
export function DisclosureChevron({ open, leading = false, size = 16 }: { open: boolean; leading?: boolean; size?: number }) {
  const Icon = leading ? ChevronRight : ChevronDown;
  return <Icon size={size} className={leading ? 'tl-chevron is-leading' : 'tl-chevron'} data-open={open || undefined} aria-hidden="true" />;
}
