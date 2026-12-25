// Training Tracker UI — uses parseSession, createState, dispatch, tick, view from engine.js (inlined before this).
(function () {
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };
  const SESSION_KEY = 'training-tracker.session';
  const STATE_KEY = 'training-tracker.state';
  // Keep a session saved under the previous name.
  function takeLegacy(key, legacy) {
    const current = store.get(key);
    const old = store.get(legacy);
    store.del(legacy);
    if (current !== null) return current;
    if (old !== null) store.set(key, old);
    return old;
  }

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
      total += b.durationMs || 0;
      const li = document.createElement('li');
      const desc = blockDesc(b);
      li.innerHTML = '<div><div></div><div class="tag"></div></div><b></b>';
      li.querySelector('div > div').textContent = (i + 1) + '. ' + b.name;
      li.querySelector('.tag').textContent = desc;
      li.querySelector('b').textContent = b.type === 'run' && !b.durationMs ? 'until back' : fmtDur(b.durationMs || 0);
      list.appendChild(li);
    });
    const li = document.createElement('li');
    li.innerHTML = '<span class="tag">Total</span><b></b>';
    li.querySelector('b').textContent = fmtDur(total);
    list.appendChild(li);
  }

  function blockDesc(b) {
    const kind = b.kind || b.type;
    const p = [kind];
    if (b.type === 'reps') {
      p.push(b.exercises.length ? b.exercises.length + ' exercises' : 'free');
      if (b.kind === 'max') p.push('start ' + b.start + ' · +' + b.step + '/set');
      if (b.amrap && b.ladder) p.push('ladder ' + b.ladder.join('-'));
    } else if (b.type === 'timed') {
      const n = b.exercises.reduce((t, e) => t + (e.kind === 'exercise' ? 1 : e.kind === 'reps' ? e.items.length : 0), 0);
      p.push(n + ' exercises');
      if (b.workMs != null) p.push(b.workMs / 1000 + 's/' + (b.restMs || 0) / 1000 + 's');
      if (b.kind === 'tabata' && b.tabataRounds) p.push(b.tabataRounds + ' intervals');
      if (b.exercises.some((e) => e.kind === 'reps')) p.push('timed + reps');
      if (b.exercises.some((e) => e.kind === 'run')) p.push('run');
    } else if (b.type === 'run') {
      p.push(b.label);
    } else {
      p.push(b.stations.length + ' groups · switch every ' + fmtDur(b.switchMs));
      p.push(b.mode === 'timed' ? b.workMs / 1000 + 's/' + b.restMs / 1000 + 's' : 'reps');
    }
    if (b.rounds) p.push(b.rounds + ' rounds');
    if (b.section) p.push(b.section.sectionName + ' ' + b.section.sectionPass + '/' + b.section.sectionRepeat);
    return p.join(' · ');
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
    if (fromFile) { store.set(SESSION_KEY, text); store.del(STATE_KEY); }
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
  // Output chain: compressor + makeup gain, so cues are as loud as the phone speaker allows without clipping.
  let out = null;
  function output() {
    if (!out) {
      const comp = audio.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 6; comp.ratio.value = 12;
      comp.attack.value = 0.002; comp.release.value = 0.1;
      const makeup = audio.createGain(); makeup.gain.value = 2.5;
      comp.connect(makeup).connect(audio.destination);
      out = comp;
    }
    return out;
  }
  // loud: square wave, full level, held (switch / end cues). Otherwise a softer countdown tick.
  function beep(freq, dur, when, loud) {
    if (!audio) return;
    try {
      const t = audio.currentTime + (when || 0);
      const o = audio.createOscillator(), g = audio.createGain();
      const peak = loud ? 1 : 0.6;
      o.frequency.value = freq; o.type = loud ? 'square' : 'triangle';
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
      g.gain.setValueAtTime(peak, t + dur * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(output());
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
  function save() { if (state) store.set(STATE_KEY, JSON.stringify(state)); }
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
          beep(1760, .3, 0, true); beep(1760, .3, .4, true); beep(2350, .8, .8, true); buzz([300, 120, 300, 120, 500]);
        } else if ((v.step && v.step.kind === 'rest') || (v.groups && v.groups.phase === 'rest')) {
          beep(1320, .6, 0, true); buzz(250);
        } else if (v.step || v.groups) {
          beep(2350, .25, 0, true); beep(2350, .45, .3, true); buzz([200, 80, 200]);
        }
      }
      lastChange = v.changeId;
      lastBeepSec = null;
    }
    let left = null;
    if (v.status === 'running' && v.step && v.step.remainingMs !== undefined && v.step.durationMs >= 3000) left = v.step.remainingMs;
    if (v.status === 'running' && v.groups) left = v.groups.phase ? v.groups.phaseRemainingMs : v.groups.switchRemainingMs;
    if (left !== null) {
      const sec = Math.ceil(left / 1000);
      if (sec >= 1 && sec <= 3 && sec !== lastBeepSec) { lastBeepSec = sec; beep(1760, .15); buzz(60); }
    }
  }

  function secs(ms) { return fmtDur(ms); }

  function previewSummary(b) {
    const kind = b.kind || b.type;
    const parts = [];
    if (b.type === 'run') {
      parts.push('run until back');
      if (b.durationMs) parts.push('est. ' + fmtDur(b.durationMs));
    } else {
      parts.push(fmtDur(b.durationMs));
    }
    parts.push(kind);
    if (b.type === 'reps') {
      if (b.kind === 'max') parts.push('start ' + b.start + ' · +' + b.step + ' each set');
      else if (b.amrap) parts.push(b.ladder ? 'ladder ' + b.ladder.join('-') : 'tap Round done');
      else parts.push(b.rounds ? b.rounds + ' rounds' : 'reps');
    } else if (b.type === 'groups') {
      parts.push('switch every ' + fmtDur(b.switchMs));
      if (b.mode === 'timed') parts.push('work ' + secs(b.workMs) + (b.restMs ? ' · rest ' + secs(b.restMs) : ''));
    } else if (b.type === 'timed') {
      if (b.workMs) parts.push('work ' + secs(b.workMs));
      if (b.restMs) parts.push('rest ' + secs(b.restMs));
      if (b.kind === 'tabata' && b.tabataRounds) parts.push(b.tabataRounds + ' intervals');
      const round = b.exercises.reduce((t, e) => t + (e.kind === 'run' ? 0 : e.workMs + e.restMs), 0);
      if (b.rounds) parts.push(b.rounds + ' rounds');
      else if (b.exercises.some((e) => e.kind === 'run')) parts.push('repeat until time is up');
      else if (b.kind !== 'tabata' && round > 0) parts.push('≈ ' + Math.round(b.durationMs / round * 10) / 10 + ' rounds');
    }
    if (b.section) parts.push(b.section.sectionName + ' · pass ' + b.section.sectionPass + '/' + b.section.sectionRepeat);
    return parts.join(' · ');
  }

  function li2(list, left, right, cls) {
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span></span>';
    li.firstChild.textContent = left;
    li.lastChild.textContent = right || '';
    if (cls) li.className = cls;
    list.appendChild(li);
    return li;
  }
  const repsText = (e) => (e.reps !== undefined ? '× ' + e.reps : '');

  function renderGroupsList(b, list, assignments) {
    // assignments: from view while running; in preview, derive the first rotation.
    const rows = assignments || b.groupNames.map((group, i) => ({
      group, station: b.stations[i].name, exercises: b.stations[i].exercises, exercise: null,
      nextStation: null,
    }));
    rows.forEach((a) => {
      const li = document.createElement('li');
      li.className = 'grp';
      li.innerHTML = '<div class="ghead"><b></b><span></span></div><div class="gnow"></div><div class="gex"></div><div class="gnext"></div>';
      li.querySelector('b').textContent = a.group;
      li.querySelector('.ghead span').textContent = '→ ' + a.station;
      li.querySelector('.gnow').textContent = a.exercise || '';
      li.querySelector('.gex').textContent = a.exercises.map((e) => e.name + (e.reps !== undefined ? ' ×' + e.reps : '')).join(' · ');
      li.querySelector('.gnext').textContent = a.nextStation ? 'Then → ' + a.nextStation : '';
      list.appendChild(li);
    });
  }

  function renderPreview(b, list) {
    list.innerHTML = '';
    if (b.type === 'groups') {
      renderGroupsList(b, list, null);
    } else if (b.type === 'run') {
      li2(list, 'Run: ' + b.label, 'until back');
    } else {
      (b.exercises || []).forEach((e) => {
        if (b.type === 'reps') {
          let right = repsText(e);
          if (e.ladder) right = e.ladder.join('-');
          else if (b.amrap && b.ladder) right = (right ? right + ' · ' : '') + 'ladder';
          li2(list, e.name, right);
        } else if (e.kind === 'run') li2(list, 'Run: ' + e.label, 'until back');
        else if (e.kind === 'reps') {
          e.items.forEach((it) => li2(list, it.name, repsText(it), 'sub'));
          li2(list, '↳ reps above', '≈ ' + secs(e.workMs) + (e.restMs ? ' + ' + secs(e.restMs) + ' rest' : ''), 'subtotal');
        } else {
          let t = secs(e.workMs);
          if (e.restMs !== b.restMs || !b.workMs) t += e.restMs ? ' + ' + secs(e.restMs) + ' rest' : '';
          li2(list, e.name, t);
        }
      });
    }
    list.classList.toggle('hidden', !list.children.length);
  }

  function composeNotes(b, v) {
    const bits = [];
    const notes = (b && b.notes) || (v && v.notes);
    if (notes) bits.push(notes);
    const src = b || v || {};
    if (src.equipment) bits.push('Equipment: ' + src.equipment);
    if (src.partner) bits.push('Partner: ' + src.partner);
    if (src.weatherAlt) bits.push('Weather alt: ' + src.weatherAlt);
    if (v && v.maxInfo) bits.push('Max: start ' + v.maxInfo.start + ' · +' + v.maxInfo.step + ' each set');
    if (v && v.amrap && v.amrap.ladderReps != null) bits.push('This round: ×' + v.amrap.ladderReps);
    return bits.length ? bits.join('\n') : null;
  }

  function showNotes(text) {
    $('notes').textContent = text || '';
    $('notes').classList.toggle('hidden', !text);
  }

  function sectionTag(section) {
    if (!section) return '';
    let t = section.sectionName;
    if (section.sectionRepeat > 1) t += ' · ' + section.sectionPass + '/' + section.sectionRepeat;
    return t;
  }

  function render() {
    if (!state) return;
    const now = Date.now();
    const s2 = tick(state, now);
    if (s2 !== state) { state = s2; save(); }
    const v = view(state, now);
    cues(v);

    const run = $('run');
    const active = v.status === 'running' || v.status === 'paused';
    let kindClass = '';
    if (v.step) kindClass = v.step.kind === 'run' ? 'runstep' : v.step.kind === 'rest' ? 'rest' : 'work';
    else if (v.groups) kindClass = v.groups.phase === 'rest' ? 'rest' : 'work';
    else if (v.blockType === 'reps' && active) kindClass = 'work';
    else if (v.blockType === 'run' && active) kindClass = 'runstep';
    run.className = kindClass;
    showNotes(null);

    $('elapsed').textContent = fmt(v.sessionElapsedMs, true);
    const sec = sectionTag(v.section);
    $('blockCounter').textContent = 'Block ' + (v.blockIndex + 1) + '/' + v.blockCount + (sec ? ' · ' + sec : '');
    $('blockName').textContent = v.blockName;
    if (v.blockType === 'run' && !v.blockDurationMs) {
      $('blockRemaining').textContent = fmt(v.sessionElapsedMs, true);
      $('blockProgress').style.width = '0%';
    } else {
      $('blockRemaining').textContent = fmt(v.blockRemainingMs);
      $('blockProgress').style.width = (v.blockDurationMs ? 100 * (1 - v.blockRemainingMs / v.blockDurationMs) : 0) + '%';
    }

    const kind = $('kind'), name = $('stepName'), time = $('stepTime'), reps = $('repList'), next = $('next');
    reps.classList.add('hidden');
    time.classList.remove('small');
    time.classList.remove('hidden');
    let primary = '', showPause = false, showRound = false;

    if (v.status === 'finished') {
      kind.textContent = 'Finished';
      name.textContent = 'Well done!';
      time.textContent = fmt(v.sessionElapsedMs, true);
      next.textContent = 'Total session time';
      primary = 'Back to session';
      $('blockRemaining').textContent = '';
    } else if (v.upcoming) {
      const b = v.upcoming, idx = v.status === 'ready' ? 0 : v.blockIndex + 1;
      const usec = sectionTag(b.section);
      $('blockCounter').textContent = 'Block ' + (idx + 1) + '/' + v.blockCount + (usec ? ' · ' + usec : '');
      $('blockName').textContent = b.name;
      $('blockRemaining').textContent = b.type === 'run' && !b.durationMs ? 'until back' : fmt(b.durationMs || 0);
      $('blockProgress').style.width = '0%';
      kind.textContent = (v.status === 'ready' ? 'Coming up' : 'Block done · Coming up') + ' · ' + (b.kind || b.type);
      name.textContent = b.name;
      time.classList.add('hidden');
      renderPreview(b, reps);
      showNotes(composeNotes(b, null));
      next.textContent = previewSummary(b);
      primary = 'Start ' + b.name;
    } else {
      const paused = v.status === 'paused';
      const roundTag = v.step && v.step.rounds ? ' · Round ' + v.step.round + '/' + v.step.rounds : '';
      const bk = v.blockKind || v.blockType;
      if (v.blockType === 'reps') {
        let label = bk.toUpperCase();
        if (v.amrap) label = 'AMRAP · Rounds ' + v.amrap.rounds;
        else if (v.maxInfo) label = 'MAX · +' + v.maxInfo.step;
        else if (v.rounds) label = v.rounds + ' rounds';
        kind.textContent = (paused ? 'Paused · ' : '') + label;
        name.textContent = '';
        time.textContent = fmt(v.blockRemainingMs);
        time.classList.add('small');
        reps.innerHTML = '';
        v.exercises.forEach((e, i) => {
          let right = repsText(e);
          if (v.amrap) {
            const n = v.amrap.exerciseReps && v.amrap.exerciseReps[i];
            if (n != null) right = '× ' + n;
            else if (v.amrap.ladderReps != null) right = '×' + v.amrap.ladderReps;
          }
          li2(reps, e.name, right);
        });
        reps.classList.toggle('hidden', !v.exercises.length);
        showNotes(composeNotes(null, v));
        next.textContent = v.next ? 'Then: ' + v.next : (v.amrap ? 'Tap Round done after each round' : '');
        primary = paused ? 'Resume' : 'Pause';
        showRound = !paused && !!v.amrap;
      } else if (v.groups) {
        const g = v.groups, timedG = g.mode === 'timed';
        kind.textContent = (paused ? 'Paused · ' : '') + (timedG ? (g.phase === 'work' ? 'Work' : 'Rest') : 'Groups') +
          ' · Rotation ' + g.rotation + '/' + g.rotationCount;
        name.textContent = '';
        time.textContent = fmt(timedG ? g.phaseRemainingMs : g.switchRemainingMs);
        time.classList.add('small');
        reps.innerHTML = '';
        renderGroupsList(null, reps, g.assignments);
        reps.classList.remove('hidden');
        showNotes(v.notes);
        next.textContent = g.rotation < g.rotationCount ? 'Switch in ' + fmt(g.switchRemainingMs) : 'Last rotation';
        primary = paused ? 'Resume' : 'Pause';
      } else if (v.step && v.step.kind === 'reps') {
        kind.textContent = (paused ? 'Paused · ' : '') + 'Reps' + roundTag;
        name.textContent = '';
        time.textContent = fmt(v.step.remainingMs);
        time.classList.add('small');
        reps.innerHTML = '';
        v.step.items.forEach((e) => li2(reps, e.name, repsText(e)));
        reps.classList.remove('hidden');
        next.textContent = v.next ? 'Next: ' + v.next : 'Last one!';
        primary = paused ? 'Resume' : 'Pause';
      } else if (v.step && v.step.kind === 'run') {
        kind.textContent = (paused ? 'Paused · ' : '') + 'Run' + roundTag;
        name.textContent = v.step.name;
        time.textContent = fmt(v.step.runElapsedMs, true);
        time.classList.toggle('hidden', !v.step.runStarted);
        next.textContent = (v.step.runStarted ? '' : 'Tap Start run when you leave · ') + (v.next ? 'Then: ' + v.next : (v.blockType === 'run' ? '' : 'Last one!'));
        primary = paused ? 'Resume' : (v.step.runStarted ? "I'm back" : 'Start run');
        showPause = !paused;
      } else if (v.step) {
        let label = (v.step.kind === 'work' ? 'Work' : 'Rest');
        if (bk === 'tabata' && v.step.tabataIndex) label = 'Tabata ' + label + ' · ' + v.step.tabataIndex + '/' + v.step.tabataTotal;
        else if (bk === 'emom') label = 'EMOM · ' + label;
        else if (bk === 'hiit') label = 'HIIT · ' + label;
        kind.textContent = (paused ? 'Paused · ' : '') + label + roundTag;
        name.textContent = v.step.name;
        time.textContent = fmt(v.step.remainingMs);
        next.textContent = v.next ? 'Next: ' + v.next : 'Last one!';
        primary = paused ? 'Resume' : 'Pause';
      }
    }
    const soundOff = !audio || audio.state !== 'running';
    $('soundHint').classList.toggle('hidden', !soundOff || v.status === 'finished');
    $('primary').textContent = primary;
    $('pauseBtn').classList.toggle('hidden', !showPause);
    $('roundBtn').classList.toggle('hidden', !showRound);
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
  $('roundBtn').addEventListener('click', () => act('roundDone'));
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
    store.del(STATE_KEY);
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
  const saved = takeLegacy(SESSION_KEY, 'moov.session');
  if (saved) loadText(saved, false);
  const savedState = takeLegacy(STATE_KEY, 'moov.state');
  if (session && savedState) {
    try {
      const st = JSON.parse(savedState);
      if (st && st.session && JSON.stringify(st.session) === JSON.stringify(session)) {
        state = st;
        lastChange = view(state, Date.now()).changeId; // no beep burst on restore
        showRun(true);
        render();
      }
    } catch (e) { store.del(STATE_KEY); }
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
