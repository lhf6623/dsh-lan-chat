// LanApp: the full main-area page for the LAN chat service. It is opened by
// the left-sidebar `sidebar.panellist` entry and registered in the `main`
// keyed slot under the same id — no conversation View tab, no floating dialog.
// Service controls and settings live on this one scrolling page.
import { h } from './lib/react'
import { useLanController } from './useLanController'
import { ServicePanel } from './ServicePanel'
import { SettingsPanel } from './SettingsPanel'
import { BrandMark } from './BrandMark'
import { ArrowLeftIcon } from './LanIcons'

export function LanApp({ ctx }: { ctx: any }) {
  const controller = useLanController(ctx)
  const {
    idBase, active, t, service, form, loadError, settingsError,
    actionPending, sseState, saving, saveNote, saveError, copiedUrl, remotePendingAction,
    remoteError, remotePassword, status, statusLabel, urls, clients, logs,
    bannerText, remote, canOpenChat, openChatHint, updateForm, retryAll,
    runAction, toggleRemote, stopRemote, copyAddress, openChat, saveSettings,
  } = controller
  const sseLabel = sseState === 'live' ? t('liveStatus') : sseState === 'down' ? t('offlineStatus') : t('connectingStatus')
  const sseTitle = sseState === 'live' ? t('sseLive') : sseState === 'down' ? t('sseDown') : t('sseConnecting')
  const goBack = () => {
    try {
      if (ctx.layout && typeof ctx.layout.selectPanel === 'function') ctx.layout.selectPanel(null)
    } catch { /* the host layout service is unavailable in a bare harness */ }
  }

  return (
    <div className="dlan-page">
      <div className="dlan-page-inner">
        <header className="dlan-masthead">
          <div className="dlan-masthead-id">
            <span className="dlan-masthead-mark" aria-hidden="true"><BrandMark size={26} /></span>
            <div className="dlan-masthead-copy">
              <h1 className="dlan-masthead-title">{t('title')}</h1>
              <p className="dlan-masthead-sub">{t('pageSubtitle')}</p>
            </div>
          </div>
          <div className="dlan-masthead-tools">
            <span className="dlan-sse" data-state={sseState} role="status" aria-live="polite" title={sseTitle}>
              <span className="dlan-sse-dot" aria-hidden="true" />
              {sseLabel}
            </span>
            <button type="button" className="dlan-back" onClick={goBack}>
              <ArrowLeftIcon size={15} />
              <span>{t('backToConversation')}</span>
            </button>
          </div>
        </header>
        {bannerText ? (
          <div className="dlan-banner" role="alert">
            <span>{bannerText}</span>
            <button type="button" className="dlan-banner-btn" onClick={retryAll}>{t('retry')}</button>
          </div>
        ) : null}
        <div className="dlan-page-body">
          <ServicePanel
            t={t}
            active={active}
            idBase={idBase}
            service={service}
            status={status}
            statusLabel={statusLabel}
            sseState={sseState}
            loadError={loadError}
            actionPending={actionPending}
            runAction={runAction}
            remote={remote}
            remoteError={remoteError}
            remotePassword={remotePassword}
            remotePendingAction={remotePendingAction}
            toggleRemote={toggleRemote}
            stopRemote={stopRemote}
            urls={urls}
            clients={clients}
            logs={logs}
            copiedUrl={copiedUrl}
            copyAddress={copyAddress}
          >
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
          </ServicePanel>
        </div>
        <footer className="dlan-page-foot">{t('noChatContent')}</footer>
      </div>
    </div>
  )
}
