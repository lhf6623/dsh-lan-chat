// DSH remote-control password setter (write-only input; the API never echoes secrets).
import * as React from 'react'
import { requestJson } from './api'
import type { RemotePasswordForm, Translator } from './types'

export function useRemotePassword(tRef: { current: Translator }, onSaved: (payload: any) => void): RemotePasswordForm {
  const [value, setValue] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState('')
  const [error, setError] = React.useState('')
  const busyRef = React.useRef(false)

  const update = React.useCallback((next: string) => {
    setValue(next)
    setNote('')
    setError('')
  }, [])

  const save = React.useCallback(() => {
    if (busyRef.current) return
    const password = value
    if (!password) { setError(tRef.current('remotePasswordRequired')); return }
    if (password.length < 8) { setError(tRef.current('remotePasswordTooShort')); return }
    if (password.length > 128) { setError(tRef.current('remotePasswordTooLong')); return }
    busyRef.current = true
    setBusy(true)
    setError('')
    setNote('')
    void (async () => {
      try {
        const payload = await requestJson('/api/lan/settings', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ remotePassword: password }),
        })
        onSaved(payload)
        setValue('')
        setNote(tRef.current('remotePasswordSaved'))
      } catch (failure) {
        const failurePayload = (failure as { payload?: any } | null)?.payload
        const code = String(failurePayload?.error || (failure as Error | null)?.message || '')
        const key = code === 'remote-password-short'
          ? 'remotePasswordTooShort'
          : code === 'remote-password-long'
            ? 'remotePasswordTooLong'
            : code === 'remote-password-required'
              ? 'remotePasswordRequired'
              : 'remotePasswordSaveFailed'
        setError(tRef.current(key))
      } finally {
        busyRef.current = false
        setBusy(false)
      }
    })()
  }, [onSaved, tRef, value])

  return { value, busy, note, error, setValue: update, save }
}
