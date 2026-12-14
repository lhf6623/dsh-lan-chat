import { h, Fragment } from './lib/react'
import { interpolate } from './lib/util'
import { formatTime } from './format'
import type { RemotePasswordForm, RemoteState, ServiceStatus, Translator } from './types'

interface RemoteControlCardProps {
  t: Translator
  active: string
  idBase: string
  remote: RemoteState
  status: ServiceStatus
  pendingAction: string
  error: string
  password: RemotePasswordForm
  onToggle: () => void
  onStop: () => void
}

export function RemoteControlCard({
  t,
  active,
  idBase,
  remote,
  status,
  pendingAction,
  error,
  password,
  onToggle,
  onStop,
}: RemoteControlCardProps) {
  const rawPlatform = typeof remote.platform === 'string' ? remote.platform.trim() : ''
  const platformKey = rawPlatform.toLowerCase()
  const isMac = !rawPlatform || platformKey === 'macos' || platformKey === 'darwin'
  const platformLabel = isMac
    ? 'macOS'
    : platformKey === 'windows' || platformKey === 'win32'
      ? 'Windows'
      : platformKey === 'linux'
        ? 'Linux'
        : rawPlatform
  const titleText = isMac ? t('remoteTitle') : interpolate(t('remoteTitlePlatform'), '{platform}', platformLabel)
  const anyBusy = !!pendingAction
  const remoteButton = (pendingKey: string, labelKey: string, busyKey: string, className: string, onClick: () => void) => (
    <button
      type="button"
      className={'dlan-btn ' + (className || '')}
      disabled={anyBusy}
      aria-busy={pendingAction === pendingKey ? 'true' : 'false'}
      onClick={onClick}
    >
      {pendingAction === pendingKey ? t(busyKey) : t(labelKey)}
    </button>
  )
  const permissionRow = (labelKey: string, value: unknown) => {
    const state = value === true ? 'granted' : value === false ? 'denied' : 'unchecked'
    return (
      <div className="dlan-remote-perm" data-state={state}>
        <div className="dlan-remote-perm-main">
          <span className="dlan-remote-perm-label">{t(labelKey)}</span>
          {value === false ? <div className="dlan-note dlan-warn">{t('remotePermGrantHint')}</div> : null}
        </div>
        <span className="dlan-pill">
          {value === true ? t('remotePermGranted') : value === false ? t('remotePermDenied') : t('remotePermUnchecked')}
        </span>
      </div>
    )
  }
  const titleId = idBase + '-remote-title'
  const switchLabelId = idBase + '-remote-switch-label'
  const switchHintId = idBase + '-remote-switch-hint'
  const remoteSessionsList = Array.isArray(remote.sessions) ? remote.sessions : []
  const remotePermissions = remote.permissions && typeof remote.permissions === 'object'
    ? remote.permissions
    : { screen: null, accessibility: null }
  const remoteHasActiveSession = remote.active === true || remoteSessionsList.length > 0
  return (
    <section className={'dlan-card dlan-remote' + (remoteHasActiveSession ? ' dlan-remote-has-session' : '')} aria-labelledby={titleId}>
      <div className="dlan-card-head">
        <span id={titleId}>{titleText}</span>
        <span className="dlan-pill">{remote.enabled ? t('remoteOn') : t('remoteOff')}</span>
      </div>
      {error ? <div className="dlan-err" role="alert">{error}</div> : null}
      {remote.error ? <div className="dlan-err" role="status">{t('remoteErrorLabel') + ': ' + remote.error}</div> : null}
      <div className="dlan-switch-row">
        <div className="dlan-switch-copy">
          <strong id={switchLabelId}>{t('remoteAllowSwitch')}</strong>
          <div id={switchHintId} className="dlan-hint">{t('remoteIntro')}</div>
        </div>
        <button
          id={idBase + '-remote-switch'}
          type="button"
          className="dlan-switch"
          role="switch"
          aria-checked={remote.enabled ? 'true' : 'false'}
          aria-labelledby={switchLabelId}
          aria-describedby={switchHintId}
          aria-busy={pendingAction === 'toggle' ? 'true' : 'false'}
          disabled={anyBusy}
          onClick={onToggle}
        >
          <span className="dlan-switch-knob" aria-hidden="true" />
        </button>
      </div>
      {pendingAction === 'toggle' ? <div className="dlan-note" role="status">{t('remoteWorking')}</div> : null}
      <div className="dlan-remote-group dlan-remote-password">
        <div className="dlan-card-head">
          <span>{t('remotePasswordTitle')}</span>
          <span className="dlan-pill">{remote.passwordSet ? t('remotePasswordSet') : t('remotePasswordNotSet')}</span>
        </div>
        <form className="dlan-remote-password-form" onSubmit={(event) => { event.preventDefault(); password.save() }}>
          <div className="dlan-field">
            <label htmlFor={idBase + '-remote-password'}>{t('remotePasswordLabel')}</label>
            <div className="dlan-remote-password-row">
              <input
                id={idBase + '-remote-password'}
                className="dlan-input"
                type="password"
                name="remote-password"
                autoComplete="new-password"
                maxLength={128}
                value={password.value}
                placeholder={remote.passwordSet ? t('remotePasswordPlaceholderSet') : t('remotePasswordPlaceholderEmpty')}
                onChange={(event) => password.setValue(event.target.value)}
                aria-describedby={idBase + '-remote-password-hint'}
              />
              <button type="submit" className="dlan-btn dlan-btn-primary" disabled={password.busy}>
                {password.busy ? t('remotePasswordSaving') : t('remotePasswordSave')}
              </button>
            </div>
            <div id={idBase + '-remote-password-hint'} className="dlan-hint">{t('remotePasswordHint')}</div>
          </div>
          {password.error ? <div className="dlan-save-error" role="alert">{password.error}</div> : null}
          {password.note ? <div className="dlan-save-note" role="status">{password.note}</div> : null}
        </form>
      </div>
      {!remote.enabled ? (
        <div className="dlan-note">{t('remoteOffHint')}</div>
      ) : (
        <>
          {status !== 'running' && status !== 'starting'
            ? <div className="dlan-note dlan-warn">{t('remoteServiceStoppedHint')}</div>
            : null}
          {remote.supported === false && status === 'running'
            ? <div className="dlan-note dlan-warn">{t('remoteUnsupported')}</div>
            : null}
          <div className="dlan-remote-group">
            <div className="dlan-card-head"><span>{t('remotePermissions')}</span></div>
            <div className="dlan-perm-grid">
              {permissionRow('remotePermScreen', remotePermissions.screen)}
              {permissionRow('remotePermAccessibility', remotePermissions.accessibility)}
            </div>
          </div>
          <div className="dlan-remote-group">
            <div className="dlan-card-head">
              <span>{t('remoteSessions')}</span>
              {remoteSessionsList.length > 0 ? <span className="dlan-pill">{String(remoteSessionsList.length)}</span> : null}
            </div>
            {remoteHasActiveSession ? (
              <>
                <div className="dlan-remote-alert" role="alert">
                  <strong>{t('remoteActiveTitle')}</strong>
                  <span>{t('remoteActiveWarning')}</span>
                </div>
                {remoteSessionsList.length > 0 ? (
                  <ul className="dlan-remote-list">
                    {remoteSessionsList.map((session, index) => {
                      const startedText = session.startedAt != null ? formatTime(session.startedAt, active) : ''
                      return (
                        <li key={session.id + '-' + index} className="dlan-remote-session">
                          <span className="dlan-pill dlan-remote-mode" data-mode={session.control ? 'control' : 'view'}>
                            {session.control ? t('remoteControlling') : t('remoteViewing')}
                          </span>
                          <span className="dlan-remote-session-name">{session.clientName || t('unnamed')}</span>
                          <span className="dlan-remote-session-time">
                            {(session.displayLabel ? interpolate(t('remoteScreen'), '{name}', session.displayLabel) + ' · ' : '') + interpolate(t('remoteStartedAt'), '{time}', startedText || '—')}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                ) : null}
                <div className="dlan-actions">
                  {remoteButton('stop', 'remoteStop', 'remoteStopping', 'dlan-btn-danger', onStop)}
                </div>
              </>
            ) : (
              <div className="dlan-empty">{t('remoteNoSessions')}</div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
