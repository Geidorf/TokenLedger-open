import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { reportError } from '../utils/reportError';

/** 本机安装的应用版本；没读到时为空串，界面据此不显示版本号。 */
export function useAppVersion(): string {
  const [appVersion, setAppVersion] = useState('');
  useEffect(() => {
    invoke<string>('get_app_version')
      .then(setAppVersion)
      .catch((err) => { reportError(err, 'app-version'); });
  }, []);
  return appVersion;
}
