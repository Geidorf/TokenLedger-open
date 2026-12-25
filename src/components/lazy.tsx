import { lazy as suspendingLazy, useEffect, useState, type ComponentProps, type ComponentType } from 'react';

/** 取了这么久还没到才画占位。比它快的加载，占位闪一下比空着更显眼。 */
const PLACEHOLDER_AFTER = 120;

/**
 * 与 React 的 `lazy` 同一种用法，差别只在占位什么时候出现。
 *
 * React 一挂起就画占位，而且画出来以后至少留 300ms：一二十毫秒就能取到的本机分包也会先闪一屏骨架，
 * 弹窗则是按下去 0.3 秒没有反应。这里先空着等一小会儿，取到了直接显示；取得久了才挂起，交给外面的
 * `Suspense` 画占位。取不到也走这条路，错误照旧抛给上层。
 */
export function lazy<T extends ComponentType<any>>(load: () => Promise<{ default: T }>): ComponentType<ComponentProps<T>> {
  let request: ReturnType<typeof load> | undefined;
  let ready: ComponentType<ComponentProps<T>> | undefined;
  const fetch = () => (request ??= load().then((module) => {
    ready = module.default;
    return module;
  }));
  const Suspending = suspendingLazy(fetch);

  return function Lazy(props: ComponentProps<T>) {
    const [late, setLate] = useState(false);
    const [, setArrived] = useState(false);

    useEffect(() => {
      let current = true;
      const timer = window.setTimeout(() => setLate(true), PLACEHOLDER_AFTER);
      const settle = (arrived: boolean) => {
        window.clearTimeout(timer);
        if (!current) return;
        if (arrived) setArrived(true);
        else setLate(true);
      };
      fetch().then(() => settle(true), () => settle(false));
      return () => {
        current = false;
        window.clearTimeout(timer);
      };
    }, []);

    const Page = ready;
    // 占位已经画出来的这一次，由同一个组件画到底，不中途换掉重来。
    if (late) return <Suspending {...props} />;
    return Page ? <Page {...props} /> : null;
  };
}
