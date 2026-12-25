import { toggleSetMember } from '../../utils/toggleSetMember';
import { useBusyAction } from '../../hooks/useBusyAction';
import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Monitor, Trash2 } from 'lucide-react';
import { DisclosurePanel, SettingsActionRow, SettingsCard, SettingsGroup } from './SettingsPrimitives';
import { t, useLang } from '../../i18n';
import { formatLocalDateTime } from '../../utils/format';
import { ActionLabel } from '../ActionLabel';
import { Disclosure } from '../Disclosure';

export interface PeerSharedComputer {
  id: string;
  name: string;
  days: number;
  latest: string;
  enabled: boolean;
}

export interface PeerSharedPulled {
  id: string;
  name: string;
  days: number;
  calls: number;
}

export interface PeerSharedMeta {
  pulledAt: string;
  computers: PeerSharedPulled[];
}

export interface PeerSharedListing {
  computers: PeerSharedComputer[];
  last: PeerSharedMeta | null;
}

function pulledNote(meta: PeerSharedMeta) {
  if (meta.computers.length === 0) return t('peer.none');
  const calls = meta.computers.reduce((sum, c) => sum + c.calls, 0);
  return t('peer.pulled', { computers: meta.computers.length, calls, at: formatLocalDateTime(meta.pulledAt) });
}

/**
 * 「数据与帮助」里的其他电脑共享用量：外部网关会把每台电脑每天的调用加密放在同一个
 * WebDAV 文件夹里。默认一台都不统计；云同步按原始电脑上传汇总。
 */
export function PeerSharedUsageCard() {
  useLang();
  const [listing, setListing] = useState<PeerSharedListing | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // 两行按钮各记各的结果，写在按下的那一行下面。
  const remote = useBusyAction<'list' | 'clear'>();
  const counting = useBusyAction<'pull'>();
  const busy = remote.busy ?? counting.busy;

  const list = () => remote.run('list', async () => {
    const next = await invoke<PeerSharedListing>('peer_sync_shared_list');
    setListing(next);
    setPicked(new Set(next.computers.filter((c) => c.enabled).map((c) => c.id)));
    if (next.computers.length === 0) remote.setNote(t('peer.emptyRemote'));
    counting.setNote(next.last ? pulledNote(next.last) : '');
  });

  const pull = () => counting.run('pull', async () => {
    const meta = await invoke<PeerSharedMeta>('peer_sync_shared_pull', { ids: [...picked] });
    setListing((current) => current && {
      computers: current.computers.map((c) => ({ ...c, enabled: picked.has(c.id) })),
      last: meta,
    });
    counting.setNote(pulledNote(meta));
    remote.setNote('');
  });

  const clear = () => remote.run('clear', async () => {
    await invoke('peer_sync_shared_clear');
    setPicked(new Set());
    setListing((current) => current && {
      computers: current.computers.map((c) => ({ ...c, enabled: false })),
      last: null,
    });
    counting.setNote('');
    remote.setNote(t('peer.cleared'));
  });

  const toggle = (id: string) => {
    setPicked((current) => toggleSetMember(current, id));
  };

  return (
    <SettingsCard title={t('peer.title')}>
      <SettingsGroup>
        <p className="settings-project-note">{t('peer.intro')}</p>
        <SettingsActionRow busy={busy !== null} error={remote.error} note={remote.note}>
          <button className="secondary-inline" type="button" onClick={() => void list()} disabled={busy !== null}>
            <ActionLabel icon={Monitor} now={busy === 'list' && { text: t('peer.listing') }}>{t('peer.list')}</ActionLabel>
          </button>
          {/* 不依赖服务器：离线或改了密码也能停止统计并删除本机副本。 */}
          <button className="secondary-inline" type="button" onClick={() => void clear()} disabled={busy !== null}>
            <ActionLabel icon={Trash2} now={busy === 'clear' && { text: t('peer.clearing') }}>{t('peer.clear')}</ActionLabel>
          </button>
        </SettingsActionRow>
        <Disclosure open={Boolean(listing?.computers.length)}>{listing && (
          <div className="settings-peer-preview" aria-label={t('peer.region')}>
            <ul className="settings-peer-list">
              {listing.computers.map((c) => (
                <li key={c.id}>
                  <label>
                    <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
                    <span className="settings-peer-name">{c.name || c.id}</span>
                    <span className="settings-peer-meta">{t('peer.meta', { days: c.days, latest: c.latest })}</span>
                  </label>
                </li>
              ))}
            </ul>
            <SettingsActionRow busy={busy !== null} error={counting.error} note={counting.note}>
              <button className="primary-inline" type="button" onClick={() => void pull()} disabled={busy !== null}>
                <ActionLabel now={busy === 'pull' && { text: t('peer.pulling') }}>{picked.size > 0 ? t('peer.pullSome', { count: picked.size }) : t('peer.pullNone')}</ActionLabel>
              </button>
            </SettingsActionRow>
          </div>
        )}</Disclosure>
        <DisclosurePanel title={t('peer.details')}>
          <div className="settings-project-copy">
            <ul>
              <li>{t('peer.detail1')}</li>
              <li>{t('peer.detail2')}</li>
              <li>{t('peer.detail3')}</li>
              <li>{t('peer.detail4')}</li>
            </ul>
          </div>
        </DisclosurePanel>
      </SettingsGroup>
    </SettingsCard>
  );
}
