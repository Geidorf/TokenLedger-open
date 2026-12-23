// 找本机 JDK 的唯一实现：Android Gradle 门禁与离线 Kotlin 编译共用，各自只给版本上下限。

import fs from 'node:fs';
import path from 'node:path';

const KNOWN_HOMES = [
  '/opt/homebrew/opt/openjdk@17',
  '/opt/homebrew/opt/openjdk',
  '/usr/local/opt/openjdk@17',
  '/usr/local/opt/openjdk',
  // Windows 上系统默认的 java 可能是 JDK 24；Android Studio 自带的 JBR 版本正好。
  'C:/Program Files/Android/Android Studio/jbr',
];

/** 读 JDK 根目录 `release` 文件里的 JAVA_VERSION 主版本号；读不到返回 undefined。 */
export function javaMajorVersion(home) {
  try {
    const match = /^JAVA_VERSION="?(?:1\.)?(\d+)/mu.exec(fs.readFileSync(path.join(home, 'release'), 'utf8'));
    return match ? Number(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

export const javaExecutable = (home) => path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');

/** JAVA_HOME 优先，其次常见安装位置；没有 java 或版本超出范围的跳过，读不到版本的当作可用。 */
export function findJdkHome({ min = 0, max = Infinity, homes = [process.env.JAVA_HOME, ...KNOWN_HOMES] } = {}) {
  return homes.filter(Boolean).find((home) => {
    if (!fs.existsSync(javaExecutable(home))) return false;
    const major = javaMajorVersion(home);
    return major === undefined || (major >= min && major <= max);
  });
}
