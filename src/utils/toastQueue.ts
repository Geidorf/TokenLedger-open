import type { ToastMessage, ToastType } from '../types';

export interface QueuedToast extends ToastMessage {
  id: number;
  /** 进行中的提示。同一操作的结果到达时直接替换，不排到它后面。 */
  transient?: boolean;
}

/** 全局通知队列上限：1 条当前展示 + 最多 3 条待播，防止后台通知无限堆积。 */
export const MAX_TOAST_QUEUE = 4;

function isImportantToast(type: ToastType): boolean {
  return type === 'error' || type === 'warning';
}

/**
 * 将新通知加入有界轻队列：
 * - 与当前展示或待播队列中最后一条同类型同文案时，更新身份或跳过重复入队；
 * - 当前展示的是 error/warning 时，后续 info/success 不得冲掉它，排入队尾待展示；
 * - 当前展示的是 info/success 时，高优先级的 error/warning 立即置顶展示，避免紧急告警被挡住；
 * - 超出 MAX_TOAST_QUEUE 时优先淘汰最旧的 info/success，尽量保留 error/warning。
 */
export function enqueueToast(
  queue: readonly QueuedToast[],
  incoming: QueuedToast,
  maxSize = MAX_TOAST_QUEUE,
): QueuedToast[] {
  const limit = Math.max(1, maxSize);
  if (queue.length === 0) return [incoming];

  const [active, ...rest] = queue;
  // 与当前展示的通知完全一致时仅刷新 id（重置计时），不重复排队。
  if (active.type === incoming.type && active.text === incoming.text) {
    return [incoming, ...rest];
  }
  // 扫描、同步这类进行中提示结束后，结果应立刻出现，不能再等它自己消失。
  if (active.transient) {
    return trimToastQueue([incoming, ...rest], limit);
  }
  // 待播队列里已有完全一致的通知，忽略重复入队。
  if (rest.some((item) => item.type === incoming.type && item.text === incoming.text)) {
    return [...queue];
  }

  const activeImportant = isImportantToast(active.type);
  const incomingImportant = isImportantToast(incoming.type);

  // 普通通知展示中遇到高优通知（error/warning）：立即接管当前位。
  if (!activeImportant && incomingImportant) {
    return trimToastQueue([incoming, ...rest], limit);
  }

  // 高优通知展示中又来一条高优通知：插到待播区里所有普通通知之前。
  if (activeImportant && incomingImportant) {
    const firstNormalIndex = rest.findIndex((item) => !isImportantToast(item.type));
    const nextRest = firstNormalIndex === -1
      ? [...rest, incoming]
      : [...rest.slice(0, firstNormalIndex), incoming, ...rest.slice(firstNormalIndex)];
    return trimToastQueue([active, ...nextRest], limit);
  }

  // 其余情况（当前高优 + 新来普通，或同为普通通知）：排入队尾，不冲掉未看完的当前通知。
  return trimToastQueue([active, ...rest, incoming], limit);
}

function trimToastQueue(items: QueuedToast[], limit: number): QueuedToast[] {
  if (items.length <= limit) return items;
  const [active, ...rest] = items;
  const nextRest = [...rest];
  while (1 + nextRest.length > limit) {
    const oldestNormalIndex = nextRest.findIndex((item) => !isImportantToast(item.type));
    if (oldestNormalIndex !== -1) {
      nextRest.splice(oldestNormalIndex, 1);
    } else {
      nextRest.shift();
    }
  }
  return [active, ...nextRest];
}

/**
 * 关闭当前展示的通知并推进队列下一条。
 * 传入 expectedId 时仅当当前队首 id 匹配才移除，防止旧计时器误关新通知。
 */
export function dismissActiveToast(
  queue: readonly QueuedToast[],
  expectedId?: number,
): QueuedToast[] {
  if (queue.length === 0) return [];
  if (expectedId !== undefined && queue[0].id !== expectedId) {
    return [...queue];
  }
  return queue.slice(1);
}
