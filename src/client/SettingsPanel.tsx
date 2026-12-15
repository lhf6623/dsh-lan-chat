import { h, Fragment } from './lib/react'
import type { SettingsForm, Translator } from './types'

interface SettingsPanelProps {
  t: Translator
  form: SettingsForm
  updateForm: (patch: Partial<SettingsForm>) => void
  settingsError: string
  saveError: string
  saveNote: string
  saving: boolean
  saveSettings: () => void
  canOpenChat: boolean
  openChatHint: string
  openChat: () => void
}

export function SettingsPanel({
  t,
  form,
  updateForm,
  settingsError,
  saveError,
  saveNote,
  saving,
  saveSettings,
  canOpenChat,
  openChatHint,
  openChat,
}: SettingsPanelProps) {
  return (
    <form
      className="dlan-settings"
      noValidate
      onSubmit={(event) => { event.preventDefault(); saveSettings() }}
    >
      {settingsError ? <div className="dlan-alert" role="status">{settingsError}</div> : null}
      <section className="dlan-card dlan-settings-card" aria-labelledby="dlan-settings-title">
        <div className="dlan-card-head">
          <div className="dlan-card-heading">
            <h3 id="dlan-settings-title" className="dlan-card-title">{t('settingsSection')}</h3>
            <p className="dlan-card-lead">{t('settingsLead')}</p>
          </div>
        </div>
        <div className="dlan-form-grid">
          <div className="dlan-field dlan-field-room">
            <label htmlFor="dlan-setting-room">{t('roomName')}</label>
            <input
              id="dlan-setting-room"
              className="dlan-input"
              type="text"
              maxLength={64}
              value={form.roomName}
              placeholder={t('roomNamePlaceholder')}
              onChange={(event) => updateForm({ roomName: event.target.value })}
            />
          </div>
          <div className="dlan-field">
            <label htmlFor="dlan-setting-port">{t('port')}</label>
            <input
              id="dlan-setting-port"
              className="dlan-input"
              type="number"
              inputMode="numeric"
              min="1"
              max="65535"
              value={form.port}
              onChange={(event) => updateForm({ port: event.target.value })}
              aria-describedby="dlan-port-hint"
            />
            <div id="dlan-port-hint" className="dlan-hint">{t('portHint')}</div>
          </div>
          <div className="dlan-field">
            <label htmlFor="dlan-setting-max">{t('maxClients')}</label>
            <input
              id="dlan-setting-max"
              className="dlan-input"
              type="number"
              inputMode="numeric"
              min="1"
              max="100"
              value={form.maxClients}
              onChange={(event) => updateForm({ maxClients: event.target.value })}
              aria-describedby="dlan-max-hint"
            />
            <div id="dlan-max-hint" className="dlan-hint">{t('maxClientsHint')}</div>
          </div>
          <div className="dlan-field dlan-field-wide">
            <div className="dlan-switch-row dlan-switch-card">
              <div className="dlan-switch-copy">
                <strong id="dlan-autostart-label">{t('autoStart')}</strong>
                <div id="dlan-autostart-hint" className="dlan-hint">{t('autoStartHint')}</div>
              </div>
              <button
                id="dlan-setting-autostart"
                type="button"
                className="dlan-switch"
                role="switch"
                aria-checked={form.autoStart ? 'true' : 'false'}
                aria-labelledby="dlan-autostart-label"
                aria-describedby="dlan-autostart-hint"
                onClick={() => updateForm({ autoStart: !form.autoStart })}
              >
                <span className="dlan-switch-knob" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      </section>
      <div className="dlan-settings-actions">
        <div className="dlan-settings-feedback">
          {saveError ? <div className="dlan-save-error" role="alert">{saveError}</div> : null}
          {saveNote ? <div className="dlan-save-note" role="status">{saveNote}</div> : null}
        </div>
        <div className="dlan-actions">
          <button
            type="submit"
            className="dlan-btn dlan-btn-primary"
            disabled={saving}
            aria-busy={saving ? 'true' : 'false'}
          >
            {saving ? t('saving') : t('save')}
          </button>
          <button
            type="button"
            className="dlan-btn"
            disabled={!canOpenChat}
            title={canOpenChat ? '' : openChatHint}
            onClick={openChat}
          >
            {t('openChat')}
          </button>
        </div>
        {!canOpenChat ? <div className="dlan-hint">{openChatHint}</div> : null}
      </div>
    </form>
  )
}
