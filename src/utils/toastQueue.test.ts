import { describe, expect, it } from 'vitest';
import {
  dismissActiveToast,
  enqueueToast,
  MAX_TOAST_QUEUE,
  type QueuedToast,
} from './toastQueue';

describe('toastQueue', () => {
  it('后台 info/success 不会冲掉用户尚未看完的 error 或 warning', () => {
    let queue: QueuedToast[] = [];
    queue = enqueueToast(queue, { id: 1, type: 'error', text: '同步失败：网络超时' });
    queue = enqueueToast(queue, { id: 2, type: 'info', text: '后台扫描完成' });
    queue = enqueueToast(queue, { id: 3, type: 'success', text: '设置已保存' });

    expect(queue.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(queue[0]).toEqual({ id: 1, type: 'error', text: '同步失败：网络超时' });

    queue = dismissActiveToast(queue, 1);
    expect(queue.map((item) => item.id)).toEqual([2, 3]);
    expect(queue[0].text).toBe('后台扫描完成');
  });

  it('展示普通通知时新来的 error/warning 立即置顶展示', () => {
    let queue: QueuedToast[] = [{ id: 1, type: 'info', text: '第一条普通提示' }];
    queue = enqueueToast(queue, { id: 2, type: 'error', text: '第二条错误通知' });
    expect(queue).toEqual([{ id: 2, type: 'error', text: '第二条错误通知' }]);
  });

  it('当前为 error 时新来的 warning 插到待播普通通知之前', () => {
    let queue: QueuedToast[] = [];
    queue = enqueueToast(queue, { id: 1, type: 'error', text: '错误 A' });
    queue = enqueueToast(queue, { id: 2, type: 'info', text: '普通 B' });
    queue = enqueueToast(queue, { id: 3, type: 'warning', text: '警告 C' });

    expect(queue.map((item) => item.id)).toEqual([1, 3, 2]);
  });

  it('队列超出上限时优先淘汰最旧的普通通知并维持有界', () => {
    let queue: QueuedToast[] = [];
    queue = enqueueToast(queue, { id: 1, type: 'error', text: '错误 1' });
    queue = enqueueToast(queue, { id: 2, type: 'info', text: '普通 2' });
    queue = enqueueToast(queue, { id: 3, type: 'info', text: '普通 3' });
    queue = enqueueToast(queue, { id: 4, type: 'warning', text: '警告 4' });
    queue = enqueueToast(queue, { id: 5, type: 'info', text: '普通 5' });
    queue = enqueueToast(queue, { id: 6, type: 'error', text: '错误 6' });

    expect(queue).toHaveLength(MAX_TOAST_QUEUE);
    expect(queue.map((item) => item.id)).toEqual([1, 4, 6, 5]);
  });

  it('进行中的提示会被随后的结果直接替换', () => {
    let queue: QueuedToast[] = [];
    queue = enqueueToast(queue, { id: 1, type: 'info', text: '正在扫描本地日志', transient: true });
    queue = enqueueToast(queue, { id: 2, type: 'success', text: '扫描完成，已发现 6 条新记录' });
    expect(queue).toEqual([{ id: 2, type: 'success', text: '扫描完成，已发现 6 条新记录' }]);
  });

  it('相同通知不重复堆积，旧 id token 不会误关新通知', () => {
    let queue: QueuedToast[] = [{ id: 1, type: 'warning', text: '配置待验证' }];
    queue = enqueueToast(queue, { id: 2, type: 'warning', text: '配置待验证' });
    expect(queue).toEqual([{ id: 2, type: 'warning', text: '配置待验证' }]);

    // 旧计时器带着 id=1 触发时不得关闭 id=2
    expect(dismissActiveToast(queue, 1)).toEqual([{ id: 2, type: 'warning', text: '配置待验证' }]);
    expect(dismissActiveToast(queue, 2)).toEqual([]);
  });
});
