// 局域网聊天：聊天页里的远程控制观看端。
// 只请求同源 /api/chat/remote/*；所有文案都通过 textContent 写入，不拼接 HTML。
const BASE = '/api/chat/remote';
const STATUS_POLL_MS = 1000;
const FLUSH_MS = 33;
const EMPTY_POLL_DELAY_MS = 60;
const RETRY_BASE_MS = 600;
const RETRY_MAX_MS = 5000;

const ERROR_TEXT = {
  'remote-disabled': '电脑未开启远程控制',
  'remote-unsupported': '当前系统不支持远程控制',
  'remote-busy': '已有远程控制会话或请求',
  'too-many-requests': '请求过多，请稍后再试',
  'remote-not-active': '远程会话已结束',
  'remote-ended': '远程会话已结束',
  'control-not-allowed': '当前仅可观看',
  'bad-input': '输入无效',
  'too-fast': '操作过于频繁，请稍后再试',
  'input-unavailable': '本机键鼠控制不可用',
  'capture-failed': '屏幕采集失败',
  'not-joined': '尚未加入聊天室，请刷新页面后重试',
  'forbidden': '服务器拒绝了这次请求',
  'not-found': '远程控制接口不可用',
  'method-not-allowed': '服务器不接受这个请求',
  'bad-json': '请求格式不正确',
};

// 画面拉取时这些错误码意味着会话已不可继续；capture-failed 等短暂错误可以重试。
const NON_TERMINAL_SCREEN_ERRORS = new Set([
  'capture-failed',
  'too-fast',
  'too-many-requests',
  'input-unavailable',
  'internal',
  'internal-error',
  'server-error',
]);

const TERMINAL_INPUT_ERRORS = new Set([
  'remote-not-active',
  'remote-ended',
  'remote-disabled',
  'remote-unsupported',
  'forbidden',
  'not-joined',
  'not-found',
  'method-not-allowed',
]);

const FATAL_STATUS_ERRORS = new Set([
  'remote-disabled',
  'remote-unsupported',
  'forbidden',
  'not-joined',
  'not-found',
  'method-not-allowed',
]);

export function describeRemoteError(error) {
  if (!error) return '操作失败，请稍后重试';
  const code = typeof error.code === 'string' ? error.code : '';
  if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
  const message = typeof error.message === 'string' ? error.message : String(error);
  if (ERROR_TEXT[message]) return ERROR_TEXT[message];
  if (message === 'Failed to fetch' || message === 'Load failed' || message === 'NetworkError when attempting to fetch resource.') {
    return '无法连接服务器，请检查网络后重试';
  }
  if (message.indexOf('HTTP ') === 0) return '服务器返回错误（' + message + '）';
  return message || '操作失败，请稍后重试';
}

function byId(id) {
  return document.getElementById(id);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function round4(value) {
  return Math.round(clamp01(value) * 10000) / 10000;
}

function normalizeDisplays(input) {
  if (!Array.isArray(input)) return [];
  const seen = new Set();
  const out = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const id = item.id != null ? String(item.id) : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: typeof item.label === 'string' && item.label ? item.label : '显示器 ' + (out.length + 1),
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      primary: item.primary === true,
    });
  }
  return out;
}

function displayOptionText(display, index) {
  const name = display.label || ('显示器 ' + (index + 1));
  const prefix = display.primary ? '主显示器 · ' : '';
  const size = display.width > 0 && display.height > 0 ? ' · ' + display.width + '×' + display.height : '';
  return prefix + name + size;
}

function sessionFrom(source, previous) {
  const next = source && typeof source === 'object' ? source : {};
  const prev = previous && typeof previous === 'object' ? previous : {};
  return {
    id: next.id != null ? String(next.id) : prev.id != null ? String(prev.id) : '',
    control: next.control !== undefined ? next.control === true : prev.control === true,
    startedAt: next.startedAt !== undefined ? next.startedAt : prev.startedAt,
    displayId: next.displayId != null ? String(next.displayId) : prev.displayId != null ? String(prev.displayId) : '',
  };
}
let sharedInstance = null;

// 同一页面只初始化一次；app.js 在 boot() 里调用它，并在进入聊天后调用 resume()。
export function initRemote(options) {
  if (sharedInstance) return sharedInstance;
  sharedInstance = createRemote(options || {});
  return sharedInstance;
}

function createRemote(options) {
  const els = {
    btn: byId('btn-remote'),
    dialog: byId('remote-dialog'),
    close: byId('remote-close'),
    intro: byId('remote-intro'),
    introTitle: byId('remote-intro-title'),
    introText: byId('remote-intro-text'),
    request: byId('remote-request'),
    recheck: byId('remote-recheck'),
    waiting: byId('remote-waiting'),
    cancelRequest: byId('remote-cancel-request'),
    session: byId('remote-session'),
    mode: byId('remote-mode'),
    conn: byId('remote-connection'),
    connText: byId('remote-connection-text'),
    disconnect: byId('remote-disconnect'),
    watchNote: byId('remote-watch-note'),
    stage: byId('remote-stage'),
    canvas: byId('remote-canvas'),
    veil: byId('remote-veil'),
    veilText: byId('remote-veil-text'),
    controls: byId('remote-controls'),
    textForm: byId('remote-text-form'),
    textInput: byId('remote-text'),
    textSend: byId('remote-text-send'),
    displayRow: byId('remote-display-row'),
    displaySelect: byId('remote-display-select'),
    displayCount: byId('remote-display-count'),
    keyButtons: [],
    error: byId('remote-error'),
  };
  if (!els.btn || !els.dialog || !els.canvas) {
    return { resume() {}, isOpen() { return false; }, close() {} };
  }
  els.keyButtons = Array.from(els.dialog.querySelectorAll('[data-remote-key]'));

  const ctx = els.canvas.getContext('2d');
  const backCanvas = document.createElement('canvas');
  backCanvas.width = 1;
  backCanvas.height = 1;
  const backCtx = backCanvas.getContext('2d');
  if (!ctx || !backCtx) {
    // 没有 2D 画布时仍允许状态检查，但不会显示画面。
    console.warn('[lan-chat] 浏览器不支持 2D canvas，远程画面不可用');
  }

  const state = {
    phase: 'closed', // closed | loading | intro | requesting | waiting | session
    introKind: 'idle', // loading | idle | disabled | unsupported | error
    enabled: true,
    request: null,
    session: null,
    error: '',
    generation: 0,
    statusTimer: null,
    waitingBusy: false,
    requestPromise: null,
    leaving: false,
    closing: false,
    closeAfterLeave: false,
    screenErrorShown: false,
    screenToken: 0,
    screenAbort: null,
    screenSeq: 0,
    screenFailures: 0,
    hasFrame: false,
    frameAspect: 16 / 9,
    connection: { kind: 'connecting', text: '正在连接画面…' },
    pointer: { x: 0, y: 0, visible: false },
    dragging: new Map(),
    heldKeys: new Set(),
    pending: [],
    pendingMove: null,
    flushTimer: null,
    pointerFrame: 0,
    inputChain: Promise.resolve(),
    autoResumeChecked: false,
    autoResumeBusy: false,
    displays: [],
    displayOptionsSignature: '',
    displayBusy: false,
    pendingDisplayId: '',
  };

  // ---------- 小工具 / 网络 ----------

  function notify(message, kind) {
    try {
      if (typeof options.notify === 'function') options.notify(message, kind || 'info');
    } catch {
      // 页面提示失败不应影响远程控制本身
    }
  }

  async function readApiResponse(response) {
    let payload = null;
    const type = response.headers.get('content-type') || '';
    if (type.indexOf('application/json') >= 0) {
      payload = await response.json().catch(() => null);
    } else if (!response.ok) {
      payload = await response.json().catch(() => null);
    }
    if (!response.ok || (payload && payload.ok === false)) {
      const code = payload && typeof payload.error === 'string' ? payload.error : '';
      const error = new Error(code || ('HTTP ' + response.status));
      error.status = response.status;
      if (code) error.code = code;
      throw error;
    }
    if (!payload) throw new Error('服务器返回了无效的响应');
    return payload;
  }

  async function apiGet(path) {
    const response = await fetch(BASE + path, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { accept: 'application/json' },
    });
    return readApiResponse(response);
  }

  async function apiPost(path, body) {
    const response = await fetch(BASE + path, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body == null ? {} : body),
    });
    return readApiResponse(response);
  }

  // ---------- 渲染 ----------

  function setError(message) {
    state.error = message || '';
    els.error.textContent = state.error;
    els.error.hidden = !state.error;
  }

  function setConn(kind, text) {
    state.connection = { kind, text };
    els.conn.dataset.state = kind;
    els.connText.textContent = text;
  }

  function isControl() {
    return state.phase === 'session' && !!state.session && state.session.control === true;
  }

  function render() {
    const phase = state.phase;
    els.dialog.dataset.phase = phase;
    const inIntro = phase === 'intro' || phase === 'loading' || phase === 'requesting';
    els.intro.hidden = !inIntro;
    els.waiting.hidden = phase !== 'waiting';
    els.session.hidden = phase !== 'session';

    if (inIntro) {
      let title = '';
      let text = '';
      let showRequest = false;
      let showRecheck = false;
      if (phase === 'loading') {
        title = '正在检查远程控制状态…';
        text = '稍等片刻，正在确认这台电脑是否开启了远程控制。';
      } else if (state.introKind === 'disabled') {
        title = '电脑未开启远程控制';
        text = '请让电脑前的同事在局域网聊天的设置中开启「允许远程控制」，然后再检查一次。';
        showRecheck = true;
      } else if (state.introKind === 'unsupported') {
        title = '当前系统不支持远程控制';
        text = '这台电脑暂时不能提供屏幕查看和键鼠控制，仍可正常聊天和传文件。';
      } else if (state.introKind === 'error') {
        title = '无法读取远程控制状态';
        text = '请确认电脑端的局域网聊天服务正在运行，然后重新检查。';
        showRecheck = true;
      } else {
        title = '申请控制这台电脑';
        text = '同意后可以查看电脑画面，并用鼠标、键盘和文字操控它。申请会显示在运行 Hub 的电脑的 DeepSeek Harness 面板里，等待本机确认。';
        showRequest = true;
        showRecheck = true;
      }
      els.introTitle.textContent = title;
      els.introText.textContent = text;
      els.request.hidden = !showRequest;
      els.request.disabled = phase === 'requesting';
      els.request.textContent = phase === 'requesting' ? '正在提交申请…' : '申请控制这台电脑';
      els.recheck.hidden = !showRecheck;
      els.recheck.disabled = phase === 'loading' || phase === 'requesting';
    }

    if (phase === 'waiting') {
      els.cancelRequest.disabled = state.waitingBusy;
      els.cancelRequest.textContent = state.waitingBusy ? '正在取消…' : '取消申请';
    }

    if (phase === 'session') {
      const control = isControl();
      els.session.dataset.control = control ? 'true' : 'false';
      els.mode.dataset.mode = control ? 'control' : 'watch';
      els.mode.textContent = control ? '正在控制' : '仅观看';
      els.watchNote.hidden = control;
      els.controls.hidden = !control;
      els.disconnect.disabled = state.leaving;
      els.disconnect.textContent = state.leaving ? '正在断开…' : '断开控制';
      if (control) {
        els.canvas.setAttribute('tabindex', '0');
        els.canvas.setAttribute('aria-label', '电脑画面。点击画面后可用键盘和鼠标操作；按 Escape 退出远程控制。');
      } else {
        els.canvas.setAttribute('tabindex', '-1');
        els.canvas.setAttribute('aria-label', '电脑画面（仅观看）');
      }
    } else {
      els.canvas.setAttribute('tabindex', '-1');
    }

    els.conn.dataset.state = state.connection.kind;
    els.connText.textContent = state.connection.text;
    els.error.textContent = state.error;
    els.error.hidden = !state.error;
    renderDisplayChooser();
  }

  function renderDisplayChooser() {
    const row = els.displayRow;
    const select = els.displaySelect;
    if (!row || !select) return;
    const show = state.phase === 'session' && state.displays.length > 1;
    row.hidden = !show;
    if (!show) return;
    const signature = state.displays.map((display) => [display.id, display.label, display.primary ? 1 : 0, display.width, display.height].join(':')).join('|');
    if (state.displayOptionsSignature !== signature) {
      const fragment = document.createDocumentFragment();
      state.displays.forEach((display, index) => {
        const option = document.createElement('option');
        option.value = display.id;
        option.textContent = displayOptionText(display, index);
        fragment.appendChild(option);
      });
      select.replaceChildren(fragment);
      state.displayOptionsSignature = signature;
    }
    const current = state.displayBusy && state.pendingDisplayId ? state.pendingDisplayId : state.session && state.session.displayId ? state.session.displayId : '';
    select.value = state.displays.some((display) => display.id === current) ? current : state.displays[0].id;
    select.disabled = state.displayBusy;
    row.dataset.busy = state.displayBusy ? 'true' : 'false';
    if (els.displayCount) els.displayCount.textContent = state.displayBusy ? '正在切换…' : state.displays.length + ' 块屏幕';
  }

  // ---------- 状态 / 申请 ----------

  function clearWaitingTimer() {
    if (state.statusTimer) {
      clearTimeout(state.statusTimer);
      state.statusTimer = null;
    }
  }

  function scheduleStatusPoll(delay) {
    clearWaitingTimer();
    if (state.phase !== 'waiting' || !els.dialog.open) return;
    state.statusTimer = setTimeout(pollWaiting, typeof delay === 'number' ? delay : STATUS_POLL_MS);
  }

  async function pollWaiting() {
    state.statusTimer = null;
    if (state.phase !== 'waiting' || !els.dialog.open) return;
    const gen = state.generation;
    try {
      const payload = await apiGet('/status');
      if (gen !== state.generation || state.phase !== 'waiting' || !els.dialog.open) return;
      applyStatus(payload, { fromWaiting: true });
    } catch (error) {
      if (gen !== state.generation || state.phase !== 'waiting' || !els.dialog.open) return;
      const code = error && error.code;
      if (code === 'remote-disabled' || code === 'remote-unsupported') {
        clearWaitingTimer();
        state.phase = 'intro';
        state.introKind = code === 'remote-unsupported' ? 'unsupported' : 'disabled';
        setError('');
        render();
        return;
      }
      if (code && FATAL_STATUS_ERRORS.has(code)) {
        clearWaitingTimer();
        state.phase = 'intro';
        state.introKind = 'error';
        setError(describeRemoteError(error));
        render();
        return;
      }
      setError('网络中断，正在重试…');
      scheduleStatusPoll(1500);
    }
  }

  function applyStatus(payload, opts) {
    const data = payload && typeof payload === 'object' ? payload : {};
    if (Array.isArray(data.displays)) state.displays = normalizeDisplays(data.displays);
    const enabled = data.enabled === true;
    const request = data.request && typeof data.request === 'object' ? data.request : null;
    const sess = data.session && typeof data.session === 'object' ? data.session : null;
    state.enabled = enabled;
    state.request = request;
    clearWaitingTimer();
    if (sess) {
      startSession(sess);
      return;
    }
    if (!enabled) {
      state.phase = 'intro';
      state.introKind = 'disabled';
      setError('');
      render();
      return;
    }
    if (request) {
      state.phase = 'waiting';
      state.waitingBusy = false;
      setError('');
      render();
      scheduleStatusPoll(STATUS_POLL_MS);
      return;
    }
    state.phase = 'intro';
    state.introKind = 'idle';
    if (opts && opts.fromWaiting) setError('这次申请没有获得同意，可以重新申请。');
    render();
  }

  async function loadStatus(opts) {
    const o = opts || {};
    const gen = state.generation;
    const seq = ++loadStatusSeq;
    if (!o.keepError) setError('');
    try {
      const payload = await apiGet('/status');
      if (seq !== loadStatusSeq || gen !== state.generation || !els.dialog.open) return;
      applyStatus(payload);
    } catch (error) {
      if (seq !== loadStatusSeq || gen !== state.generation || !els.dialog.open) return;
      if (state.phase === 'waiting') return; // 等待中的轮询会自己重试
      clearWaitingTimer();
      const code = error && error.code;
      state.phase = 'intro';
      if (code === 'remote-disabled') {
        state.introKind = 'disabled';
        setError('');
      } else if (code === 'remote-unsupported') {
        state.introKind = 'unsupported';
        setError('');
      } else {
        state.introKind = 'error';
        setError(describeRemoteError(error));
      }
      render();
    }
  }

  let loadStatusSeq = 0;

  async function openRemote() {
    if (els.dialog.open) return;
    state.generation += 1;
    state.phase = 'loading';
    state.introKind = 'loading';
    state.request = null;
    state.session = null;
    state.error = '';
    state.leaving = false;
    state.waitingBusy = false;
    state.closeAfterLeave = false;
    state.requestPromise = null;
    state.closing = false;
    state.screenErrorShown = false;
    clearWaitingTimer();
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    resetCanvas();
    setConn('connecting', '正在连接画面…');
    if (!els.dialog.open) {
      try {
        els.dialog.showModal();
      } catch {
        els.dialog.setAttribute('open', '');
      }
    }
    render();
    await loadStatus();
  }

  async function recheck() {
    if (state.phase === 'loading' || state.phase === 'requesting' || state.phase === 'waiting' || state.phase === 'session') return;
    state.phase = 'loading';
    state.introKind = 'loading';
    setError('');
    render();
    await loadStatus();
  }

  async function requestControl() {
    if (state.phase !== 'intro' || state.introKind !== 'idle') return;
    state.phase = 'requesting';
    setError('');
    render();
    const gen = state.generation;
    const pending = apiPost('/request', {});
    state.requestPromise = pending;
    try {
      const payload = await pending;
      if (state.requestPromise === pending) state.requestPromise = null;
      if (gen !== state.generation || !els.dialog.open) return;
      if (payload && payload.session) {
        startSession(payload.session);
        return;
      }
      if (payload && payload.request) {
        state.request = payload.request;
        state.phase = 'waiting';
        state.waitingBusy = false;
        render();
        scheduleStatusPoll(STATUS_POLL_MS);
        return;
      }
      await loadStatus();
    } catch (error) {
      if (state.requestPromise === pending) state.requestPromise = null;
      if (gen !== state.generation || !els.dialog.open) return;
      const code = error && error.code;
      state.phase = 'intro';
      if (code === 'remote-disabled') {
        state.introKind = 'disabled';
        setError('');
      } else if (code === 'remote-unsupported') {
        state.introKind = 'unsupported';
        setError('');
      } else {
        state.introKind = 'idle';
        setError(describeRemoteError(error));
      }
      render();
    }
  }

  async function cancelRequest() {
    if (state.phase !== 'waiting' || state.waitingBusy) return;
    state.waitingBusy = true;
    clearWaitingTimer();
    render();
    const gen = state.generation;
    try {
      await apiPost('/leave', {});
    } catch (error) {
      if (gen !== state.generation || !els.dialog.open) return;
      state.waitingBusy = false;
      if (state.phase === 'waiting') {
        setError(describeRemoteError(error));
        render();
        scheduleStatusPoll(1200);
      }
      return;
    }
    if (gen !== state.generation || !els.dialog.open) return;
    state.waitingBusy = false;
    state.request = null;
    state.phase = 'intro';
    state.introKind = 'idle';
    setError('');
    render();
  }

  // ---------- 会话 ----------

  function startSession(sessionPayload) {
    clearWaitingTimer();
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    state.request = null;
    state.screenErrorShown = false;
    state.displayBusy = false;
    state.pendingDisplayId = '';
    if (sessionPayload && Array.isArray(sessionPayload.displays)) state.displays = normalizeDisplays(sessionPayload.displays);
    state.session = sessionFrom(sessionPayload, null);
    if (!state.session.displayId && state.displays.length) {
      state.session.displayId = (state.displays.find((display) => display.primary) || state.displays[0]).id;
    }
    state.phase = 'session';
    state.leaving = false;
    state.waitingBusy = false;
    state.closeAfterLeave = false;
    setError('');
    resetCanvas();
    setConn('connecting', '正在连接画面…');
    render();
    startScreenLoop();
    if (isControl()) {
      // canvas 不是文本输入框，聚焦它不会在手机上弹出软键盘。
      try { els.canvas.focus({ preventScroll: true }); } catch { /* 忽略聚焦失败 */ }
    }
  }

  function resetCanvas() {
    state.hasFrame = false;
    state.frameAspect = 16 / 9;
    state.pointer.visible = false;
    if (state.pointerFrame) {
      cancelAnimationFrame(state.pointerFrame);
      state.pointerFrame = 0;
    }
    try {
      els.canvas.width = 1;
      els.canvas.height = 1;
      if (ctx) ctx.clearRect(0, 0, 1, 1);
      backCanvas.width = 1;
      backCanvas.height = 1;
    } catch { /* 忽略画布重置失败 */ }
    els.veil.hidden = false;
    els.veilText.textContent = '正在获取画面…';
  }

  function stopScreenLoop() {
    state.screenToken += 1;
    if (state.screenAbort) {
      try { state.screenAbort.abort(); } catch { /* 忽略 */ }
      state.screenAbort = null;
    }
  }

  function retryDelay(failures) {
    const n = Math.max(1, Math.min(4, failures || 1));
    return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, n - 1));
  }

  function isTerminalScreenError(code, status) {
    if (code) return !NON_TERMINAL_SCREEN_ERRORS.has(code);
    if (status === 408 || status === 425 || status === 429) return false;
    return status >= 400 && status < 500;
  }

  function screenErrorText(code, status) {
    if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
    if (code) return '无法获取画面（' + code + '）';
    return '无法获取画面（HTTP ' + status + '）';
  }

  function onScreenTransientFailure(code) {
    state.screenFailures += 1;
    setConn('retrying', '画面中断，正在重试…');
    if (code === 'capture-failed') { state.screenErrorShown = true; setError('屏幕采集失败，正在重试…'); }
    else if (code === 'decode-failed') { state.screenErrorShown = true; setError('画面解码失败，正在重试…'); }
    else if (!state.error) { state.screenErrorShown = true; setError('画面连接中断，正在重试…'); }
  }

  function startScreenLoop() {
    const token = ++state.screenToken;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    state.screenAbort = controller;
    state.screenSeq = 0;
    state.screenFailures = 0;
    setConn('connecting', '正在连接画面…');

    const run = async () => {
      while (token === state.screenToken && state.phase === 'session' && els.dialog.open) {
        let response;
        try {
          const init = { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'image/jpeg' } };
          if (controller) init.signal = controller.signal;
          response = await fetch(BASE + '/screen?after=' + encodeURIComponent(String(state.screenSeq)), init);
        } catch {
          if (token !== state.screenToken || state.phase !== 'session') return;
          onScreenTransientFailure('');
          await sleep(retryDelay(state.screenFailures));
          continue;
        }
        if (token !== state.screenToken || state.phase !== 'session') return;

        if (response.status === 204) {
          state.screenFailures = 0;
          if (state.hasFrame) setConn('online', '画面已连接');
          else setConn('online', '画面已连接，等待新画面…');
          await sleep(EMPTY_POLL_DELAY_MS);
          continue;
        }

        const contentType = response.headers.get('content-type') || '';
        if (!response.ok || contentType.indexOf('image/') !== 0) {
          let code = '';
          try {
            const text = await response.text();
            if (text) {
              const data = JSON.parse(text);
              if (data && typeof data.error === 'string') code = data.error;
            }
          } catch { /* 不是 JSON 时交给状态码判断 */ }
          if (token !== state.screenToken || state.phase !== 'session') return;
          if (isTerminalScreenError(code, response.status)) {
            endSessionWithError(screenErrorText(code, response.status));
            return;
          }
          onScreenTransientFailure(code);
          await sleep(retryDelay(state.screenFailures));
          continue;
        }

        const frameDisplay = response.headers.get('x-frame-display') || '';
        const wantedDisplay = state.displayBusy && state.pendingDisplayId ? state.pendingDisplayId : state.session && state.session.displayId ? state.session.displayId : '';
        if (frameDisplay && wantedDisplay && frameDisplay !== wantedDisplay) {
          // 切换屏幕前已经发出的旧屏帧晚到：推进 seq 但不要画到画布上。
          const rawSeq = response.headers.get('x-frame-seq');
          const parsedSeq = rawSeq != null && rawSeq !== '' ? Number(rawSeq) : NaN;
          if (Number.isFinite(parsedSeq)) state.screenSeq = parsedSeq;
          try { await response.arrayBuffer(); } catch { /* 忽略旧屏帧 */ }
          await sleep(0);
          continue;
        }

        let blob;
        try {
          blob = await response.blob();
        } catch {
          if (token !== state.screenToken || state.phase !== 'session') return;
          onScreenTransientFailure('');
          await sleep(retryDelay(state.screenFailures));
          continue;
        }

        let decoded = null;
        try {
          decoded = await decodeScreenBlob(blob);
        } catch {
          decoded = null;
        }
        if (token !== state.screenToken || state.phase !== 'session') {
          if (decoded) closeDecoded(decoded);
          return;
        }
        if (!decoded) {
          onScreenTransientFailure('decode-failed');
          await sleep(retryDelay(state.screenFailures));
          continue;
        }
        try {
          drawFrame(decoded);
          const rawSeq = response.headers.get('x-frame-seq');
          const parsed = rawSeq != null && rawSeq !== '' ? Number(rawSeq) : NaN;
          if (Number.isFinite(parsed)) state.screenSeq = parsed;
          else state.screenSeq += 1;
        } catch {
          closeDecoded(decoded);
          onScreenTransientFailure('decode-failed');
          await sleep(retryDelay(state.screenFailures));
          continue;
        }
        closeDecoded(decoded);
        state.screenFailures = 0;
        state.hasFrame = true;
        els.veil.hidden = true;
        if (state.screenErrorShown) { state.screenErrorShown = false; setError(''); }
        setConn('online', '画面已连接');
        await sleep(0);
      }
    };

    run().catch((error) => {
      if (token === state.screenToken && state.phase === 'session') {
        console.warn('[lan-chat] 远程画面循环异常：', error);
        endSessionWithError('画面显示出现异常，远程会话已结束。');
      }
    });
  }

  async function decodeScreenBlob(blob) {
    if (typeof createImageBitmap === 'function') {
      let bitmap = null;
      try {
        bitmap = await createImageBitmap(blob);
      } catch {
        bitmap = null;
      }
      if (bitmap && bitmap.width && bitmap.height) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          close() {
            try { if (typeof bitmap.close === 'function') bitmap.close(); } catch { /* 忽略 */ }
          },
        };
      }
      if (bitmap && typeof bitmap.close === 'function') {
        try { bitmap.close(); } catch { /* 忽略 */ }
      }
    }
    if (typeof Image === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({
          source: img,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          close() { URL.revokeObjectURL(url); },
        });
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('画面解码失败'));
        };
        img.src = url;
      });
    }
    throw new Error('当前浏览器不支持解码画面');
  }

  function closeDecoded(decoded) {
    if (!decoded) return;
    try { decoded.close(); } catch { /* 忽略 */ }
  }

  function drawFrame(decoded) {
    const w = Math.max(1, Math.floor(decoded.width) || 1);
    const h = Math.max(1, Math.floor(decoded.height) || 1);
    if (els.canvas.width !== w || els.canvas.height !== h) {
      els.canvas.width = w;
      els.canvas.height = h;
    }
    if (!ctx) return;
    ctx.drawImage(decoded.source, 0, 0, w, h);
    state.frameAspect = w / h;
    if (backCanvas.width !== w || backCanvas.height !== h) {
      backCanvas.width = w;
      backCanvas.height = h;
    }
    if (backCtx) backCtx.drawImage(els.canvas, 0, 0);
    drawPointerMarker();
  }

  // 保存一份不带指针的干净画面，指针移动时不用等新帧也能重绘标记。
  function schedulePointerRedraw() {
    if (state.pointerFrame) return;
    state.pointerFrame = requestAnimationFrame(() => {
      state.pointerFrame = 0;
      redrawPointerLayer();
    });
  }

  function redrawPointerLayer() {
    if (!state.hasFrame || !ctx || !backCtx) return;
    const w = els.canvas.width;
    const h = els.canvas.height;
    if (w <= 1 || h <= 1) return;
    try {
      ctx.drawImage(backCanvas, 0, 0);
      drawPointerMarker();
    } catch { /* 忽略单次重绘失败 */ }
  }

  function drawPointerMarker() {
    if (!ctx || !state.pointer.visible) return;
    const w = els.canvas.width;
    const h = els.canvas.height;
    if (w <= 1 || h <= 1) return;
    const px = state.pointer.x * w;
    const py = state.pointer.y * h;
    const r = Math.max(7, Math.min(26, Math.min(w, h) * 0.022));
    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(3, r * 0.5);
    ctx.strokeStyle = 'rgba(4, 14, 11, 0.62)';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.5, r * 0.22);
    ctx.strokeStyle = '#f8fffc';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(px, py, Math.max(2, r * 0.28), 0, Math.PI * 2);
    ctx.fillStyle = '#2dd4bf';
    ctx.fill();
    ctx.restore();
  }

  function endSessionWithError(message) {
    if (state.phase !== 'session') {
      setError(message || '远程会话已结束');
      return;
    }
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    state.session = null;
    state.request = null;
    state.leaving = false;
    state.phase = 'intro';
    state.introKind = 'idle';
    resetCanvas();
    els.veil.hidden = true;
    setError(message || '远程会话已结束');
    render();
  }

  function downgradeToWatch() {
    if (state.phase !== 'session') return;
    if (state.session) state.session.control = false;
    state.pending = [];
    state.pendingMove = null;
    state.heldKeys.clear();
    state.dragging.clear();
    if (state.flushTimer) { clearTimeout(state.flushTimer); state.flushTimer = null; }
    state.pointer.visible = false;
    if (document.activeElement === els.canvas) { try { els.canvas.blur(); } catch { /* 忽略 */ } }
    setError('当前仅可观看：电脑端没有授予键鼠控制权限。');
    render();
    syncControlFromStatus();
  }

  async function syncControlFromStatus() {
    const token = state.screenToken;
    const gen = state.generation;
    try {
      const payload = await apiGet('/status');
      if (token !== state.screenToken || gen !== state.generation || state.phase !== 'session') return;
      if (!payload || !payload.session) {
        endSessionWithError('远程会话已结束');
        return;
      }
      if (Array.isArray(payload.session.displays)) state.displays = normalizeDisplays(payload.session.displays);
      else if (Array.isArray(payload.displays)) state.displays = normalizeDisplays(payload.displays);
      state.session = sessionFrom(payload.session, state.session);
      render();
      if (isControl()) { try { els.canvas.focus({ preventScroll: true }); } catch { /* 忽略 */ } }
    } catch { /* 保持当前状态，画面循环会继续检测会话是否结束 */ }
  }

  async function switchDisplay(displayId) {
    if (state.phase !== 'session' || state.displayBusy) return;
    const targetId = String(displayId ?? '');
    const previousId = state.session && state.session.displayId ? state.session.displayId : '';
    if (!targetId || targetId === previousId || !state.displays.some((display) => display.id === targetId)) {
      render();
      return;
    }
    const gen = state.generation;
    const token = state.screenToken;
    state.displayBusy = true;
    state.pendingDisplayId = targetId;
    setError('');
    render();
    releaseAllInput();
    await Promise.race([state.inputChain.catch(() => {}), sleep(400)]);
    if (gen !== state.generation || token !== state.screenToken || state.phase !== 'session') {
      if (gen === state.generation) { state.displayBusy = false; state.pendingDisplayId = ''; render(); }
      return;
    }
    try {
      const payload = await apiPost('/display', { displayId: targetId });
      if (gen !== state.generation || token !== state.screenToken || state.phase !== 'session') return;
      if (payload && Array.isArray(payload.displays)) state.displays = normalizeDisplays(payload.displays);
      if (payload && payload.session && typeof payload.session === 'object') {
        if (Array.isArray(payload.session.displays)) state.displays = normalizeDisplays(payload.session.displays);
        state.session = sessionFrom(payload.session, state.session);
      } else if (state.session) {
        state.session.displayId = targetId;
      }
      setConn('connecting', '正在切换屏幕…');
    } catch (error) {
      if (gen !== state.generation || token !== state.screenToken || state.phase !== 'session') return;
      if (state.session) state.session.displayId = previousId;
      setError('切换屏幕失败：' + describeRemoteError(error));
      // 网络错误时服务端可能已经切过去了；重新读一次状态，避免画面与下拉框长期不一致。
      syncControlFromStatus();
    } finally {
      if (gen === state.generation) {
        state.displayBusy = false;
        state.pendingDisplayId = '';
        render();
      }
    }
  }
  async function disconnectCurrent() {
    if (state.phase !== 'session' || state.leaving) return;
    const gen = state.generation;
    state.leaving = true;
    state.closeAfterLeave = false;
    setError('');
    render();
    releaseAllInput();
    await Promise.race([state.inputChain.catch(() => {}), sleep(400)]);
    if (gen !== state.generation || !els.dialog.open) return;
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    let failure = '';
    let failureCode = '';
    try {
      await apiPost('/leave', {});
    } catch (error) {
      failure = describeRemoteError(error);
      failureCode = error && typeof error.code === 'string' ? error.code : '';
    }
    if (gen !== state.generation || !els.dialog.open) return;
    state.leaving = false;
    if (failure) {
      if (failureCode === 'remote-not-active' || failureCode === 'remote-ended') {
        state.session = null;
        state.request = null;
        state.phase = 'intro';
        state.introKind = 'idle';
        setError('远程会话已结束');
        render();
      } else {
        const previous = state.session;
        startSession(previous || { control: false });
        setError('断开失败：' + failure);
        els.error.textContent = state.error;
        els.error.hidden = !state.error;
      }
      if (state.closeAfterLeave) {
        state.closeAfterLeave = false;
        notify('断开远程控制失败：' + failure, 'error');
        finishCloseDialog();
      }
      return;
    }
    state.session = null;
    state.request = null;
    state.phase = 'intro';
    state.introKind = 'idle';
    resetCanvas();
    els.veil.hidden = true;
    setConn('connecting', '正在连接画面…');
    render();
    if (state.closeAfterLeave) {
      state.closeAfterLeave = false;
      finishCloseDialog();
    }
  }

  async function requestClose() {
    if (!els.dialog.open) return;
    if (state.closing) return;
    if (state.leaving) {
      state.closeAfterLeave = true;
      return;
    }
    state.closing = true;
    const gen = state.generation;
    const active = state.phase === 'session';
    const pending = state.phase === 'waiting' || state.phase === 'requesting';
    if (!active && !pending) {
      finishCloseDialog();
      return;
    }
    clearWaitingTimer();
    if (state.phase === 'waiting') {
      state.waitingBusy = true;
      render();
    }
    if (active) {
      releaseAllInput();
      await Promise.race([state.inputChain.catch(() => {}), sleep(400)]);
      if (gen !== state.generation || !els.dialog.open) return;
    }
    if (state.requestPromise) {
      try { await state.requestPromise; } catch { /* 请求失败也继续尝试取消 */ }
      if (gen !== state.generation || !els.dialog.open) return;
    }
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    try {
      await apiPost('/leave', {});
    } catch (error) {
      notify('断开远程控制时出错：' + describeRemoteError(error), 'error');
    }
    if (gen !== state.generation || !els.dialog.open) return;
    finishCloseDialog();
  }

  function finishCloseDialog() {
    clearWaitingTimer();
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    state.generation += 1;
    state.requestPromise = null;
    state.closing = false;
    state.screenErrorShown = false;
    state.phase = 'closed';
    state.session = null;
    state.request = null;
    state.leaving = false;
    state.waitingBusy = false;
    state.closeAfterLeave = false;
    state.closing = false;
    state.screenErrorShown = false;
    state.error = '';
    state.hasFrame = false;
    state.pointer.visible = false;
    resetCanvas();
    els.veil.hidden = true;
    render();
    if (els.dialog.open) {
      try { els.dialog.close(); } catch { els.dialog.removeAttribute('open'); }
    }
  }

  // ---------- 输入批处理 ----------

  function clearInputQueue() {
    state.pending = [];
    state.pendingMove = null;
    if (state.flushTimer) {
      clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
  }

  function resetInputState() {
    clearInputQueue();
    state.dragging.clear();
    state.heldKeys.clear();
    state.pointer.visible = false;
  }

  function scheduleFlush() {
    if (state.flushTimer) return;
    state.flushTimer = setTimeout(() => {
      state.flushTimer = null;
      flushInput();
    }, FLUSH_MS);
  }

  function enqueueInput(events, immediate) {
    if (!isControl() || !els.dialog.open) return;
    if (!events || !events.length) return;
    if (state.pendingMove) {
      state.pending.push(state.pendingMove);
      state.pendingMove = null;
    }
    for (const evt of events) state.pending.push(evt);
    if (immediate) flushInput();
    else scheduleFlush();
  }

  function queueMove(pt) {
    if (!isControl()) return;
    state.pendingMove = { t: 'm', x: round4(pt.x), y: round4(pt.y) };
    scheduleFlush();
  }

  function flushInput() {
    if (state.flushTimer) {
      clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
    if (!isControl()) {
      state.pending = [];
      state.pendingMove = null;
      return state.inputChain;
    }
    const events = state.pending.splice(0);
    if (state.pendingMove) {
      events.push(state.pendingMove);
      state.pendingMove = null;
    }
    if (!events.length) return state.inputChain;
    // 后端单批最多 64 个事件：超出的部分放回队首，下一批继续。
    if (events.length > 64) {
      state.pending = events.slice(64).concat(state.pending);
      events.length = 64;
      scheduleFlush();
    }
    const token = state.screenToken;
    const batch = events;
    state.inputChain = state.inputChain.then(async () => {
      if (token !== state.screenToken || state.phase !== 'session' || !isControl()) return;
      try {
        await apiPost('/input', { events: batch });
      } catch (error) {
        if (token !== state.screenToken || state.phase !== 'session') return;
        handleInputError(error);
      }
    }).catch((error) => {
      // 保证链永远不会卡在 rejected 状态，后续输入仍可发送。
      console.warn('[lan-chat] 远程输入发送异常：', error);
    });
    return state.inputChain;
  }

  function releaseAllInput() {
    state.heldKeys.clear();
    state.dragging.clear();
    state.pending = [];
    state.pendingMove = null;
    if (state.flushTimer) {
      clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
    state.pointer.visible = false;
    if (!isControl()) return state.inputChain;
    state.pending.push({ t: 'r' });
    flushInput();
    return state.inputChain;
  }

  function handleInputError(error) {
    const code = error && typeof error.code === 'string' ? error.code : '';
    if (code === 'control-not-allowed') {
      downgradeToWatch();
      return;
    }
    if (TERMINAL_INPUT_ERRORS.has(code)) {
      endSessionWithError(describeRemoteError(error));
      return;
    }
    setError(describeRemoteError(error));
    render();
  }

  function modifierFlags(event) {
    const flags = [];
    try {
      if (event.getModifierState('Shift')) flags.push('shift');
      if (event.getModifierState('Control')) flags.push('control');
      if (event.getModifierState('Alt')) flags.push('alt');
      if (event.getModifierState('Meta')) flags.push('meta');
    } catch { /* 忽略不支持 getModifierState 的环境 */ }
    return flags;
  }

  function keyEvent(code, down, flags) {
    const evt = { t: 'k', code, down };
    if (flags && flags.length) evt.flags = flags;
    return evt;
  }

  function pointFromEvent(event) {
    const rect = els.canvas.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const rectAspect = rect.width / rect.height;
    let frameAspect = rectAspect;
    if (state.hasFrame && state.frameAspect > 0) frameAspect = state.frameAspect;
    let dispW = rect.width;
    let dispH = rect.height;
    if (rectAspect > frameAspect) dispW = rect.height * frameAspect;
    else dispH = rect.width / frameAspect;
    const left = rect.left + (rect.width - dispW) / 2;
    const top = rect.top + (rect.height - dispH) / 2;
    const rawX = (event.clientX - left) / dispW;
    const rawY = (event.clientY - top) / dispH;
    const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;
    return { x: clamp01(rawX), y: clamp01(rawY), inside };
  }

  function onPointerDown(event) {
    if (!isControl()) return;
    if (state.dragging.size > 0) return;
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
    if (event.pointerType !== 'mouse' && !event.isPrimary) return;
    const pt = pointFromEvent(event);
    if (!pt || !pt.inside) return;
    event.preventDefault();
    event.stopPropagation();
    try { els.canvas.focus({ preventScroll: true }); } catch { /* 忽略 */ }
    try { els.canvas.setPointerCapture(event.pointerId); } catch { /* 忽略 */ }
    const button = event.pointerType === 'mouse' && event.button === 2 ? 'right' : 'left';
    const clicks = Number.isFinite(event.detail) && event.detail > 0 ? Math.min(3, event.detail) : 1;
    state.dragging.set(event.pointerId, button);
    state.pointer = { x: pt.x, y: pt.y, visible: true };
    enqueueInput([{ t: 'd', b: button, x: round4(pt.x), y: round4(pt.y), n: clicks }], true);
    schedulePointerRedraw();
  }

  function onPointerMove(event) {
    const pt = pointFromEvent(event);
    if (!pt) return;
    const active = state.dragging.has(event.pointerId);
    if (!isControl()) {
      if (pt.inside) {
        if (event.pointerType === 'mouse') {
          state.pointer = { x: pt.x, y: pt.y, visible: true };
          schedulePointerRedraw();
        }
      } else if (event.pointerType === 'mouse' && state.pointer.visible) {
        state.pointer.visible = false;
        schedulePointerRedraw();
      }
      return;
    }
    if (!active && event.pointerType !== 'mouse') return;
    if (!active && !pt.inside) {
      if (state.pointer.visible) {
        state.pointer.visible = false;
        schedulePointerRedraw();
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    state.pointer = { x: pt.x, y: pt.y, visible: true };
    queueMove(pt);
    schedulePointerRedraw();
  }

  function endPointer(event, cancelled) {
    const button = state.dragging.get(event.pointerId);
    if (button == null) return;
    state.dragging.delete(event.pointerId);
    try {
      if (typeof els.canvas.hasPointerCapture === 'function' && els.canvas.hasPointerCapture(event.pointerId)) {
        els.canvas.releasePointerCapture(event.pointerId);
      }
    } catch { /* 忽略 */ }
    const pt = pointFromEvent(event);
    if (pt) state.pointer = { x: pt.x, y: pt.y, visible: true };
    if (!isControl()) {
      state.pointer.visible = false;
      schedulePointerRedraw();
      return;
    }
    if (cancelled) {
      releaseAllInput();
      schedulePointerRedraw();
      return;
    }
    enqueueInput([{ t: 'u', b: button, x: round4(pt ? pt.x : state.pointer.x), y: round4(pt ? pt.y : state.pointer.y) }], true);
    if (event.pointerType !== 'mouse') {
      state.pointer.visible = false;
      schedulePointerRedraw();
    }
  }

  function onPointerUp(event) {
    if (!state.dragging.has(event.pointerId)) return;
    if (isControl()) {
      event.preventDefault();
      event.stopPropagation();
    }
    endPointer(event, false);
  }

  function onPointerCancel(event) {
    if (!state.dragging.has(event.pointerId)) return;
    if (isControl()) {
      event.preventDefault();
      event.stopPropagation();
    }
    endPointer(event, true);
  }

  function onPointerLeave(event) {
    if (state.dragging.has(event.pointerId)) return;
    if (event.pointerType !== 'mouse') return;
    if (!state.pointer.visible) return;
    state.pointer.visible = false;
    schedulePointerRedraw();
  }

  function onWheel(event) {
    if (!isControl()) return;
    const pt = pointFromEvent(event);
    if (!pt || !pt.inside) return;
    event.preventDefault();
    event.stopPropagation();
    state.pointer = { x: pt.x, y: pt.y, visible: true };
    schedulePointerRedraw();
    let dx = Number(event.deltaX) || 0;
    let dy = Number(event.deltaY) || 0;
    if (event.deltaMode === 1) { dx *= 16; dy *= 16; }
    else if (event.deltaMode === 2) { dx *= window.innerWidth || 800; dy *= window.innerHeight || 600; }
    dx = Math.max(-2000, Math.min(2000, dx));
    dy = Math.max(-2000, Math.min(2000, dy));
    enqueueInput([{ t: 'w', x: round4(pt.x), y: round4(pt.y), dx: Math.round(dx), dy: Math.round(dy) }], false);
  }

  function onKeyDown(event) {
    if (!isControl()) return;
    if (event.key === 'Escape' || event.code === 'Escape') return; // 交给 dialog 的统一退出处理
    const code = event.code;
    if (!code) return;
    event.preventDefault();
    event.stopPropagation();
    state.heldKeys.add(code);
    enqueueInput([keyEvent(code, true, modifierFlags(event))], true);
  }

  function onKeyUp(event) {
    if (!isControl()) return;
    if (event.key === 'Escape' || event.code === 'Escape') return;
    const code = event.code;
    if (!code) return;
    event.preventDefault();
    event.stopPropagation();
    if (!state.heldKeys.has(code)) return;
    state.heldKeys.delete(code);
    enqueueInput([keyEvent(code, false, modifierFlags(event))], true);
  }

  function onCanvasBlur() {
    releaseAllInput();
    schedulePointerRedraw();
  }

  function submitText() {
    if (!isControl()) return;
    const value = els.textInput.value;
    if (!value) return;
    enqueueInput([{ t: 'x', text: value }], true);
    els.textInput.value = '';
  }

  function sendKeyButton(code) {
    if (!isControl() || !code) return;
    enqueueInput([keyEvent(code, true, []), keyEvent(code, false, [])], true);
  }

  // ---------- 自动恢复 / 页面生命周期 ----------

  async function resumeIfActive() {
    if (state.autoResumeChecked || state.autoResumeBusy) return;
    if (els.dialog.open) {
      state.autoResumeChecked = true;
      return;
    }
    state.autoResumeBusy = true;
    try {
      const payload = await apiGet('/status');
      state.autoResumeChecked = true;
      if (payload && payload.session && !els.dialog.open) await openRemote();
    } catch {
      // 网络暂时不可用时保持未检查状态，后续进入聊天还可以再试
    } finally {
      state.autoResumeBusy = false;
    }
  }

  function releaseOnPageHide() {
    if (state.phase !== 'session' || !isControl()) return;
    try {
      fetch(BASE + '/input', {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events: [{ t: 'r' }] }),
      }).catch(() => {});
    } catch { /* 忽略页面离开时的清理失败 */ }
  }

  // ---------- 事件装配 ----------

  els.btn.addEventListener('click', () => {
    if (typeof options.canOpen === 'function' && !options.canOpen()) {
      notify('请先加入聊天室，再使用远程控制', 'error');
      return;
    }
    if (els.dialog.open) return;
    openRemote();
  });

  els.close.addEventListener('click', () => { requestClose(); });
  els.request.addEventListener('click', () => { requestControl(); });
  if (els.displaySelect) els.displaySelect.addEventListener('change', () => { switchDisplay(els.displaySelect.value); });
  els.recheck.addEventListener('click', () => { recheck(); });
  els.cancelRequest.addEventListener('click', () => { cancelRequest(); });
  els.disconnect.addEventListener('click', () => { disconnectCurrent(); });

  els.textForm.addEventListener('submit', (event) => {
    event.preventDefault();
    event.stopPropagation();
    submitText();
  });

  for (const button of els.keyButtons) {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      sendKeyButton(button.getAttribute('data-remote-key') || '');
    });
  }

  els.canvas.addEventListener('pointerdown', onPointerDown);
  els.canvas.addEventListener('pointermove', onPointerMove);
  els.canvas.addEventListener('pointerup', onPointerUp);
  els.canvas.addEventListener('pointercancel', onPointerCancel);
  els.canvas.addEventListener('pointerleave', onPointerLeave);
  els.canvas.addEventListener('lostpointercapture', onPointerCancel);
  els.canvas.addEventListener('wheel', onWheel, { passive: false });
  els.canvas.addEventListener('keydown', onKeyDown);
  els.canvas.addEventListener('keyup', onKeyUp);
  els.canvas.addEventListener('blur', onCanvasBlur);
  els.canvas.addEventListener('contextmenu', (event) => {
    if (!els.dialog.open) return;
    event.preventDefault();
    event.stopPropagation();
  });
  els.canvas.addEventListener('dragstart', (event) => event.preventDefault());

  els.dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    requestClose();
  });

  els.dialog.addEventListener('close', () => {
    if (state.phase === 'closed') return;
    // 不是通过我们的关闭流程关闭（例如外部脚本调用 close）：清理状态并尽量取消/断开。
    const hadSession = state.phase === 'session';
    const hadPending = state.phase === 'waiting' || state.phase === 'requesting';
    clearWaitingTimer();
    stopScreenLoop();
    clearInputQueue();
    resetInputState();
    state.generation += 1;
    state.phase = 'closed';
    state.session = null;
    state.request = null;
    state.leaving = false;
    state.waitingBusy = false;
    state.requestPromise = null;
    state.error = '';
    resetCanvas();
    els.veil.hidden = true;
    render();
    if (hadSession) releaseOnPageHide();
    if (hadSession || hadPending) apiPost('/leave', {}).catch(() => {});
  });

  // 对话框内按键不向聊天页冒泡（聊天页在 window 上监听 Escape 等快捷键）。
  els.dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (event.isComposing) {
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      requestClose();
      return;
    }
    event.stopPropagation();
  });
  els.dialog.addEventListener('keyup', (event) => {
    event.stopPropagation();
  });

  // 捕获阶段的 Escape 保证无论焦点在画布、输入框还是按钮，都按「退出远程控制」处理。
  window.addEventListener('keydown', (event) => {
    if (!els.dialog.open) return;
    if (event.key !== 'Escape' && event.code !== 'Escape') return;
    if (event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    requestClose();
  }, true);

  window.addEventListener('keyup', (event) => {
    if (!els.dialog.open) return;
    if (event.key !== 'Escape' && event.code !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
  }, true);

  window.addEventListener('blur', () => {
    if (state.phase !== 'session') return;
    releaseAllInput();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && state.phase === 'session') releaseAllInput();
  });

  window.addEventListener('pagehide', releaseOnPageHide);

  render();

  return {
    resume() { resumeIfActive().catch(() => {}); },
    isOpen() { return els.dialog.open; },
    close() { requestClose(); },
  };
}