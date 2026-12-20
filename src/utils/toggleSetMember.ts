/**
 * 在不可变前提下切换集合里的一个成员：已在集合里就移除，不在就加入。
 *
 * `PeerSyncCard` 与 `PeerSharedUsageCard` 的勾选框此前各写一份逐字相同的八行。
 * 这段容易写错的地方是**忘了复制**——直接 `current.add(id)` / `current.delete(id)` 会改到
 * React 持有的那一份，界面不刷新（React 靠引用变化判断重渲染），而这种 bug 只在
 * 「点了没反应」时才被发现，没有任何测试会红。
 */
export function toggleSetMember<T>(current: ReadonlySet<T>, member: T): Set<T> {
  const next = new Set(current);
  if (next.has(member)) next.delete(member);
  else next.add(member);
  return next;
}
