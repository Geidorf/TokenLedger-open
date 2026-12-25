import { useEffect, useMemo, useState } from 'react';
import type { SessionDetailRef } from './sessionDetailRoute';
import {
  buildTimeline,
  loadPeerAverage,
  loadSessionRequests,
  summarizeSession,
  type PeerAverage,
  type SessionRequestsResult,
} from './sessionDetailData';

export type SessionDetailState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'unavailable' }
  | { status: 'empty' }
  /** 读满上限仍没找到完全匹配的记录：不能断定会话不存在。 */
  | { status: 'incomplete' }
  | { status: 'ready'; result: SessionRequestsResult };

type PeerState = PeerAverage | null | 'loading' | 'failed';

const LOADING: SessionDetailState = { status: 'loading' };

/**
 * 读取会话明细，再按会话的工具与最后日期读取同类会话平均。`revision` 变化时重读，读到之前
 * 留着这个会话上一次的结果，由 `reading` 说明还在读。
 */
export function useSessionDetail(ref: SessionDetailRef, timezone: string, revision: number) {
  const { sessionId, tool } = ref;
  const key = JSON.stringify([sessionId, tool, timezone]);
  const [read, setRead] = useState<{ key: string; revision: number; state: SessionDetailState } | null>(null);
  const [peerRead, setPeerRead] = useState<{ key: string; peer: PeerState } | null>(null);
  const state = read?.key === key ? read.state : LOADING;
  const reading = read?.key !== key || read.revision !== revision;
  const peer = peerRead?.key === key ? peerRead.peer : 'loading';

  useEffect(() => {
    let current = true;
    const settle = (next: SessionDetailState) => { if (current) setRead({ key, revision, state: next }); };
    loadSessionRequests({ sessionId, tool }, timezone)
      .then(result => {
        if (!result) settle({ status: 'unavailable' });
        else if (!result.items.length) settle({ status: result.truncated ? 'incomplete' : 'empty' });
        else settle({ status: 'ready', result });
      })
      .catch(() => settle({ status: 'failed' }));
    return () => { current = false; };
  }, [key, sessionId, tool, timezone, revision]);

  const timeline = useMemo(() => (state.status === 'ready' ? buildTimeline(state.result.items) : []), [state]);
  const summary = useMemo(() => (timeline.length ? summarizeSession(timeline) : null), [timeline]);

  const peerTool = summary && summary.tools.length === 1 ? summary.tool : null;
  const peerLastAt = summary?.lastAt ?? null;
  useEffect(() => {
    if (state.status !== 'ready') return;
    let current = true;
    const settle = (next: PeerState) => { if (current) setPeerRead({ key, peer: next }); };
    if (!peerTool || !peerLastAt) settle(null);
    else {
      loadPeerAverage({ sessionId, tool: peerTool, lastAt: peerLastAt }, timezone)
        .then(settle)
        .catch(() => settle('failed'));
    }
    return () => { current = false; };
  }, [state, key, peerTool, peerLastAt, sessionId, timezone]);

  return { state, reading, timeline, summary, peer };
}
