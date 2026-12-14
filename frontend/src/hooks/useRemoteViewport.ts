// useRemoteViewport: native Fullscreen API + CSS immersive fallback, orientation/zoom UI state.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { RemoteController, RemoteSnapshot } from '../lib/remote';

export interface RemoteViewport {
  contentRef: RefObject<HTMLDialogElement | null>;
  immersive: boolean;
  nativeActive: boolean;
  portrait: boolean;
  toolsOpen: boolean;
  setToolsOpen: Dispatch<SetStateAction<boolean>>;
  zoom: number;
  toggleZoom: () => void;
  panMode: boolean;
  setPanMode: Dispatch<SetStateAction<boolean>>;
  requestNativeFullscreen: () => Promise<boolean>;
  handleFullscreenToggle: () => Promise<void>;
}

export function useRemoteViewport(controller: RemoteController, snap: RemoteSnapshot): RemoteViewport {
  const contentRef = useRef<HTMLDialogElement | null>(null);
  const [immersive, setImmersive] = useState(false);
  const [nativeActive, setNativeActive] = useState(false);
  const [portrait, setPortrait] = useState<boolean>(() => {
    try { return window.matchMedia('(orientation: portrait)').matches; } catch { return false; }
  });
  const [toolsOpen, setToolsOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [panMode, setPanMode] = useState(false);
  const userExitedRef = useRef(false);
  const lastSessionRef = useRef('');
  const wasNativeRef = useRef(false);

  // Portrait hint follows orientation changes (including after failed orientation.lock).
  useEffect(() => {
    let query: MediaQueryList;
    try { query = window.matchMedia('(orientation: portrait)'); } catch { return; }
    const onChange = () => setPortrait(query.matches);
    onChange();
    if (typeof query.addEventListener === 'function') query.addEventListener('change', onChange);
    else if (typeof (query as MediaQueryList & { addListener?: (fn: () => void) => void }).addListener === 'function') query.addListener(onChange);
    return () => {
      if (typeof query.removeEventListener === 'function') query.removeEventListener('change', onChange);
      else if (typeof (query as MediaQueryList & { removeListener?: (fn: () => void) => void }).removeListener === 'function') query.removeListener(onChange);
    };
  }, []);

  // Native fullscreen state sync: entering stays immersive; leaving restores the normal layout.
  useEffect(() => {
    const onChange = () => {
      const active = !!document.fullscreenElement;
      setNativeActive(active);
      if (active) {
        setImmersive(true);
        userExitedRef.current = false;
      } else if (wasNativeRef.current) {
        setImmersive(false);
        userExitedRef.current = true;
        setToolsOpen(false);
        setPanMode(false);
        try { (screen.orientation as unknown as { unlock?: () => void } | undefined)?.unlock?.(); } catch { /* ignore */ }
      }
      wasNativeRef.current = active;
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Entering a phone session auto-immerses; an explicit user exit stops forcing it for this session.
  useEffect(() => {
    if (snap.phase !== 'session' || !snap.session) { lastSessionRef.current = ''; return; }
    const key = snap.session.id || 'session';
    if (lastSessionRef.current === key) return;
    lastSessionRef.current = key;
    userExitedRef.current = false;
    setToolsOpen(false);
    setZoom(1);
    setPanMode(false);
    const phone = window.matchMedia('(max-width: 720px)').matches || window.matchMedia('(pointer: coarse)').matches;
    if (phone) setImmersive(true);
  }, [snap.phase, snap.session]);

  // Leaving the session always restores the ordinary layout and exits native fullscreen.
  useEffect(() => {
    if (snap.phase === 'session') return;
    setImmersive(false);
    setToolsOpen(false);
    setZoom(1);
    setPanMode(false);
    lastSessionRef.current = '';
    if (document.fullscreenElement) {
      try { const p = document.exitFullscreen(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch { /* ignore */ }
    }
  }, [snap.phase]);

  // Switching displays resets zoom so the new (possibly different aspect) screen starts fitted.
  const displayId = snap.session?.displayId || '';
  useEffect(() => { setZoom(1); setPanMode(false); }, [displayId]);

  const requestNativeFullscreen = useCallback(async (): Promise<boolean> => {
    const el = contentRef.current;
    if (!el) return false;
    try {
      const request = (el as unknown as { requestFullscreen?: (options?: FullscreenOptions) => Promise<void> }).requestFullscreen;
      if (typeof request !== 'function') return false;
      await request.call(el, { navigationUI: 'hide' });
      setImmersive(true);
      setNativeActive(true);
      userExitedRef.current = false;
      try {
        const orientation = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> } | undefined;
        if (orientation && typeof orientation.lock === 'function') {
          try { await orientation.lock('landscape'); } catch { /* unsupported or denied: CSS fallback stays */ }
        }
      } catch { /* ignore */ }
      return true;
    } catch {
      return false; // unavailable / rejected (e.g. iOS Safari) -> caller falls back to CSS immersive
    }
  }, []);

  const handleFullscreenToggle = useCallback(async (): Promise<void> => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
    } catch { /* ignore */ }
    if (immersive) {
      userExitedRef.current = true;
      setImmersive(false);
      setPanMode(false);
      setToolsOpen(false);
      return;
    }
    const ok = await requestNativeFullscreen();
    if (!ok) setImmersive(true); // CSS immersive fallback, never throws
  }, [immersive, requestNativeFullscreen]);

  const toggleZoom = useCallback(() => {
    if (zoom === 1) setZoom(2);
    else { setZoom(1); setPanMode(false); }
  }, [zoom]);

  return {
    contentRef, immersive, nativeActive, portrait, toolsOpen, setToolsOpen,
    zoom, toggleZoom, panMode, setPanMode, requestNativeFullscreen, handleFullscreenToggle,
  };
}
