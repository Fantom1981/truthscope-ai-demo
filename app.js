/* TruthScope AI v0.3.0-beta.12 — kalbos atpažinimo atkūrimas */
'use strict';

const $ = id => document.getElementById(id);
const VERSION = 'v0.3.0-beta.12';
const SpeechAPI = window.SpeechRecognition || window.webkitSpeechRecognition;

let db = null;
let session = null;
let busy = true;
let playbackURL = null;
let listURLs = [];

const transcript = $('transcript');
const startBtn = $('startBtn');
const stopBtn = $('stopBtn');
const message = $('recordMessage');

// Nekeisti duomenų bazės pavadinimo, versijos ar saugyklos.
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('truthscope-local', 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('items')) {
        req.result.createObjectStore('items', {
          keyPath: 'id', autoIncrement: true
        });
      }
    };
    req.onsuccess = () => { db = req.result; resolve(db); };
    req.onerror = () => reject(req.error);
  });
}

function dbRequest(mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', mode);
    const req = action(tx.objectStore('items'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error || req.error);
    tx.onabort = () => reject(tx.error || new Error('Saugyklos operacija nutraukta'));
  });
}

const storeItem = item => dbRequest('readwrite', store => store.add(item));
const getItems = () => dbRequest('readonly', store => store.getAll());
const clearItems = () => dbRequest('readwrite', store => store.clear());

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

async function refreshList() {
  const items = await getItems();
  const el = $('savedList');
  listURLs.forEach(url => URL.revokeObjectURL(url));
  listURLs = [];
  el.textContent = '';
  if (!items.length) {
    el.textContent = 'Įrašų dar nėra.';
    return;
  }
  for (const item of items.slice().reverse()) {
    const div = document.createElement('div');
    div.className = 'saved-item';
    const title = item.kind === 'audio' ? 'Garso įrašas'
      : item.kind === 'conversation' ? 'Pokalbis' : 'Teksto užrašai';
    div.textContent = title + ' · ' + new Date(item.createdAt).toLocaleString('lt-LT');

    if (typeof item.duration === 'number') {
      const p = document.createElement('p');
      p.textContent = 'Trukmė: ' + formatDuration(item.duration);
      div.appendChild(p);
    }

    if (item.blob && item.blob.size > 0) {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.src = URL.createObjectURL(item.blob);
      listURLs.push(audio.src);
      audio.style.display = 'block';
      audio.style.marginTop = '8px';
      div.appendChild(audio);
    }

    if (item.kind === 'conversation' && item.mode === 'both' &&
        item.audioDelayMs > 0) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = 'Garso įrašymas prasidėjo po '
        + (item.audioDelayMs / 1000).toFixed(1) + ' sek. nuo pokalbio pradžios.';
      div.appendChild(p);
    }

    if (item.text) {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.style.whiteSpace = 'pre-wrap';
      p.textContent = item.text;
      div.appendChild(p);
      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.textContent = 'Atidaryti tekstą';
      loadBtn.disabled = busy || !!session;
      loadBtn.onclick = () => {
        if (busy || session) return;
        transcript.value = item.text;
        transcript.scrollIntoView({ behavior: 'smooth' });
      };
      div.appendChild(loadBtn);
    } else if (item.kind === 'conversation') {
      const p = document.createElement('p');
      p.className = 'muted small';
      p.textContent = 'Transkripcijos nėra.';
      div.appendChild(p);
    }
    el.appendChild(div);
  }
}

// Versija ir režimai matomi ekrane — užtenka atnaujinti programą.
const controls = document.createElement('div');
controls.style.cssText = 'margin:12px 0;padding:12px;border:1px solid #64748b;border-radius:12px';
const version = document.createElement('p');
version.textContent = 'TruthScope AI ' + VERSION;
version.style.fontWeight = 'bold';
const modeLabel = document.createElement('label');
modeLabel.textContent = 'Pokalbio režimas';
modeLabel.htmlFor = 'truthscopeMode';
const modeSelect = document.createElement('select');
modeSelect.id = 'truthscopeMode';
modeSelect.style.cssText = 'display:block;width:100%;margin:8px 0;padding:10px;font-size:16px;border-radius:8px';
[
  ['both', 'Garsas ir tekstas (bandomasis)'],
  ['text', 'Tik tekstas (tiesioginė transkripcija)'],
  ['audio', 'Tik garso įrašymas']
].forEach(([value, name]) => {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = name;
  modeSelect.appendChild(option);
});
modeSelect.value = SpeechAPI ? 'both' : 'audio';

const modeInfo = document.createElement('p');
modeInfo.className = 'muted small';
const speechStatus = document.createElement('p');
speechStatus.setAttribute('role', 'status');
speechStatus.textContent = 'Kalbos atpažinimas: neaktyvus.';
const audioStatus = document.createElement('p');
audioStatus.setAttribute('role', 'status');
audioStatus.textContent = 'Garso įrašymas: neaktyvus.';
const privacy = document.createElement('p');
privacy.className = 'muted small';
privacy.textContent = 'Kalbos atpažinimas gali siųsti garsą naršyklės paslaugai internetu. '
  + 'Įrašai saugomi šio įrenginio naršyklėje. Įrašyk tik informavęs dalyvius ir gavęs jų sutikimą.';
controls.append(version, modeLabel, modeSelect, modeInfo, speechStatus, audioStatus, privacy);
startBtn.before(controls);

const details = document.createElement('details');
details.open = true;
details.style.cssText = 'margin:12px 0;padding:12px;border:1px solid #64748b;border-radius:12px';
const summary = document.createElement('summary');
summary.textContent = 'Kalbos diagnostika';
const debug = document.createElement('pre');
debug.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;font-size:12px';
details.append(summary, debug);
transcript.before(details);
let logLines = ['Pasiruošta · ' + VERSION];

function log(text) {
  logLines.push(new Date().toLocaleTimeString('lt-LT') + ' | ' + text);
  logLines = logLines.slice(-45);
  debug.textContent = logLines.join('\n');
  debug.scrollTop = debug.scrollHeight;
}
debug.textContent = logLines.join('\n');

function describeMode() {
  modeInfo.textContent = modeSelect.value === 'both'
    ? 'Pirmiausia pasakyk „bandymas“. Kai pasirodys pranešimas „Garsas įrašomas“, pradėk tikrą pokalbį. '
      + 'Iki tol garsas neįrašomas. Jei tekstas dingsta, rinkis režimą „Tik tekstas“.'
    : modeSelect.value === 'text'
      ? 'Kalbos atpažinimas veiks vienas. Tekstas išsaugomas automatiškai; garso failas nekuriamas.'
      : 'Įrašomas tik garsas. Automatinė transkripcija nevykdoma.';
  if (!SpeechAPI) modeInfo.textContent += ' Šioje naršyklėje kalbos atpažinimas nepalaikomas.';
}
modeSelect.addEventListener('change', describeMode);
describeMode();

function updateButtons() {
  const locked = busy || !!session;
  startBtn.disabled = locked;
  stopBtn.disabled = !session || session.ending;
  modeSelect.disabled = locked;
  $('saveTextBtn').disabled = locked;
  $('clearBtn').disabled = locked;
  transcript.readOnly = !!session;
  $('savedList').querySelectorAll('button').forEach(b => { b.disabled = locked; });
  $('recordStatus').textContent = session
    ? (session.ending ? 'Baigiama' : 'Pokalbis vyksta')
    : 'Neįrašoma';
}
startBtn.textContent = 'Pradėti pokalbį';
stopBtn.textContent = 'Baigti pokalbį';
updateButtons();

const isCurrent = s => session === s;
const isRunning = s => isCurrent(s) && !s.ending;

function renderTranscript(s) {
  if (!isCurrent(s)) return;
  transcript.value = [
    ...s.completed,
    ...s.cycleFinal,
    s.interim
  ].filter(Boolean).join('\n').trim();
}

function commitCycle(s) {
  s.completed.push(...s.cycleFinal);
  if (s.interim.trim()) {
    s.completed.push('[Nepatvirtinta transkripcija] ' + s.interim.trim());
  }
  s.cycleFinal = [];
  s.interim = '';
  renderTranscript(s);
}

function releaseStream(s) {
  if (s.stream) {
    s.stream.getTracks().forEach(t => t.stop());
    s.stream = null;
  }
}

async function beginAudio(s) {
  if (!isRunning(s) || s.audioRequested) return;
  s.audioRequested = true;
  audioStatus.textContent = 'Garsas: prašoma mikrofono prieigos.';
  log('Prašoma garso įrašymo srauto');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (!isRunning(s)) {
      stream.getTracks().forEach(t => t.stop());
      return;
    }
    s.stream = stream;
    const rec = new MediaRecorder(stream);
    s.recorder = rec;
    rec.ondataavailable = e => {
      if (e.data && e.data.size) s.chunks.push(e.data);
    };
    s.audioDone = new Promise(resolve => {
      s.resolveAudio = resolve;
      rec.onstop = () => {
        releaseStream(s);
        resolve();
      };
      rec.onerror = e => {
        s.audioError = e.error?.message || 'Garso įrašymo klaida';
        if (isCurrent(s)) {
          audioStatus.textContent = 'Garsas: ' + s.audioError;
          log(s.audioError);
        }
        try {
          if (rec.state !== 'inactive') rec.stop();
        } catch (_) {
          releaseStream(s);
          resolve();
        }
      };
    });
    rec.start(1000);
    s.audioStartedAt = Date.now();
    audioStatus.textContent = 'Garsas įrašomas.';
    log('MediaRecorder paleistas');
    message.textContent = s.mode === 'both'
      ? 'Garsas įrašomas. Stebėk, ar ir toliau atsiranda tekstas.'
      : 'Garso įrašymas vyksta.';
  } catch (e) {
    if (stream) stream.getTracks().forEach(t => t.stop());
    releaseStream(s);
    if (s.resolveAudio) s.resolveAudio();
    s.audioError = e.message || String(e);
    if (!isCurrent(s)) return;
    audioStatus.textContent = 'Garsas: paleisti nepavyko.';
    log('Garso klaida: ' + s.audioError);
    message.textContent = s.mode === 'both'
      ? 'Garso įrašyti nepavyko. Kalbos atpažinimas tęsiamas.'
      : 'Garso įrašymas nepaleistas. Baik pokalbį ir patikrink leidimus.';
  }
}

function startSpeech(s) {
  if (!isRunning(s) || !s.speechAllowed || s.recognition) return;
  if (!SpeechAPI) {
    speechStatus.textContent = 'Kalbos atpažinimas nepalaikomas.';
    return;
  }

  let rec;
  try {
    rec = new SpeechAPI();
    rec.lang = 'lt-LT';
    // Tas pats nustatymas, su kuriuo pavyko atskiras kalbos bandymas.
    rec.continuous = false;
    rec.interimResults = true;
  } catch (e) {
    s.speechAllowed = false;
    speechStatus.textContent = 'Kalbos atpažinimas nepaleistas.';
    log(e.message || String(e));
    return;
  }

  s.recognition = rec;
  s.cycleFinal = [];
  s.interim = '';
  let cycleHadResult = false;
  let ended = false;
  let completedResolve;
  s.speechDone = new Promise(resolve => { completedResolve = resolve; });

  function belongs() {
    return isCurrent(s) && s.recognition === rec && !ended;
  }
  function finish() {
    if (ended) return;
    ended = true;
    if (isCurrent(s) && s.recognition === rec) {
      commitCycle(s);
      s.recognition = null;
      if (cycleHadResult) s.emptyCycles = 0;
      else s.emptyCycles++;
      log('end');
      if (isRunning(s) && s.speechAllowed) {
        if (s.mode === 'both' && s.audioStartedAt && s.emptyCycles >= 2) {
          speechStatus.textContent = 'Kalbos atpažinimas: kartojasi tušti rezultatai. '
            + 'Tai gali būti tyla arba mikrofono konfliktas. Jei tekstas neatsiranda, '
            + 'baik pokalbį ir pasirink „Tik tekstas“.';
        } else {
          speechStatus.textContent = 'Kalbos atpažinimas: laukiama naujos frazės.';
        }
        s.restartTimer = setTimeout(() => startSpeech(s),
          cycleHadResult ? 300 : Math.min(3000, 500 * s.emptyCycles));
      }
    }
    completedResolve();
  }

  s.finishSpeech = finish;
  rec.onstart = () => {
    if (!belongs()) return;
    log('start');
    speechStatus.textContent = 'Kalbos atpažinimas paleistas. Kalbėk lietuviškai.';
  };
  rec.onaudiostart = () => { if (belongs()) log('audiostart'); };
  rec.onsoundstart = () => { if (belongs()) log('soundstart'); };
  rec.onspeechstart = () => { if (belongs()) log('speechstart'); };
  rec.onspeechend = () => { if (belongs()) log('speechend'); };
  rec.onsoundend = () => { if (belongs()) log('soundend'); };
  rec.onaudioend = () => { if (belongs()) log('audioend'); };

  rec.onresult = e => {
    if (!belongs()) return;
    // Perskaityti visą šio atpažinimo ciklo rezultatą be pasikartojimų.
    const finals = [];
    const interim = [];
    for (let i = 0; i < e.results.length; i++) {
      const text = e.results[i][0].transcript.trim();
      if (!text) continue;
      (e.results[i].isFinal ? finals : interim).push(text);
    }
    s.cycleFinal = finals;
    s.interim = interim.join(' ');
    renderTranscript(s);
    if (!finals.length && !s.interim) return;
    cycleHadResult = true;
    s.emptyCycles = 0;
    speechStatus.textContent = 'Kalbos atpažinimas: gaunamas tekstas.';
    log('result · ' + finals.length + ' galut. · ' + interim.length + ' tarp.');
    // Svarbiausias pakeitimas: nemėginti atidaryti MediaRecorder mikrofono,
    // kol kalbos atpažinimas jau negavo pirmo netuščio rezultato.
    if (s.mode === 'both' && !s.audioRequested && isRunning(s)) {
      beginAudio(s);
    }
  };

  rec.onnomatch = () => {
    if (!belongs()) return;
    log('nomatch');
    speechStatus.textContent = 'Kalbos atpažinimas: frazė neatpažinta.';
  };
  rec.onerror = e => {
    if (!belongs()) return;
    log('error | ' + e.error);
    if (s.ending) return;
    speechStatus.textContent = 'Kalbos atpažinimas: ' + e.error;
    if (e.error !== 'no-speech' && e.error !== 'aborted') {
      s.speechAllowed = false;
      message.textContent = 'Kalbos atpažinimo klaida. '
        + 'Jei garsas įrašomas, jį galėsi išsaugoti.';
    }
  };
  rec.onend = finish;

  try {
    rec.start(); // Pirmas kvietimas įvyksta tiesiai po vartotojo paspaudimo.
    log('SpeechRecognition.start()');
  } catch (e) {
    s.speechAllowed = false;
    speechStatus.textContent = 'Kalbos atpažinimas nepaleistas: ' + e.message;
    log('start klaida: ' + e.message);
    finish();
  }
}

function waitWithTimeout(promise, ms, timeoutAction) {
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      if (timeoutAction) timeoutAction();
      resolve();
    }, ms);
    Promise.resolve(promise).then(() => {
      clearTimeout(timer);
      resolve();
    }, () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function stopSpeech(s) {
  clearTimeout(s.restartTimer);
  const rec = s.recognition;
  if (!rec) return;
  try { rec.stop(); } catch (_) {}
  await waitWithTimeout(s.speechDone, 3000, () => {
    try { rec.abort(); } catch (_) {}
    if (s.finishSpeech) s.finishSpeech();
  });
}

async function stopAudio(s) {
  const rec = s.recorder;
  if (!rec) {
    releaseStream(s);
    return;
  }
  if (rec.state !== 'inactive') {
    try { rec.stop(); }
    catch (e) {
      s.audioError = e.message;
      if (s.resolveAudio) s.resolveAudio();
    }
  }
  if (s.audioDone) {
    await waitWithTimeout(s.audioDone, 3500, () => {
      s.audioError = 'Garso įrašymo užbaigimo laikas viršytas';
    });
  }
  releaseStream(s);
}

startBtn.addEventListener('click', () => {
  if (busy || session) return;
  const mode = modeSelect.value;
  if (mode !== 'audio' && !SpeechAPI) {
    message.textContent = 'Naršyklė nepalaiko kalbos atpažinimo. Rinkis „Tik garso įrašymas“.';
    return;
  }
  if (transcript.value.trim() && !confirm(
    'Pradėti naują pokalbį ir išvalyti dabartinį teksto lauką? '
    + 'Anksčiau išsaugoti įrašai liks.'
  )) return;

  const s = {
    mode,
    startedAt: Date.now(),
    ending: false,
    speechAllowed: mode !== 'audio',
    completed: [],
    cycleFinal: [],
    interim: '',
    chunks: [],
    emptyCycles: 0,
    audioRequested: false,
    audioStartedAt: 0,
    stream: null,
    recorder: null,
    recognition: null,
    restartTimer: null
  };
  session = s;
  transcript.value = '';
  logLines = [];
  log('Naujas pokalbis · ' + mode);
  updateButtons();

  speechStatus.textContent = mode === 'audio'
    ? 'Kalbos atpažinimas: išjungtas.'
    : 'Kalbos atpažinimas: paleidžiamas.';
  audioStatus.textContent = mode === 'both'
    ? 'Garsas: laukiama pirmo atpažinto teksto.'
    : mode === 'audio' ? 'Garsas: paleidžiamas.' : 'Garsas: išjungtas.';
  message.textContent = mode === 'both'
    ? 'Pasakyk „bandymas“, tada palauk, kol prasidės garso įrašymas.'
    : mode === 'text' ? 'Pradėk kalbėti.' : 'Paleidžiamas garso įrašymas.';

  if (mode === 'audio') beginAudio(s);
  else startSpeech(s);
});

stopBtn.addEventListener('click', async () => {
  const s = session;
  if (!s || s.ending) return;
  s.ending = true;
  const duration = Date.now() - s.startedAt;
  updateButtons();
  message.textContent = 'Baigiamas pokalbis...';
  try {
    await Promise.all([stopSpeech(s), stopAudio(s)]);
    const text = transcript.value.trim();
    const blob = s.chunks.length ? new Blob(s.chunks, {
      type: s.recorder?.mimeType || 'audio/webm'
    }) : null;

    if (!text && !blob?.size) {
      message.textContent = 'Neįrašytas nei garsas, nei tekstas. Pokalbis neišsaugotas.';
      return;
    }

    const item = {
      kind: 'conversation',
      createdAt: s.startedAt,
      duration,
      mode: s.mode,
      text
    };
    if (blob?.size) {
      item.blob = blob;
      item.audioDelayMs = Math.max(0, s.audioStartedAt - s.startedAt);
    }
    if (s.audioError) item.audioError = s.audioError;
    await storeItem(item);

    if (playbackURL) URL.revokeObjectURL(playbackURL);
    playbackURL = null;
    $('audioPlayback').removeAttribute('src');
    $('audioPlayback').hidden = true;
    if (blob?.size) {
      playbackURL = URL.createObjectURL(blob);
      $('audioPlayback').src = playbackURL;
      $('audioPlayback').hidden = false;
    }

    message.textContent = blob?.size && text
      ? 'Pokalbis išsaugotas: garsas ir tekstas.'
      : blob?.size
        ? 'Išsaugotas tik garsas. Transkripcijos nėra.'
        : 'Išsaugotas tik tekstas. Garso įrašo nėra.';
    if (s.audioError) message.textContent += ' Garso įrašas gali būti nepilnas.';
    log('Išsaugota · tekstas: ' + text.length + ' ženklų · garsas: ' + (blob?.size || 0) + ' baitų');
    try { await refreshList(); }
    catch (e) { log('Istorijos atnaujinimo klaida: ' + e.message); }
  } catch (e) {
    message.textContent = 'Nepavyko išsaugoti pokalbio: ' + (e.message || e);
    log(message.textContent);
  } finally {
    releaseStream(s);
    session = null;
    speechStatus.textContent = 'Kalbos atpažinimas: baigtas.';
    audioStatus.textContent = 'Garso įrašymas: baigtas.';
    updateButtons();
  }
});

$('saveTextBtn').addEventListener('click', async () => {
  if (busy || session) return;
  const text = transcript.value.trim();
  if (!text) {
    $('saveMessage').textContent = 'Pirmiausia įrašyk tekstą.';
    return;
  }
  busy = true;
  updateButtons();
  try {
    await storeItem({ kind: 'text', text, createdAt: Date.now() });
    $('saveMessage').textContent = 'Užrašai išsaugoti šiame įrenginyje.';
    await refreshList();
  } catch (e) {
    $('saveMessage').textContent = 'Nepavyko atnaujinti saugyklos: ' + e.message;
  } finally {
    busy = false;
    updateButtons();
  }
});

// Ankstesnė bandomoji patikra — ne DI ir ne melo nustatymas.
$('analyzeBtn').addEventListener('click', () => {
  const lines = transcript.value.split(/\n+|(?<=[.!?])\s+/)
    .map(s => s.trim()).filter(Boolean);
  const recent = lines.slice(-150);
  const warnings = [];
  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i].toLocaleLowerCase('lt');
      const b = recent[j].toLocaleLowerCase('lt');
      const overlap = a.split(/[^\p{L}]+/u).filter(w => w.length > 4 && b.includes(w));
      const negation = /(^|\s)(ne[\p{L}]*|niekada)(?=\s|$|[.,!?])/u;
      if (overlap.length >= 2 && negation.test(a) !== negation.test(b)) {
        warnings.push('Galimas neatitikimas: „' + recent[i] + '“ / „' + recent[j] + '“');
      }
    }
  }
  $('analysisResult').textContent = (warnings.length
    ? warnings.slice(0, 30).join('\n\n')
    : 'Bandomoji patikra nerado aiškaus neatitikimo.')
    + '\nTai neįrodo melo ar teiginių teisingumo.';
});

$('clearBtn').addEventListener('click', async () => {
  if (busy || session || !confirm('Ar tikrai ištrinti visus išsaugotus įrašus?')) return;
  busy = true;
  updateButtons();
  try {
    await clearItems();
    if (playbackURL) URL.revokeObjectURL(playbackURL);
    playbackURL = null;
    $('audioPlayback').hidden = true;
    $('audioPlayback').removeAttribute('src');
    transcript.value = '';
    await refreshList();
    message.textContent = 'Vietiniai įrašai ištrinti.';
  } catch (e) {
    message.textContent = 'Nepavyko išvalyti saugyklos: ' + e.message;
  } finally {
    busy = false;
    updateButtons();
  }
});

(async () => {
  try {
    await openDB();
    await refreshList();
    busy = false;
    updateButtons();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  } catch (e) {
    message.textContent = 'Nepavyko atidaryti įrašų saugyklos: ' + e.message;
    log(message.textContent);
  }
})();
