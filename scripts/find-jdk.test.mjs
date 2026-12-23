import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findJdkHome, javaExecutable, javaMajorVersion } from './find-jdk.mjs';

test('按顺序取第一个版本合适、真有 java 的 JDK，读不到版本的当作可用', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'find-jdk-'));
  const jdk = (name, release) => {
    const home = path.join(directory, name);
    fs.mkdirSync(path.dirname(javaExecutable(home)), { recursive: true });
    fs.writeFileSync(javaExecutable(home), '');
    if (release) fs.writeFileSync(path.join(home, 'release'), `IMPLEMENTOR="x"\nJAVA_VERSION="${release}"\n`);
    return home;
  };
  try {
    const [java8, java17, java24, unknown] = [jdk('8', '1.8.0_402'), jdk('17', '17.0.9'), jdk('24', '24'), jdk('unknown')];
    const broken = path.join(directory, 'broken');
    fs.mkdirSync(broken);
    assert.deepEqual([java8, java17, java24, unknown].map(javaMajorVersion), [8, 17, 24, undefined]);
    const homes = [undefined, broken, java8, java24, java17, unknown];
    assert.equal(findJdkHome({ homes }), java8);
    assert.equal(findJdkHome({ homes, min: 17 }), java24);
    assert.equal(findJdkHome({ homes, max: 21, min: 17 }), java17);
    assert.equal(findJdkHome({ homes: [java24, unknown], max: 21 }), unknown);
    assert.equal(findJdkHome({ homes: [broken, java24], max: 21 }), undefined);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
