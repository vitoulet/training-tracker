// Moov UI — uses parseSession, createState, dispatch, tick, view from engine.js (inlined before this).
(function () {
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };

  let session = null;   // parsed session
  let state = null;     // engine state while a session is in progress
  let lastChange = -1, lastBeepSec = null;

  // ---------- formatting ----------
  function fmt(ms, up) {
    const total = Math.max(0, up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
    const m = Math.floor(total / 60), s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }
  function fmtDur(ms) {
    const s = Math.round(ms / 1000);
    if (s < 60) return s + ' s';
    return (s % 60) ? fmt(ms, true) + ' min' : (s / 60) + ' min';
  }

  // ---------- load screen ----------
  function showSession() {
    $('sessionCard').classList.toggle('hidden', !session);
    $('startBtn').classList.toggle('hidden', !session);
    $('pickLabel').textContent = session ? 'Load another' : 'Load session';
    if (!session) return;
    $('sessionName').textContent = session.name;
    const list = $('blockList');
    list.innerHTML = '';
    let total = 0;
    session.blocks.forEach((b, i) => {
      total += b.durationMs;
      const li = document.createElement('li');
      const desc = b.type === 'reps'
        ? b.exercises.length + ' exercises · reps'
        : b.exercises.filter((e) => e.kind === 'exercise').length + ' exercises' +
          (b.workMs ? ' · ' + b.workMs / 1000 + 's/' + b.restMs / 1000 + 's' : '') +
          (b.exercises.some((e) => e.kind === 'run') ? ' · run' : '');
      li.innerHTML = '<div><div></div><div class="tag"></div></div><b></b>';
      li.querySelector('div > div').textContent = (i + 1) + '. ' + b.name;
      li.querySelector('.tag').textContent = desc;
      li.querySelector('b').textContent = fmtDur(b.durationMs);
      list.appendChild(li);
    });
    const li = document.createElement('li');
    li.innerHTML = '<span class="tag">Total</span><b></b>';
    li.querySelector('b').textContent = fmtDur(total);
    list.appendChild(li);
  }

  function loadText(text, fromFile) {
    const r = parseSession(text);
    const err = $('loadError');
    if (!r.ok) {
      err.textContent = 'Could not load session — ' + r.error;
      err.classList.remove('hidden');
      return false;
    }
    err.classList.add('hidden');
    session = r.session;
    if (fromFile) { store.set('moov.session', text); store.del('moov.state'); }
    showSession();
    return true;
  }

  $('file').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => loadText(String(reader.result), true);
    reader.onerror = () => { $('loadError').textContent = 'Could not read the file.'; $('loadError').classList.remove('hidden'); };
    reader.readAsText(f);
    e.target.value = '';
  });

  // ---------- sound / vibration ----------
  let audio = null;
  function unlockAudio() {
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
    } catch (e) {}
  }
  function beep(freq, dur, when) {
    if (!audio) return;
    try {
      const t = audio.currentTime + (when || 0);
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = freq; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(audio.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }
  function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} }

  // ---------- wake lock ----------
  let wakeLock = null, wakePending = false, wakeBlocked = false, wantAwake = false;
  async function keepAwake(on) {
    wantAwake = on;
    if (wakePending) return;
    if (on && !wakeLock && !wakeBlocked && 'wakeLock' in navigator && document.visibilityState === 'visible') {
      wakePending = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
        wakeLock = lock;
      } catch (e) {
        wakeBlocked = true; // e.g. battery saver: retry on next visibility change, not every render
      } finally {
        wakePending = false;
      }
      if (!wantAwake) keepAwake(false); // session ended while the request was pending
    } else if (!on && wakeLock) {
      const w = wakeLock; wakeLock = null;
      try { await w.release(); } catch (e) {}
    }
  }

  // ---------- session run ----------
  function save() { if (state) store.set('moov.state', JSON.stringify(state)); }
  function act(type) {
    unlockAudio();
    state = dispatch(state, { type }, Date.now());
    save();
    render();
  }

  function showRun(on) {
    $('load').classList.toggle('hidden', on);
    $('run').classList.toggle('hidden', !on);
  }

  function cues(v) {
    if (v.changeId !== lastChange) {
      if (lastChange !== -1) {
        if (v.status === 'blockDone' || v.status === 'finished') {
          beep(880, .25); beep(880, .25, .35); beep(1320, .5, .7); buzz([300, 120, 300, 120, 500]);
        } else if (v.step && v.step.kind === 'rest') {
          beep(660, .45); buzz(250);
        } else if (v.step) {
          beep(1320, .45); buzz([200, 80, 200]);
        }
      }
      lastChange = v.changeId;
      lastBeepSec = null;
    }
    if (v.status === 'running' && v.step && v.step.remainingMs !== undefined) {
      const sec = Math.ceil(v.step.remainingMs / 1000);
      if (sec >= 1 && sec <= 3 && sec !== lastBeepSec && v.step.durationMs >= 3000) {
        lastBeepSec = sec; beep(880, .12); buzz(60);
      }
    }
  }

  function secs(ms) { return fmtDur(ms); }

  function previewSummary(b) {
    const parts = [fmtDur(b.durationMs)];
    if (b.type === 'reps') {
      parts.push('reps');
    } else {
      if (b.workMs) parts.push('work ' + secs(b.workMs));
      if (b.restMs) parts.push('rest ' + secs(b.restMs));
      const timed = b.exercises.filter((e) => e.kind === 'exercise');
      const round = timed.reduce((t, e) => t + e.workMs + e.restMs, 0);
      if (b.exercises.some((e) => e.kind === 'run')) parts.push('repeat until time is up');
      else if (round > 0) parts.push('≈ ' + Math.round(b.durationMs / round * 10) / 10 + ' rounds');
    }
    return parts.join(' · ');
  }

  function renderPreview(b, list) {
    list.innerHTML = '';
    b.exercises.forEach((e) => {
      const li = document.createElement('li');
      li.innerHTML = '<span></span><span></span>';
      if (b.type === 'reps') {
        li.firstChild.textContent = e.name;
        li.lastChild.textContent = e.reps !== undefined ? '× ' + e.reps : '';
      } else if (e.kind === 'run') {
        li.firstChild.textContent = '🏃 Run: ' + e.label;
        li.lastChild.textContent = 'until back';
      } else {
        li.firstChild.textContent = e.name;
        let t = secs(e.workMs);
        if (e.restMs !== b.restMs || !b.workMs) t += e.restMs ? ' + ' + secs(e.restMs) + ' rest' : '';
        li.lastChild.textContent = t;
      }
      list.appendChild(li);
    });
    list.classList.remove('hidden');
  }

  function render() {
    if (!state) return;
    const now = Date.now();
    const s2 = tick(state, now);
    if (s2 !== state) { state = s2; save(); }
    const v = view(state, now);
    cues(v);

    const run = $('run');
    const kindClass = v.step ? (v.step.kind === 'run' ? 'runstep' : v.step.kind) : (v.blockType === 'reps' && (v.status === 'running' || v.status === 'paused') ? 'work' : '');
    run.className = kindClass;

    $('elapsed').textContent = fmt(v.sessionElapsedMs, true);
    $('blockCounter').textContent = 'Block ' + (v.blockIndex + 1) + '/' + v.blockCount;
    $('blockName').textContent = v.blockName;
    $('blockRemaining').textContent = fmt(v.blockRemainingMs);
    $('blockProgress').style.width = (100 * (1 - v.blockRemainingMs / v.blockDurationMs)) + '%';

    const kind = $('kind'), name = $('stepName'), time = $('stepTime'), reps = $('repList'), next = $('next');
    reps.classList.add('hidden');
    time.classList.remove('small');
    time.classList.remove('hidden');
    let primary = '', showPause = false;

    if (v.status === 'finished') {
      kind.textContent = 'Finished';
      name.textContent = 'Well done!';
      time.textContent = fmt(v.sessionElapsedMs, true);
      next.textContent = 'Total session time';
      primary = 'Back to session';
      $('blockRemaining').textContent = '';
    } else if (v.upcoming) {
      const b = v.upcoming, idx = v.status === 'ready' ? 0 : v.blockIndex + 1;
      $('blockCounter').textContent = 'Block ' + (idx + 1) + '/' + v.blockCount;
      $('blockName').textContent = b.name;
      $('blockRemaining').textContent = fmt(b.durationMs);
      $('blockProgress').style.width = '0%';
      kind.textContent = v.status === 'ready' ? 'Coming up' : 'Block done · Coming up';
      name.textContent = b.name;
      time.classList.add('hidden');
      renderPreview(b, reps);
      next.textContent = previewSummary(b);
      primary = 'Start ' + b.name;
    } else {
      const paused = v.status === 'paused';
      if (v.blockType === 'reps') {
        kind.textContent = paused ? 'Paused' : 'Reps';
        name.textContent = '';
        time.textContent = fmt(v.blockRemainingMs);
        time.classList.add('small');
        reps.innerHTML = '';
        v.exercises.forEach((e) => {
          const li = document.createElement('li');
          li.innerHTML = '<span></span><span></span>';
          li.firstChild.textContent = e.name;
          li.lastChild.textContent = e.reps !== undefined ? '× ' + e.reps : '';
          reps.appendChild(li);
        });
        reps.classList.remove('hidden');
        next.textContent = v.next ? 'Then: ' + v.next : '';
        primary = paused ? 'Resume' : 'Pause';
      } else if (v.step.kind === 'run') {
        kind.textContent = paused ? 'Paused · Run' : 'Run';
        name.textContent = v.step.name;
        time.textContent = fmt(v.step.runElapsedMs, true);
        time.classList.toggle('hidden', !v.step.runStarted);
        next.textContent = (v.step.runStarted ? '' : 'Tap Start run when you leave · ') + 'Then: ' + v.next;
        primary = paused ? 'Resume' : (v.step.runStarted ? "I'm back" : 'Start run');
        showPause = !paused;
      } else {
        kind.textContent = (paused ? 'Paused · ' : '') + (v.step.kind === 'work' ? 'Work' : 'Rest');
        name.textContent = v.step.name;
        time.textContent = fmt(v.step.remainingMs);
        next.textContent = 'Next: ' + v.next;
        primary = paused ? 'Resume' : 'Pause';
      }
    }
    const soundOff = !audio || audio.state !== 'running';
    $('soundHint').classList.toggle('hidden', !soundOff || v.status === 'finished');
    $('primary').textContent = primary;
    $('pauseBtn').classList.toggle('hidden', !showPause);
    $('skipBtn').classList.toggle('hidden', !(v.status === 'running' || v.status === 'paused'));
    keepAwake(v.status !== 'finished');
  }

  $('primary').addEventListener('click', () => {
    const v = view(tick(state, Date.now()), Date.now());
    if (v.status === 'finished') return endSession();
    if (v.status === 'running' && v.step && v.step.kind === 'run') return act(v.step.runStarted ? 'runBack' : 'runStart');
    if (v.status === 'running') return act('pause');
    act('start');
  });
  $('pauseBtn').addEventListener('click', () => act('pause'));
  // Two-tap confirmation (native confirm() is blocked in some web views / installed apps).
  function armable(btn, label, armedLabel, run) {
    let timer = null;
    const disarm = () => { clearTimeout(timer); timer = null; btn.textContent = label; btn.classList.remove('armed'); };
    btn.addEventListener('click', () => {
      if (timer) { disarm(); run(); return; }
      btn.textContent = armedLabel; btn.classList.add('armed');
      timer = setTimeout(disarm, 3000);
    });
    return disarm;
  }
  const disarmSkip = armable($('skipBtn'), 'Skip block', 'Tap to skip', () => act('skipBlock'));
  const disarmEnd = armable($('endBtn'), 'End', 'Tap to end', () => endSession());

  $('startBtn').addEventListener('click', () => {
    unlockAudio();
    state = createState(session); // shows the first block's preview; its Start begins the session
    lastChange = -1;
    save();
    showRun(true);
    render();
  });

  function endSession() {
    disarmSkip(); disarmEnd();
    state = null;
    store.del('moov.state');
    keepAwake(false);
    showRun(false);
    showSession();
  }

  // ---------- loop ----------
  setInterval(() => { if (state) render(); }, 200);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      wakeBlocked = false;
      try { audio && audio.state === 'suspended' && audio.resume(); } catch (e) {}
      if (state) render();
    }
  });
  // Any tap unlocks sound (needed after Android reloads a discarded tab mid-session).
  document.addEventListener('pointerdown', () => { unlockAudio(); setTimeout(render, 50); }, true);

  // ---------- boot ----------
  const saved = store.get('moov.session');
  if (saved) loadText(saved, false);
  const savedState = store.get('moov.state');
  if (session && savedState) {
    try {
      const st = JSON.parse(savedState);
      if (st && st.session && JSON.stringify(st.session) === JSON.stringify(session)) {
        state = st;
        lastChange = view(state, Date.now()).changeId; // no beep burst on restore
        showRun(true);
        render();
      }
    } catch (e) { store.del('moov.state'); }
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
