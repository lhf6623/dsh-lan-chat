import { h, Fragment } from './lib/react'
import { useLanController } from './useLanController'
import { ServicePanel } from './ServicePanel'
import { SettingsPanel } from './SettingsPanel'
import { BrandMark } from './BrandMark'

interface LanAppProps { ctx: any; embedded?: boolean }

export function LanApp(props: LanAppProps) {
  const { ctx } = props
  const isEmbedded = !!props.embedded
  const {
    idBase,
    active,
    t,
    open,
    setOpen,
    toggle,
    tab,
    setTab,
    onTabKeyDown,
    service,
    form,
    loadError,
    settingsError,
    actionPending,
    sseState,
    saving,
    saveNote,
    saveError,
    copiedUrl,
    remotePendingAction,
    remoteError,
    bodyRef,
    status,
    statusLabel,
    onlineCount,
    urls,
    clients,
    logs,
    bannerText,
    remote,
    uptimeText,
    canOpenChat,
    openChatHint,
    updateForm,
    retryAll,
    runAction,
    toggleRemote,
    respondRemoteRequest,
    denyRemoteRequest,
    stopRemote,
    copyAddress,
    openChat,
    saveSettings,
  } = useLanController(ctx, isEmbedded)
  const panelBodyId = idBase
  const tabServiceId = idBase + '-tab-service'
  const tabSettingsId = idBase + '-tab-settings'
  const launcherTitle = t('launcher') + ' · ' + statusLabel + ' · ' + onlineCount + ' ' + t('online')
  const launcher = isEmbedded ? null : (
    <button
      className="dlan-launcher"
      type="button"
      title={launcherTitle}
      aria-label={launcherTitle}
      aria-haspopup="dialog"
      aria-expanded={open ? 'true' : 'false'}
      onClick={toggle}
    >
      <span className="dlan-dot" data-status={status} aria-hidden="true" />
      <span className="dlan-launcher-label">{t('launcher')}</span>
      <span className="dlan-badge" aria-hidden="true">{String(onlineCount)}</span>
    </button>
  )
  const panel = open || isEmbedded ? (
    <section
      className={'dlan-panel' + (isEmbedded ? ' dlan-panel-embedded' : '')}
      role={isEmbedded ? 'region' : 'dialog'}
      aria-label={t('title')}
    >
      <div className="dlan-head">
        <div className="dlan-brand">
          <span className="dlan-brand-mark" aria-hidden="true"><BrandMark size={22} /></span>
          <div className="dlan-head-main">
            <span className="dlan-title">{t('title')}</span>
            <span className="dlan-head-sub">{statusLabel + ' · ' + onlineCount + ' ' + t('online')}</span>
          </div>
        </div>
        <div className="dlan-tabs" role="tablist" aria-label={t('title')}>
          <button
            id={tabServiceId}
            type="button"
            className="dlan-tab"
            role="tab"
            data-active={tab === 'service' ? 'true' : 'false'}
            aria-selected={tab === 'service' ? 'true' : 'false'}
            aria-controls={panelBodyId}
            tabIndex={tab === 'service' ? 0 : -1}
            onClick={() => setTab('service')}
            onKeyDown={onTabKeyDown}
          >
            {t('service')}
          </button>
          <button
            id={tabSettingsId}
            type="button"
            className="dlan-tab"
            role="tab"
            data-active={tab === 'settings' ? 'true' : 'false'}
            aria-selected={tab === 'settings' ? 'true' : 'false'}
            aria-controls={panelBodyId}
            tabIndex={tab === 'settings' ? 0 : -1}
            onClick={() => setTab('settings')}
            onKeyDown={onTabKeyDown}
          >
            {t('settings')}
          </button>
        </div>
        {isEmbedded ? null : (
          <button
            className="dlan-icon-btn"
            type="button"
            title={t('close')}
            aria-label={t('close')}
            autoFocus
            onClick={() => setOpen(false)}
          >
            ×
          </button>
        )}
      </div>
      {bannerText ? (
        <div className="dlan-banner" role="alert">
          <span>{bannerText}</span>
          <button type="button" className="dlan-banner-btn" onClick={retryAll}>{t('retry')}</button>
        </div>
      ) : null}
      <div
        className="dlan-body"
        role="tabpanel"
        id={panelBodyId}
        aria-labelledby={idBase + '-tab-' + tab}
        ref={bodyRef}
      >
        {tab === 'service' ? (
          <ServicePanel
            t={t}
            active={active}
            idBase={idBase}
            service={service}
            status={status}
            statusLabel={statusLabel}
            uptimeText={uptimeText}
            sseState={sseState}
            loadError={loadError}
            actionPending={actionPending}
            runAction={runAction}
            remote={remote}
            remoteError={remoteError}
            remotePendingAction={remotePendingAction}
            toggleRemote={toggleRemote}
            respondRemoteRequest={respondRemoteRequest}
            denyRemoteRequest={denyRemoteRequest}
            stopRemote={stopRemote}
            urls={urls}
            clients={clients}
            logs={logs}
            copiedUrl={copiedUrl}
            copyAddress={copyAddress}
          />
        ) : (
          <SettingsPanel
            t={t}
            form={form}
            updateForm={updateForm}
            settingsError={settingsError}
            saveError={saveError}
            saveNote={saveNote}
            saving={saving}
            saveSettings={saveSettings}
            canOpenChat={canOpenChat}
            openChatHint={openChatHint}
            openChat={openChat}
          />
        )}
      </div>
    </section>
  ) : null
  if (isEmbedded) {
    return (
      <div className="dlan-view">
        <div className="dlan-view-inner">{panel}</div>
      </div>
    )
  }
  return (
    <>
      {launcher}
      {panel}
    </>
  )
}
