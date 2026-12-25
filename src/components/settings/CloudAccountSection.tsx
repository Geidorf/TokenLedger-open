import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Cloud, Eye, EyeOff, KeyRound, LogOut, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import type { BusyState, CloudConfig, CloudStatus } from '../../types';
import { useExitTransition } from '../../hooks/useExitTransition';
import { isMacPlatform } from '../../utils/contracts/statsQuery';
import { scrollToElement } from '../../utils/scrollToElement';
import {
  SettingsActionRow,
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsSubmitNote,
} from './SettingsPrimitives';
import { t, useLang } from '../../i18n';
import { ActionLabel, IconSwap } from '../ActionLabel';
import { Disclosure, DisclosureNote } from '../Disclosure';

export interface CloudAccountSectionProps {
  cloudConfig: CloudConfig;
  cloudStatus: CloudStatus;
  authForm: { email: string; password: string };
  busy: BusyState;
  onConfigChange: (config: CloudConfig) => void;
  onAuthFormChange: (form: { email: string; password: string }) => void;
  onClearPassword: () => void;
  onSaveConfig: (event: React.FormEvent) => void;
  onSync: () => void;
  onSignIn: () => void;
  onSignUp: () => void;
  onSignOut: () => void;
  statusKnown?: boolean;
  statusChecking?: boolean;
  statusError?: string;
  /**
   * 读一次云端登录状态（要访问本机钥匙串）。`silent` 是进入分区时的自动读取：失败只在本分区
   * 原位显示，不弹全局提示；用户亲手点的检查与重试不带它。
   */
  onCheckStatus?: (options?: { silent?: boolean }) => void;
  configError: string;
  authError: string;
  setup: {
    configured: boolean;
    authenticated: boolean;
    capabilityVerified: boolean;
    firstSyncCompleted: boolean;
    validating: boolean;
    lastError: string;
  };
  onValidateCapability: () => void;
}

export function firstSyncActionHint(
  setup: Pick<CloudAccountSectionProps['setup'], 'authenticated' | 'capabilityVerified'>,
  syncBusy: boolean,
): string | null {
  if (syncBusy) return t('cloud.hint.syncing');
  if (!setup.authenticated) return t('cloud.hint.signIn');
  if (!setup.capabilityVerified) return t('cloud.hint.verify');
  return null;
}

export function firstSyncActionLabel(
  setup: Pick<CloudAccountSectionProps['setup'], 'firstSyncCompleted'>,
  syncBusy: boolean,
): string {
  if (syncBusy) return t('cloud.sync.busyShort');
  return setup.firstSyncCompleted ? t('cloud.sync.latest') : t('cloud.sync.first');
}

export function capabilityActionLabel(
  setup: Pick<CloudAccountSectionProps['setup'], 'capabilityVerified' | 'validating'>,
): string {
  if (setup.validating) return t('cloud.verify.busyShort');
  return setup.capabilityVerified ? t('cloud.verify.again') : t('cloud.verify');
}

export function secureStorageAuthorizationHint(userAgent?: string): string {
  return isMacPlatform(userAgent)
    ? t('cloud.keychain.mac')
    : t('cloud.keychain.other');
}

/** 首次同步还差哪一步。办完了就用不上它了，在原处淡掉，右边的按钮不受它牵动。 */
function FirstSyncHint({ id, children }: { id?: string; children: React.ReactNode }) {
  const hint = useRef<HTMLSpanElement>(null);
  useExitTransition(hint, true, { pinned: true });
  return <span ref={hint} className="settings-action-note" id={id}>{children}</span>;
}

type AuthAction = 'sign-in' | 'sign-up' | 'sign-out';

export function CloudAccountSection(props: CloudAccountSectionProps) {
  useLang();
  const [keyVisible, setKeyVisible] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [activeAuthAction, setActiveAuthAction] = useState<AuthAction | null>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const locked = props.cloudStatus.authenticated;
  const firstSyncHint = firstSyncActionHint(props.setup, props.busy.sync);
  const firstSyncHintId = firstSyncHint ? 'cloud-first-sync-hint' : undefined;
  const capabilityBusy = props.setup.validating;
  const capabilityButtonAriaLabel = capabilityBusy ? t('cloud.verify.busyAria') : capabilityActionLabel(props.setup);
  const statusKnown = props.statusKnown !== false;
  const statusChecking = props.statusChecking ?? false;
  const statusError = props.statusError || '';
  const statusErrorId = statusError ? 'cloud-status-gate-error' : undefined;
  const firstSyncButtonAriaLabel = props.busy.sync
    ? t('cloud.sync.busyAria')
    : props.setup.firstSyncCompleted ? t('cloud.sync.latest') : t('cloud.sync.first');
  const quickSyncButtonAriaLabel = props.busy.sync ? t('cloud.sync.busyAria') : t('cloud.sync.nowAria');
  const configButtonAriaLabel = props.busy.config ? t('cloud.config.savingAria') : t('cloud.step.config');
  const authActionBusy = (action: AuthAction) => props.busy.auth && activeAuthAction === action;
  const signInBusy = authActionBusy('sign-in');
  const signUpBusy = authActionBusy('sign-up');
  const signOutBusy = authActionBusy('sign-out');
  const runAuthAction = (action: AuthAction, callback: () => void) => {
    if (props.busy.auth || props.busy.config) return;
    setActiveAuthAction(action);
    callback();
  };
  const focusConfigField = () => {
    scrollToElement(urlInputRef.current, 'center');
    urlInputRef.current?.focus({ preventScroll: true });
  };
  const focusLoginField = () => {
    scrollToElement(emailInputRef.current, 'center');
    emailInputRef.current?.focus({ preventScroll: true });
  };
  // 解构出具体回调：规则无法把 `props.onClearPassword` 收窄成稳定引用，只会
  // 要求整个 props 进依赖数组，那会让任意一个 prop 变化都触发一次清空密码。
  const { onClearPassword, onCheckStatus } = props;
  // 已经配置过云端的人进到这一页，就是想看连接状态：自动读一次，不再要求先点「检查账户状态」（评审 I7）。
  // 读取钥匙串的时机之一（另一处是未登录时点顶栏「云端汇总」，见 App.tsx 的 switchToCloudScope）：
  // 只在这个分区里、每次进入至多一次、失败后不自己重试（留给「重试检查」）。
  // `configured` 是本机已保存的连接配置（App 按保存值算，不按输入框里的草稿），所以从空白开始填的人
  // 在保存成功之前都还算「没配置」：这里不读，保存配置的流程会自己读状态。
  const autoChecked = useRef(false);
  const configured = props.setup.configured;
  useEffect(() => {
    if (autoChecked.current) return;
    if (!configured || statusKnown || statusChecking || statusError || !onCheckStatus) return;
    autoChecked.current = true;
    onCheckStatus({ silent: true });
  }, [configured, onCheckStatus, statusChecking, statusError, statusKnown]);
  useEffect(() => () => onClearPassword(), [onClearPassword]);
  useEffect(() => {
    if (!props.busy.auth) setActiveAuthAction(null);
  }, [props.busy.auth]);
  // 引导只给还没配置、也没登录的人看，填到一半也不撤走；配置保存成功后换成连接进度。
  const showGuide = !props.setup.authenticated && !configured;
  const steps = [
    { label: t('cloud.step.config'), done: props.setup.configured, note: t('cloud.step.configNote') },
    { label: t('cloud.step.signIn'), done: props.setup.authenticated, note: t('cloud.step.signInNote') },
    { label: t('cloud.verify'), done: props.setup.capabilityVerified, note: t('cloud.step.verifyNote') },
    { label: t('cloud.step.firstSync'), done: props.setup.firstSyncCompleted, note: t('cloud.step.firstSyncNote') },
  ];

  return (
    <SettingsSection id="cloud" title={t('cloud.title')}>
      <SettingsCard title={t(showGuide ? 'cloud.guide.card' : 'cloud.progress')}>
        <Disclosure open={showGuide}>
          <SettingsGroup>
            <div className="cloud-guide">
              <p className="cloud-guide-lead">{t('cloud.guide.lead')}</p>
              <ol className="cloud-guide-steps" aria-label={t('cloud.guide.aria')}>
                <li><strong>{t('cloud.guide.step1')}</strong><span>{t('cloud.guide.step1Note')}</span></li>
                <li><strong>{t('cloud.guide.step2')}</strong><span>{t('cloud.guide.step2Note')}</span></li>
                <li><strong>{t('cloud.guide.step3')}</strong><span>{t('cloud.guide.step3Note')}</span></li>
              </ol>
            </div>
            <SettingsActionRow>
              <SettingsSubmitNote>{t('cloud.guide.alternative')}</SettingsSubmitNote>
              <button className="secondary-inline" type="button" onClick={() => { window.location.hash = 'settings-backup'; }}>
                {t('cloud.guide.openBackup')}
              </button>
              <button className="primary-inline" type="button" onClick={focusConfigField}>
                {t('cloud.guide.start')}
              </button>
            </SettingsActionRow>
          </SettingsGroup>
        </Disclosure>
        <Disclosure open={!showGuide && !statusKnown}>
          <div
            className="cloud-status-gate"
            role={statusError ? 'alert' : 'status'}
            aria-live="polite"
            aria-busy={statusChecking || undefined}
          >
            <div className="cloud-status-gate-copy">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              <div>
                <strong>{statusError ? t('cloud.status.unread') : statusChecking ? t('cloud.status.reading') : t('cloud.status.unchecked')}</strong>
                <p id={statusErrorId}>{statusError || t('cloud.status.note')}</p>
                <p className="cloud-status-gate-hint">
                  {secureStorageAuthorizationHint()}
                </p>
              </div>
            </div>
            <button
              className="primary-inline"
              type="button"
              onClick={() => props.onCheckStatus?.()}
              disabled={statusChecking}
              aria-label={statusChecking ? t('cloud.status.checkingAria') : statusError ? t('cloud.status.retryAria') : t('cloud.status.checkAria')}
              aria-describedby={statusErrorId}
              aria-busy={statusChecking || undefined}
              title={statusChecking ? t('cloud.status.readingTitle') : t('cloud.status.checkTitle')}
            >
              <ActionLabel now={statusChecking ? { text: t('cloud.status.checking') } : statusError ? { text: t('cloud.status.retry'), icon: null } : null}>{t('cloud.status.check')}</ActionLabel>
            </button>
          </div>
        </Disclosure>
        <Disclosure open={!showGuide && statusKnown} className="cloud-setup">
          <ol className="cloud-setup-steps" aria-label={t('cloud.steps.aria')}>
            {steps.map((step, index) => (
              <li className={step.done ? 'is-complete' : ''} key={step.label}>
                <IconSwap icon={Circle} to={CheckCircle2} active={step.done} className="h-5 w-5" />
                <span>
                  <strong>{index + 1}. {step.label}</strong>
                  <small>{step.note}</small>
                </span>
                <em>{step.done ? t('cloud.step.done') : t('cloud.step.todo')}</em>
              </li>
            ))}
          </ol>
          <SettingsActionRow busy={capabilityBusy || props.busy.sync}>
            {firstSyncHint && <FirstSyncHint id={firstSyncHintId}>{!props.busy.sync && <b>{t('cloud.hint.next')}</b>}{firstSyncHint}</FirstSyncHint>}
            {props.onCheckStatus && (
              <button
                key="recheck"
                className="ghost-inline"
                type="button"
                onClick={() => props.onCheckStatus?.()}
                disabled={statusChecking}
                aria-busy={statusChecking || undefined}
                title={t('cloud.status.recheckTitle')}
              >
                <ActionLabel icon={RefreshCw} now={statusChecking && { text: t('cloud.status.checking') }}>{t('cloud.status.recheck')}</ActionLabel>
              </button>
            )}
            {!props.setup.authenticated ? (
              <button className="primary-inline" type="button" onClick={focusLoginField}>
                {t('cloud.signInCloud')}
              </button>
            ) : (
              <>
                <button
                  className="secondary-inline"
                  type="button"
                  onClick={props.onValidateCapability}
                  disabled={!props.setup.authenticated || capabilityBusy || props.busy.sync}
                  aria-label={capabilityButtonAriaLabel}
                  aria-busy={capabilityBusy || undefined}
                  title={capabilityBusy ? capabilityButtonAriaLabel : t('cloud.verify.title')}
                >
                  <ActionLabel icon={ShieldCheck} now={capabilityBusy && { text: t('cloud.verify.busy') }}>
                    {capabilityActionLabel({ ...props.setup, validating: false })}
                  </ActionLabel>
                </button>
                <button
                  className="primary-inline"
                  type="button"
                  onClick={props.onSync}
                  disabled={!props.setup.authenticated || !props.setup.capabilityVerified || props.busy.sync}
                  aria-describedby={firstSyncHintId}
                  aria-label={firstSyncButtonAriaLabel}
                  aria-busy={props.busy.sync || undefined}
                  title={props.busy.sync ? firstSyncButtonAriaLabel : t('cloud.sync.title')}
                >
                  <ActionLabel icon={RefreshCw} now={props.busy.sync && { text: firstSyncActionLabel(props.setup, true) }}>{firstSyncActionLabel(props.setup, false)}</ActionLabel>
                </button>
              </>
            )}
          </SettingsActionRow>
        </Disclosure>
        <DisclosureNote className="settings-error" role="alert">{props.setup.lastError}</DisclosureNote>
      </SettingsCard>

      <SettingsCard title={t('cloud.config.card')}>
        <form onSubmit={props.onSaveConfig}>
          <SettingsGroup>
            <SettingsRow label="Supabase URL" hint={t('cloud.url.hint')} icon={Cloud}>
              <input
                ref={urlInputRef}
                className="settings-input"
                type="url"
                placeholder="https://your-project.supabase.co"
                value={props.cloudConfig.supabase_url}
                disabled={locked}
                aria-label="Supabase URL"
                aria-invalid={!!props.configError}
                aria-describedby={props.configError ? 'cloud-config-error' : undefined}
                onChange={(event) => props.onConfigChange({ ...props.cloudConfig, supabase_url: event.target.value })}
              />
            </SettingsRow>
            <SettingsRow label="Publishable Key" hint={t('cloud.key.hint')} icon={KeyRound}>
              <input
                className="settings-input"
                type={keyVisible ? 'text' : 'password'}
                value={props.cloudConfig.supabase_key}
                disabled={locked}
                autoComplete="off"
                aria-label="Publishable Key"
                aria-invalid={!!props.configError}
                aria-describedby={props.configError ? 'cloud-config-error' : undefined}
                onChange={(event) => props.onConfigChange({ ...props.cloudConfig, supabase_key: event.target.value })}
              />
              <button
                className="settings-input-affix"
                type="button"
                aria-label={keyVisible ? t('cloud.key.hide') : t('cloud.key.show')}
                aria-pressed={keyVisible}
                onClick={() => setKeyVisible((visible) => !visible)}
              >
                <IconSwap icon={Eye} to={EyeOff} active={keyVisible} />
              </button>
            </SettingsRow>
            <Disclosure open={locked} className="settings-fold">
              <SettingsRow label={t('cloud.config.edit')} hint={t('cloud.config.editHint')} icon={ShieldCheck}>
                <span className="settings-value">{t('cloud.config.locked')}</span>
              </SettingsRow>
            </Disclosure>
            <SettingsActionRow busy={props.busy.config || props.busy.sync} error={props.configError} errorId="cloud-config-error">
              {!locked && <SettingsSubmitNote>{t('cloud.config.submitNote')}</SettingsSubmitNote>}
              {!locked ? (
                <button
                  key="save"
                  className="primary-inline"
                  type="submit"
                  disabled={props.busy.config || locked}
                  aria-label={configButtonAriaLabel}
                  aria-busy={props.busy.config || undefined}
                  title={props.busy.config ? configButtonAriaLabel : t('cloud.config.title')}
                >
                  <ActionLabel now={props.busy.config && { text: t('cloud.config.saving') }}>{t('cloud.config.save')}</ActionLabel>
                </button>
              ) : (
                <button
                  className="secondary-inline"
                  type="button"
                  onClick={props.onSync}
                  disabled={props.busy.sync || !props.cloudStatus.authenticated || !props.setup.capabilityVerified}
                  aria-describedby={firstSyncHintId}
                  aria-label={quickSyncButtonAriaLabel}
                  aria-busy={props.busy.sync || undefined}
                  title={props.busy.sync ? quickSyncButtonAriaLabel : t('cloud.sync.nowTitle')}
                >
                  <ActionLabel icon={RefreshCw} now={props.busy.sync && { text: t('cloud.sync.busy') }}>{t('cloud.sync.now')}</ActionLabel>
                </button>
              )}
            </SettingsActionRow>
          </SettingsGroup>
        </form>
      </SettingsCard>

      <SettingsCard title={t('cloud.account')}>
        {/* 填完密码按回车就登录；地址格式仍由登录那一步说，不弹浏览器自己的气泡。 */}
        <form noValidate onSubmit={(event) => { event.preventDefault(); runAuthAction('sign-in', props.onSignIn); }}>
          <SettingsGroup>
            <SettingsRow label={t('cloud.configStatus')} icon={ShieldCheck}>
              <span className="settings-value">{props.setup.configured ? t('cloud.configured') : t('cloud.notConfigured')}</span>
            </SettingsRow>
            <SettingsRow label={t('cloud.signInStatus')} hint={t('cloud.signInStatusHint')} icon={Cloud}>
              <span className="settings-value">
                {props.cloudStatus.authenticated ? props.cloudStatus.email || t('cloud.signedIn') : t('cloud.signedOut')}
              </span>
            </SettingsRow>
            <SettingsRow label={t('cloud.email')} icon={Mail}>
              <input
                ref={emailInputRef}
                className="settings-input"
                type="email"
                value={props.authForm.email}
                disabled={locked}
                autoComplete="username"
                aria-label={t('cloud.email')}
                aria-invalid={!!props.authError}
                aria-describedby={props.authError ? 'cloud-auth-error' : undefined}
                onChange={(event) => props.onAuthFormChange({ ...props.authForm, email: event.target.value })}
              />
            </SettingsRow>
            <SettingsRow label={t('cloud.password')} icon={KeyRound}>
              <input
                className="settings-input"
                type={passwordVisible ? 'text' : 'password'}
                value={props.authForm.password}
                disabled={locked}
                autoComplete="current-password"
                aria-label={t('cloud.password')}
                aria-invalid={!!props.authError}
                aria-describedby={props.authError ? 'cloud-auth-error' : undefined}
                onChange={(event) => props.onAuthFormChange({ ...props.authForm, password: event.target.value })}
              />
              <button
                className="settings-input-affix"
                type="button"
                aria-label={passwordVisible ? t('cloud.password.hide') : t('cloud.password.show')}
                aria-pressed={passwordVisible}
                disabled={locked}
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                <IconSwap icon={Eye} to={EyeOff} active={passwordVisible} />
              </button>
            </SettingsRow>
            <SettingsActionRow busy={props.busy.auth} error={props.authError} errorId="cloud-auth-error">
              {!locked ? (
                <>
                  <button
                    className="primary-inline"
                    type="submit"
                    disabled={props.busy.auth || props.busy.config || locked}
                    aria-label={signInBusy ? t('cloud.signIn.busyAria') : t('cloud.signIn')}
                    aria-busy={signInBusy || undefined}
                    title={signInBusy ? t('cloud.signIn.busyAria') : t('cloud.signIn.title')}
                  >
                    <ActionLabel now={signInBusy && { text: t('cloud.signIn.busy') }}>{t('cloud.signIn')}</ActionLabel>
                  </button>
                  <button
                    className="secondary-inline"
                    type="button"
                    onClick={() => runAuthAction('sign-up', props.onSignUp)}
                    disabled={props.busy.auth || props.busy.config || locked}
                    aria-label={signUpBusy ? t('cloud.signUp.busyAria') : t('cloud.signUp')}
                    aria-busy={signUpBusy || undefined}
                    title={signUpBusy ? t('cloud.signUp.busyAria') : t('cloud.signUp.title')}
                  >
                    <ActionLabel now={signUpBusy && { text: t('cloud.signUp.busy') }}>{t('cloud.signUp')}</ActionLabel>
                  </button>
                </>
              ) : (
                <button
                  key="sign-out"
                  className="ghost-inline"
                  type="button"
                  onClick={() => runAuthAction('sign-out', props.onSignOut)}
                  disabled={props.busy.auth || props.busy.config || !props.cloudStatus.authenticated}
                  aria-label={signOutBusy ? t('cloud.signOut.busyAria') : t('cloud.signOut.aria')}
                  aria-busy={signOutBusy || undefined}
                  title={signOutBusy ? t('cloud.signOut.busyAria') : t('cloud.signOut.title')}
                >
                  <ActionLabel icon={LogOut} now={signOutBusy && { text: t('cloud.signOut.busy') }}>{t('cloud.signOut')}</ActionLabel>
                </button>
              )}
            </SettingsActionRow>
          </SettingsGroup>
        </form>
      </SettingsCard>
    </SettingsSection>
  );
}
