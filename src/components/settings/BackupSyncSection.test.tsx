import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BackupSyncSection } from './BackupSyncSection';

const seen: Record<string, unknown> = {};
vi.mock('./LocalBackupCard', () => ({
  LocalBackupCard: (props: { isActive?: boolean }) => { seen.backup = props.isActive; return <div>本机备份卡</div>; },
}));
vi.mock('./PeerSyncCard', () => ({
  PeerSyncCard: (props: { isActive?: boolean }) => { seen.peerSync = props.isActive; return <div>WebDAV 卡</div>; },
}));
vi.mock('./PeerSharedUsageCard', () => ({ PeerSharedUsageCard: () => <div>共享用量卡</div> }));
vi.mock('./ExternalLedgerImportCard', () => ({ ExternalLedgerImportCard: () => <div>外部账本卡</div> }));

describe('备份与同步分区（评审 I11）', () => {
  it('收进四张卡，顺序是备份、WebDAV、共享用量、外部账本，各有稳定锚点', () => {
    render(<BackupSyncSection isActive />);
    const section = document.getElementById('settings-backup')!;
    expect(section).toHaveAccessibleName('备份与同步');
    expect(section.firstElementChild).toHaveTextContent('备份与同步');
    const anchors = [...section.children].slice(1).map((child) => [child.id, child.textContent]);
    expect(anchors).toEqual([
      ['settings-local-backup', '本机备份卡'],
      ['settings-webdav-sync', 'WebDAV 卡'],
      ['settings-peer-usage', '共享用量卡'],
      ['settings-external-ledger', '外部账本卡'],
    ]);
    expect(screen.getByText('本机备份卡').parentElement).toHaveAttribute('tabindex', '-1');
  });

  it('分区是否可见原样交给带密码草稿的两张卡', () => {
    render(<BackupSyncSection isActive={false} />);
    expect(seen).toEqual({ backup: false, peerSync: false });
  });
});
