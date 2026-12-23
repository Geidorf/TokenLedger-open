// `--flag value` 形式的命令行参数解析。
//
// 发布流水线的脚本都用这一份：各写各的会漂开，而且只会在某次发版时参数被静默读错。

/**
 * 把 `['--a', '1', '--b', '2']` 解析成 `Map { a → '1', b → '2' }`。
 *
 * 严格成对：flag 必须以 `--` 开头、后面必须跟一个值、同名只能给一次，否则抛错——
 * 宁可拒绝也不猜（发版参数猜错比失败更糟）。
 *
 * @param {string[]} args
 * @returns {Map<string, string>}
 */
export function parseFlagPairs(args) {
  const options = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag?.startsWith('--') || value === undefined || options.has(flag.slice(2))) {
      throw new Error(`invalid argument ${flag ?? '<missing>'}`);
    }
    options.set(flag.slice(2), value);
  }
  return options;
}
