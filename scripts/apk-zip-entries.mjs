// APK（zip）中央目录的只读遍历。
//
// `extract-apk-dex.mjs` 与 `list-apk-entries.mjs` 此前各自实现一遍 EOCD 定位与中央目录遍历
// （10 行逐字相同）。这是**二进制格式解析**：两份漂开时不会报错，只会静默读错条目——
// 而这两个脚本的用途正是「核对编译进包的实际配置」与「核对产物完整性」，读错等于核对失效。

import fs from 'node:fs';
import zlib from 'node:zlib';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

/**
 * 读出 APK 的中央目录条目。
 *
 * @param {string} file APK 路径
 * @returns {Array<{name: string, method: number, compSize: number, localOff: number, data: Buffer}>}
 */
export function readApkEntries(file) {
  const buf = fs.readFileSync(file);

  // 从尾部向前找 End of Central Directory（注释最长 65535 字节，所以回溯 66000 足够）。
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip/APK');

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];

  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(off) !== CENTRAL_SIGNATURE) break;
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);

    // 本地文件头的文件名/扩展字段长度可能与中央目录不同，必须按本地头再读一次。
    const localNameLen = buf.readUInt16LE(localOff + 26);
    const localExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + localNameLen + localExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);

    entries.push({
      name,
      method,
      compSize,
      localOff,
      // 存（method 0）原样取，压缩（deflate）要 inflateRaw。
      data: method === 0 ? raw : zlib.inflateRawSync(raw),
    });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
