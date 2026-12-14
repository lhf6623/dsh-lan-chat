import { h, Fragment } from './lib/react'
import { SHOWN_LOGS } from './model'
import { formatTime } from './format'
import { QrCode } from './QrCode'
import { RemoteControlCard } from './RemoteControlCard'
import type { LogEntry, RemoteState, ServiceClient, ServiceState, ServiceStatus, ServiceUrl, Translator } from './types'

interface ServicePanelProps {
  t: Translator
  active: string
  idBase: string
  service: ServiceState | null
  status: ServiceStatus
  statusLabel: string
  uptimeText: string
  sseState: string
  loadError: string
  actionPending: string | null
  runAction: (action: string) => void
  remote: RemoteState
  remoteError: string
  remotePendingAction: string
  toggleRemote: () => void
  respondRemoteRequest: (requestId: string, control: boolean) => void
  denyRemoteRequest: (requestId: string) => void
  stopRemote: () => void
  urls: ServiceUrl[]
  clients: ServiceClient[]
  logs: LogEntry[]
  copiedUrl: string
  copyAddress: (url: string) => void
}

export function ServicePanel({
  t,
  active,
  idBase,
  service,
  status,
  statusLabel,
  uptimeText,
  sseState,
  loadError,
  actionPending,
  runAction,
  remote,
  remoteError,
  remotePendingAction,
  toggleRemote,
  respondRemoteRequest,
  denyRemoteRequest,
  stopRemote,
  urls,
  clients,
  logs,
  copiedUrl,
  copyAddress,
}: ServicePanelProps) {
  if (!service) {
    return <div className="dlan-empty dlan-empty-center">{loadError ? t('loadFailed') : t('loading')}</div>
  }
  const actionButton = (action: string, labelKey: string, busyKey: string, className: string, disabled: boolean) => (
    <button
      type="button"
      className={'dlan-btn ' + (className || '')}
      disabled={!!actionPending || !!disabled}
      aria-busy={actionPending === action ? 'true' : 'false'}
      onClick={() => { runAction(action) }}
    >
      {actionPending === action ? t(busyKey) : t(labelKey)}
    </button>
  )
  const shownLogs = logs.slice(-SHOWN_LOGS)
  return (
    <>
      <section className="dlan-card dlan-card-status">
        <div className="dlan-status">
          <span className="dlan-dot" data-status={status} aria-hidden="true" />
          <div className="dlan-status-text">
            <div className="dlan-status-name">{statusLabel}</div>
            <div className="dlan-sub">
              {[service.roomName || null, service.port != null ? ':' + service.port : t('portUnknown')].filter(Boolean).join(' · ')}
            </div>
          </div>
          {uptimeText ? <span className="dlan-pill" title={t('uptime')}>{uptimeText}</span> : null}
        </div>
        {service.error ? <div className="dlan-err">{t('serviceError') + ': ' + service.error}</div> : null}
        {status === 'stopped' ? <div className="dlan-note">{t('serviceStoppedHint')}</div> : null}
        {status === 'starting' ? <div className="dlan-note">{t('serviceStartingHint')}</div> : null}
        <div className="dlan-actions">
          {actionButton('start', 'start', 'starting', 'dlan-btn-primary', status === 'running' || status === 'starting' || status === 'stopping')}
          {actionButton('stop', 'stop', 'stopping', 'dlan-btn-danger', status !== 'running' && status !== 'starting')}
          {actionButton('restart', 'restart', 'restarting', '', status === 'stopped' || status === 'unknown' || status === 'starting' || status === 'stopping')}
        </div>
      </section>
      {sseState === 'down'
        ? <div className="dlan-note dlan-warn" role="status">{t('sseDown')}</div>
        : sseState === 'connecting'
          ? <div className="dlan-note" role="status">{t('sseConnecting')}</div>
          : null}
      <RemoteControlCard
        t={t}
        active={active}
        idBase={idBase}
        remote={remote}
        status={status}
        pendingAction={remotePendingAction}
        error={remoteError}
        onToggle={toggleRemote}
        onRespond={respondRemoteRequest}
        onDeny={denyRemoteRequest}
        onStop={stopRemote}
      />
      <div className="dlan-columns">
      <section className="dlan-card dlan-card-address">
        <div className="dlan-card-head"><span>{t('addresses')}</span></div>
        {urls.length === 0 ? (
          <div className="dlan-empty">{t('noAddresses')}</div>
        ) : (
          <ul className="dlan-addr-list">
            {urls.map((entry) => (
              <li key={entry.url} className="dlan-addr-row">
                <QrCode url={entry.url} label={t('scanQr') + ' ' + entry.url} />
                <div className="dlan-addr-main">
                  <span className="dlan-addr-text" title={entry.url}>{entry.url}</span>
                  <div className="dlan-addr-actions">
                    <button
                      type="button"
                      className="dlan-btn dlan-btn-small"
                      onClick={() => { copyAddress(entry.url) }}
                      aria-label={t('copy') + ' ' + entry.url}
                    >
                      {copiedUrl === entry.url ? t('copied') : t('copy')}
                    </button>
                    <a
                      className="dlan-btn dlan-btn-small dlan-link-btn"
                      href={entry.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t('openPage') + ' ' + entry.url}
                    >
                      {t('openPage')}
                    </a>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="dlan-card dlan-card-clients">
        <div className="dlan-card-head">
          <span>{t('clients')}</span>
          <span className="dlan-pill">{String(clients.length)}</span>
        </div>
        {clients.length === 0 ? (
          <div className="dlan-empty">{t('noClients')}</div>
        ) : (
          <ul className="dlan-client-list">
            {clients.map((client, index) => (
              <li key={client.id + '-' + index} className="dlan-client">
                <span className="dlan-client-avatar" aria-hidden="true">
                  {Array.from(client.name || t('unnamed'))[0] || '?'}
                </span>
                <div className="dlan-client-main">
                  <span className="dlan-client-name" title={client.name || t('unnamed')}>{client.name || t('unnamed')}</span>
                  <span className="dlan-client-ip">{client.ip || '—'}</span>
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
        )}
      </section>
      </div>
      <section className="dlan-card dlan-card-logs">
        <div className="dlan-card-head">
          <span>{t('logs')}</span>
          <span
            className="dlan-live"
            title={sseState === 'live' ? t('sseLive') : sseState === 'down' ? t('sseDown') : t('sseConnecting')}
          >
            <span
              className="dlan-dot dlan-dot-small"
              data-status={sseState === 'live' ? 'running' : sseState === 'down' ? 'error' : 'starting'}
              aria-hidden="true"
            />
            {sseState === 'live' ? t('liveStatus') : sseState === 'down' ? t('offlineStatus') : t('connectingStatus')}
          </span>
        </div>
        {shownLogs.length === 0 ? (
          <div className="dlan-empty">{t('noLogs')}</div>
        ) : (
          <div className="dlan-logs" role="log" aria-live="polite">
            {shownLogs.map((entry, index) => (
              <div key={entry.id + '-' + index} className="dlan-log-row" data-level={entry.level}>
                {entry.at != null && formatTime(entry.at, active)
                  ? <span className="dlan-log-time">{formatTime(entry.at, active)}</span>
                  : null}
                <span className="dlan-log-msg">{entry.message}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}
