import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLangPreference } from '../i18n';
import { useBackendLanguage } from './useBackendLanguage';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

beforeEach(() => { invokeMock.mockReset().mockResolvedValue(undefined); });
afterEach(() => act(() => setLangPreference('zh')));

describe('useBackendLanguage', () => {
  it('启动时与切换语言时告诉后端，语言没变不重复发', () => {
    renderHook(() => useBackendLanguage());
    expect(invokeMock.mock.calls).toEqual([['set_ui_language', { language: 'zh' }]]);
    act(() => setLangPreference('en'));
    act(() => setLangPreference('en'));
    expect(invokeMock.mock.calls.slice(1)).toEqual([['set_ui_language', { language: 'en' }]]);
  });

  it('后端不认这个命令时不抛错', async () => {
    invokeMock.mockRejectedValue('unknown command');
    renderHook(() => useBackendLanguage());
    await act(async () => {});
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });
});
