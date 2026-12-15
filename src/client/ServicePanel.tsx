import { useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { h, Fragment } from './lib/react'
import { SHOWN_LOGS } from './model'
import { formatTime } from './format'
import { interpolate } from './lib/util'
import { QrCode } from './QrCode'
import { RemoteControlCard } from './RemoteControlCard'
import { BrandMark } from './BrandMark'
import { ArrowUpRightIcon, CheckIcon, CopyIcon } from './LanIcons'
import type { LogEntry, RemotePasswordForm, RemoteState, ServiceClient, ServiceState, ServiceStatus, ServiceUrl, Translator } from './types'

type ActivityTab = 'clients' | 'logs'

interface ServicePanelProps {
  t: Translator
  active: string
  idBase: string
  service: ServiceState | null
  status: ServiceStatus
  statusLabel: string
  sseState: string
  loadError: string
  actionPending: string | null
  runAction: (action: string) => void
  remote: RemoteState
  remoteError: string
  remotePassword: RemotePasswordForm
  remotePendingAction: string
  toggleRemote: () => void
  stopRemote: () => void
  urls: ServiceUrl[]
  clients: ServiceClient[]
  logs: LogEntry[]
  copiedUrl: string
  copyAddress: (url: string) => void
  children?: ReactNode
}

function initialOf(value: string): string {
  return Array.from(value.trim())[0] || '?'
}

function hostOf(url: string): string {
  if (!url) return ''
  try { return new URL(url).host } catch { return url.replace(/^https?:\/\//, '') }
}

export function ServicePanel({
  t,
  active,
  idBase,
  service,
  status,
  statusLabel,
  sseState,
  loadError,
  actionPending,
  runAction,
  remote,
  remoteError,
  remotePassword,
  remotePendingAction,
  toggleRemote,
  stopRemote,
  urls,
  clients,
  logs,
  copiedUrl,
  copyAddress,
  children,
}: ServicePanelProps) {
  const [activityTab, setActivityTab] = useState<ActivityTab>('clients')
  if (!service) {
    return (
      <div className="dlan-service">
        <div className="dlan-loading" role="status">
          <span className="dlan-loading-mark" aria-hidden="true"><BrandMark size={22} /></span>
          <span>{loadError ? t('loadFailed') : t('loading')}</span>
        </div>
        {children}
      </div>
    )
  }
  const shownLogs = logs.slice(-SHOWN_LOGS)
  const feedLabel = sseState === 'live' ? t('liveStatus') : sseState === 'down' ? t('offlineStatus') : t('connectingStatus')
  const feedTitle = sseState === 'live' ? t('sseLive') : sseState === 'down' ? t('sseDown') : t('sseConnecting')
  const activityLabel = t('clients') + ' / ' + t('logs')
  const onActivityKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    let next: ActivityTab | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = activityTab === 'clients' ? 'logs' : 'clients'
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = activityTab === 'logs' ? 'clients' : 'logs'
    else if (event.key === 'Home') next = 'clients'
    else if (event.key === 'End') next = 'logs'
    if (!next) return
    event.preventDefault()
    setActivityTab(next)
    const nextButton = event.currentTarget.parentElement
      ? event.currentTarget.parentElement.querySelector<HTMLButtonElement>('[data-activity-tab="' + next + '"]')
      : null
    if (nextButton) nextButton.focus()
  }
  let primaryAction: 'start' | 'restart' | null = null
  if (status === 'running') primaryAction = 'restart'
  else if (status === 'stopped' || status === 'error' || status === 'unknown') primaryAction = 'start'
  const primaryLabel = actionPending
    ? t(actionPending === 'start' ? 'starting' : actionPending === 'stop' ? 'stopping' : 'restarting')
    : primaryAction === 'start' ? t('start')
      : primaryAction === 'restart' ? t('restart')
        : status === 'starting' ? t('starting')
          : status === 'stopping' ? t('stopping')
            : t('restart')
  const primaryDisabled = !primaryAction || !!actionPending
  return (
    <div className="dlan-service">
      <section className="dlan-status-strip" data-status={status} aria-label={t('title')}>
        <span className="dlan-sr-only" role="status" aria-live="polite">{statusLabel}</span>
        <span className="dlan-status-sense" aria-hidden="true">
          <span className="dlan-status-cap" />
          <span className="dlan-status-line"><span className="dlan-status-sweep" /></span>
          <span className="dlan-status-cap" />
        </span>
        {status !== 'running' && status !== 'starting' && status !== 'stopping' ? <span className="dlan-status-note">{statusLabel}</span> : null}
        <button
          type="button"
          className={'dlan-btn dlan-btn-status' + (primaryAction === 'start' ? ' dlan-btn-primary' : '')}
          disabled={primaryDisabled}
          aria-busy={actionPending ? 'true' : 'false'}
          onClick={() => { if (primaryAction) runAction(primaryAction) }}
        >
          {primaryLabel}
        </button>
      </section>
      {service.error ? <div className="dlan-alert" role="alert">{t('serviceError') + ': ' + service.error}</div> : null}
      <div className="dlan-dash-grid">
        <section className="dlan-card dlan-address-card" aria-labelledby={idBase + '-addresses-title'}>
          <div className="dlan-card-head">
            <h3 id={idBase + '-addresses-title'} className="dlan-card-title">{t('addresses')}</h3>
            <span className="dlan-count">{urls.length}</span>
          </div>
          {urls.length === 0 ? (
            <div className="dlan-empty">{t('noAddresses')}</div>
          ) : (
            <ul className="dlan-addr-list">
              {urls.map((entry, index) => (
                <li key={entry.url} className="dlan-addr">
                  <div className="dlan-qr-wrap">
                    <QrCode url={entry.url} label={t('scanQr') + ' ' + entry.url} />
                    <span className="dlan-qr-caption">{t('scanQr')}</span>
                  </div>
                  <div className="dlan-addr-main">
                    <span className="dlan-addr-url dlan-mono" title={entry.url}>{entry.url}</span>
                    <div className="dlan-addr-actions">
                      <button
                        type="button"
                        className="dlan-btn dlan-btn-small"
                        onClick={() => { copyAddress(entry.url) }}
                        aria-label={t('copy') + ' ' + entry.url}
                      >
                        {copiedUrl === entry.url ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                        {copiedUrl === entry.url ? t('copied') : t('copy')}
                      </button>
                      <a
                        className={'dlan-btn dlan-btn-small' + (index === 0 ? ' dlan-btn-primary' : '')}
                        href={entry.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t('openPage') + ' ' + entry.url}
                      >
                        {t('openPage')}
                        <ArrowUpRightIcon size={14} />
                      </a>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <RemoteControlCard
          t={t}
          active={active}
          idBase={idBase}
          remote={remote}
          status={status}
          pendingAction={remotePendingAction}
          error={remoteError}
          password={remotePassword}
          onToggle={toggleRemote}
          onStop={stopRemote}
        />
      </div>

      {children}

      <section className="dlan-card dlan-activity-card" aria-label={activityLabel}>
          <div className="dlan-activity-head">
            <div className="dlan-tabs" role="tablist" aria-label={activityLabel}>
              <button
                id={idBase + '-activity-tab-clients'}
                type="button"
                role="tab"
                data-activity-tab="clients"
                className="dlan-tab"
                data-active={activityTab === 'clients' ? 'true' : 'false'}
                aria-selected={activityTab === 'clients' ? 'true' : 'false'}
                aria-controls={idBase + '-activity-panel'}
                tabIndex={activityTab === 'clients' ? 0 : -1}
                onClick={() => setActivityTab('clients')}
                onKeyDown={onActivityKeyDown}
              >
                {t('clients')}
                <span className="dlan-tab-count">{clients.length}</span>
              </button>
              <button
                id={idBase + '-activity-tab-logs'}
                type="button"
                role="tab"
                data-activity-tab="logs"
                className="dlan-tab"
                data-active={activityTab === 'logs' ? 'true' : 'false'}
                aria-selected={activityTab === 'logs' ? 'true' : 'false'}
                aria-controls={idBase + '-activity-panel'}
                tabIndex={activityTab === 'logs' ? 0 : -1}
                onClick={() => setActivityTab('logs')}
                onKeyDown={onActivityKeyDown}
              >
                {t('logs')}
              </button>
            </div>
            {activityTab === 'clients'
              ? (service.maxClients != null
                  ? <span className="dlan-activity-meta">{interpolate(t('capacityHint'), '{count}', String(service.maxClients))}</span>
                  : null)
              : (
                <span className="dlan-live" title={feedTitle}>
                  <span className="dlan-dot dlan-dot-small" data-status={sseState === 'live' ? 'running' : sseState === 'down' ? 'error' : 'starting'} aria-hidden="true" />
                  {feedLabel}
                </span>
              )}
          </div>
          <div id={idBase + '-activity-panel'} role="tabpanel" aria-labelledby={idBase + '-activity-tab-' + activityTab}>
            {activityTab === 'clients' ? (
              clients.length === 0 ? (
                <div className="dlan-empty-state">
                  <span className="dlan-empty-mark" aria-hidden="true"><BrandMark size={22} /></span>
                  <p>{t('noClients')}</p>
                </div>
              ) : (
                <ul className="dlan-client-list">
                  {clients.map((client, index) => (
                    <li key={client.id + '-' + index} className="dlan-client">
                      <span className="dlan-avatar dlan-avatar-lg" data-tone={index % 4} aria-hidden="true">
                        {initialOf(client.name || t('unnamed'))}
                      </span>
                      <div className="dlan-client-main">
                        <span className="dlan-client-name" title={client.name || t('unnamed')}>{client.name || t('unnamed')}</span>
                        <span className="dlan-client-ip dlan-mono">{client.ip || '—'}</span>
                      </div>
                      <span
                        className="dlan-client-time"
                        title={t('joined') + ': ' + (client.joinedAt != null ? formatTime(client.joinedAt, active) : '—')}
                      >
                        {client.joinedAt != null ? formatTime(client.joinedAt, active) || '—' : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              )
            ) : shownLogs.length === 0 ? (
              <div className="dlan-empty">{t('noLogs')}</div>
            ) : (
              <div className="dlan-logs" role="log" aria-live="polite">
                {shownLogs.map((entry, index) => (
                  <div key={entry.id + '-' + index} className="dlan-log-row" data-level={entry.level}>
                    {entry.at != null && formatTime(entry.at, active)
                      ? <span className="dlan-log-time dlan-mono">{formatTime(entry.at, active)}</span>
                      : null}
                    <span className="dlan-log-level" aria-hidden="true" />
                    <span className="dlan-log-msg">{entry.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

    </div>
  )
}
