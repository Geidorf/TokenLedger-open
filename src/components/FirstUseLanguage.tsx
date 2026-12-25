import { Languages } from 'lucide-react';
import { setLangPreference, useLang, useT, type Lang } from '../i18n';

const OPTIONS: { lang: Lang; key: 'language.option.zh' | 'language.option.en' }[] = [
  { lang: 'zh', key: 'language.option.zh' },
  { lang: 'en', key: 'language.option.en' },
];

/**
 * 首次使用阶段（本机账本还是 0 行）的语言入口：首次启动不再弹引导对话框之后，新用户第一眼
 * 看到的就是读取面板或空状态，换语言不该先找到设置（评审 P6）。只放两枚小按钮，选了立即生效；
 * 「跟随系统」与说明仍在「设置 › 通用 › 界面语言」。账本有了数据这一行就不再出现。
 */
export function FirstUseLanguage() {
  const t = useT();
  const lang = useLang();
  return (
    <div className="first-use-language" role="group" aria-label={t('language.switch.label')}>
      <Languages className="h-3.5 w-3.5" aria-hidden="true" />
      {OPTIONS.map((option) => (
        <button
          key={option.lang}
          type="button"
          lang={option.lang === 'zh' ? 'zh-CN' : 'en'}
          aria-pressed={lang === option.lang}
          onClick={() => setLangPreference(option.lang)}
        >
          {t(option.key)}
        </button>
      ))}
    </div>
  );
}
