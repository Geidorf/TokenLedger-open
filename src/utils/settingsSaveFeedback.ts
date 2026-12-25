/**
 * 设置行与 `useSettings` 之间的一句话约定：这次保存在设置的名字后面有「已保存 / 没有保存」的原位回应，
 * 成功时不必再弹全局提示（评审 I11：同一件事只回应一次）。
 *
 * 为什么不是 `onSettingChange` 的第三个参数：那个签名被十几处调用与测试断言逐字核对，
 * 而这里要传的只是「谁来回应」。没有登记的调用方（例如模型接入页的一键开启）照旧弹提示。
 *
 * 登记有时效：开关行不知道自己的保存走不走 `useSettings`（预算、Webhook 各有入口），
 * 那种登记没人来取，不能让它在很久以后吞掉别处的一次提示。
 */
const EXPECTATION_TTL_MS = 10_000;
let expectedAt: number | null = null;

/** 设置行在发起保存前调用。 */
export function expectInlineSaveFeedback(now: number = Date.now()): void {
  expectedAt = now;
}

/** `useSettings` 在一次保存成功后调用：有还没过期的登记就返回 true，并清掉它。 */
export function takeInlineSaveFeedback(now: number = Date.now()): boolean {
  const expected = expectedAt !== null && now - expectedAt <= EXPECTATION_TTL_MS;
  expectedAt = null;
  return expected;
}
