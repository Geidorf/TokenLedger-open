// 「跑门禁前后，受跟踪文件有没有被改动」的唯一实现。
//
// `run-checks.mjs`（开发/CI 全量门禁）与 `run-release-checks.mjs`（发布门禁）都在跑完一串
// 命令后比对前后快照，用来发现「门禁自己偷偷改了仓库」这种事。这份逻辑此前在两个脚本里
// 各写一遍，而且**指纹格式不同**：一个带 `link|file` 标记，一个不带。两个进程内各自比较
// 时结果一样，但只要将来有人只修其中一处（例如补上「删除的文件也算改动」），两条门禁对
// 同一件事就会给出不同结论——而它们守的正是「门禁可信」本身。
//
// 因此这里只保留一份：git 索引里的路径清单 + 每个路径的「模式 + 类型 + 内容摘要」指纹。

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const git = process.platform === 'win32' ? 'git.exe' : 'git';

/** 仓库里所有受跟踪文件的相对路径（含已删除但尚未提交的条目）。 */
export function trackedFiles(root) {
  return execFileSync(git, ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
}

/** 单个路径的指纹：权限模式 + 类型（符号链接/普通文件）+ 内容摘要；不存在时记 `missing`。 */
export function fingerprint(root, relativePath) {
  const absolutePath = path.join(root, relativePath);
  if (!fs.existsSync(absolutePath)) return 'missing';

  const stat = fs.lstatSync(absolutePath);
  const mode = (stat.mode & 0o777).toString(8);
  const content = stat.isSymbolicLink()
    ? Buffer.from(fs.readlinkSync(absolutePath))
    : fs.readFileSync(absolutePath);
  const digest = createHash('sha256').update(content).digest('hex');
  return `${mode}:${stat.isSymbolicLink() ? 'link' : 'file'}:${digest}`;
}

/** 整棵工作区的快照。 */
export function snapshot(root) {
  return new Map(trackedFiles(root).map((file) => [file, fingerprint(root, file)]));
}

/** 两份快照之间新增、删除或内容/模式变化的路径，按字典序返回。 */
export function changedTrackedFiles(before, after) {
  const files = new Set([...before.keys(), ...after.keys()]);
  return [...files].filter((file) => before.get(file) !== after.get(file)).sort();
}
