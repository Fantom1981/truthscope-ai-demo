const $ = id => document.getElementById(id);

let db;
let recorder = null;
let currentStream = null;
let chunks = [];
let recognition = null;
let recording = false;
let speechActive = false;
let speechPending = false;
let speechAllowed = true;
let startedAt = 0;
let finalText = '';
let interimText = '';
let restartTimer = null;
let playbackURL = null;
let speechEndResolve = null;

const SpeechAPI = window.SpeechRecognition ||
                  window.webkitSpeechRecognition;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('truthscope-local', 1);

    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('items')) {
        d.createObjectStore('items', {
          keyPath: 'id',
          autoIncrement: true
        });
      }
    };

    req.onsuccess = () => {
      db = req.result;
      resolve(db);
    };

    req.onerror = () => reject(req.error);
  });
}

function storeItem(item) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    tx.objectStore('items').add(item);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function getItems() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readonly');
    const req = tx.objectStore('items').getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function clearItems() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    tx.objectStore('items').clear();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function formatDuration(ms) {
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;

  return [h, m, s]
    .map(n => String(n).padStart(2, '0'))
    .join(':');
}

async function refreshList() {
  const items = await getItems();
  const el = $('savedList');

  el.querySelectorAll('audio').forEach(a => {
    URL.revokeObjectURL(a.src);
  });

  el.innerHTML = '';

  if (!items.length) {
    el.textContent = 'Įrašų dar nėra.';
    return;
  }

  items.slice().reverse().forEach(item => {
    const div = document.createElement('div');
    div.className = 'saved-item';

    const date = new Date(item.createdAt)
      .toLocaleString('lt-LT');

    let title = 'Teksto užrašai';

    if (item.kind === 'audio') {
      title = 'Garso įrašas';
    }

    if (item.kind === 'conversation') {
      title = 'Pokalbis';
    }

    div.textContent = title + ' · ' + date;

    if (typeof item.duration === 'number') {
      const duration = document.createElement('p');
      duration.textContent =
        'Trukmė: ' + formatDuration(item.duration);
      div.appendChild(duration);
    }

    if (item.blob) {
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.src = URL.createObjectURL(item.blob);
      audio.style.display = 'block';
      audio.style.marginTop = '8px';
      div.appendChild(audio);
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
      loadBtn.disabled = recording;

      loadBtn.onclick = () => {
        if (recording) return;
        $('transcript').value = item.text;
        $('transcript').scrollIntoView({
          behavior: 'smooth'
        });
      };

      div.appendChild(loadBtn);
    }

    el.appendChild(div);
  });
}

function updateTranscript() {
  $('transcript').value =
    (finalText + ' ' + interimText).trim();
}

function startSpeech() {
  if (!recognition || !recording ||
      !speechAllowed || speechActive ||
      speechPending) return;

  try {
    speechPending = true;
    recognition.start();
  } catch (err) {
    speechPending = false;
    $('recordMessage').textContent =
      'Nepavyko paleisti kalbos atpažinimo.';
  }
}

if (SpeechAPI) {
  recognition = new SpeechAPI();

  recognition.lang = 'lt-LT';
  recognition.continuous = true;
  recognition.interimResults = true;

  recognition.onstart = () => {
    speechPending = false;
    speechActive = true;

    if (!recording) {
      recognition.stop();
      return;
    }

    $('recordMessage').textContent =
      'Įrašomas garsas ir atpažįstama kalba.';
  };

  recognition.onresult = event => {
    interimText = '';

    for (let i = event.resultIndex;
         i < event.results.length; i++) {

      const text = event.results[i][0].transcript;

      if (event.results[i].isFinal) {
        finalText += text.trim() + ' ';
      } else {
        interimText += text;
      }
    }

    updateTranscript();
  };

  recognition.onend = () => {
    speechActive = false;
    speechPending = false;

    if (interimText.trim()) {
      finalText += interimText.trim() + ' ';
      interimText = '';
      updateTranscript();
    }

    if (speechEndResolve) {
      speechEndResolve();
      speechEndResolve = null;
    }

    if (recording && speechAllowed) {
      restartTimer = setTimeout(startSpeech, 500);
    }
  };

  recognition.onerror = event => {
    if (event.error === 'aborted') return;

    if (event.error === 'no-speech') return;

    speechAllowed = false;

    $('recordMessage').textContent =
      'Kalbos atpažinimo klaida: ' +
      event.error +
      '. Garso įrašymas tęsiamas.';
  };
}

function stopSpeech() {
  clearTimeout(restartTimer);

  if (!recognition ||
      (!speechActive && !speechPending)) {
    return Promise.resolve();
  }

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      speechEndResolve = null;

      try {
        recognition.abort();
      } catch (err) {}

      resolve();
    }, 3000);

    speechEndResolve = () => {
      clearTimeout(timer);
      resolve();
    };

    try {
      recognition.stop();
    } catch (err) {
      clearTimeout(timer);
      speechEndResolve = null;
      resolve();
    }
  });
}

function resetButtons() {
  $('recordStatus').textContent = 'Neįrašoma';
  $('startBtn').disabled = false;
  $('stopBtn').disabled = true;
  $('saveTextBtn').disabled = false;
  $('clearBtn').disabled = false;
  $('transcript').readOnly = false;
}

$('startBtn').textContent = 'Pradėti pokalbį';
$('stopBtn').textContent = 'Baigti pokalbį';

$('startBtn').addEventListener('click', async () => {
  if (recording) return;

  if ($('transcript').value.trim()) {
    if (!confirm(
      'Pradėti naują pokalbį ir išvalyti dabartinį teksto lauką?'
    )) return;
  }

  $('startBtn').disabled = true;
  $('clearBtn').disabled = true;
  $('saveTextBtn').disabled = true;

  try {
    currentStream =
      await navigator.mediaDevices.getUserMedia({
        audio: true
      });

    chunks = [];
    finalText = '';
    interimText = '';
    speechAllowed = true;

    $('transcript').value = '';
    $('transcript').readOnly = true;

    recorder = new MediaRecorder(currentStream);

    recorder.ondataavailable = event => {
      if (event.data.size) {
        chunks.push(event.data);
      }
    };

    recorder.start();

    startedAt = Date.now();
    recording = true;

    $('recordStatus').textContent = 'Įrašoma';
    $('stopBtn').disabled = false;

    $('recordMessage').textContent =
      'Pokalbio įrašymas pradėtas.';

    if (recognition) {
      startSpeech();
    } else {
      $('recordMessage').textContent =
        'Įrašomas garsas. Kalbos atpažinimas nepalaikomas.';
    }

  } catch (err) {
    recording = false;

    if (currentStream) {
      currentStream.getTracks()
        .forEach(t => t.stop());
      currentStream = null;
    }

    resetButtons();

    $('recordMessage').textContent =
      'Nepavyko pradėti įrašymo: ' + err.message;
  }
});

$('stopBtn').addEventListener('click', async () => {
  if (!recording) return;

  recording = false;

  const duration = Date.now() - startedAt;

  $('stopBtn').disabled = true;
  $('recordStatus').textContent = 'Baigiama';

  $('recordMessage').textContent =
    'Baigiamas ir išsaugomas pokalbis...';

  try {
    const audioPromise = new Promise((resolve, reject) => {
      if (!recorder) {
        reject(new Error('Nėra garso įrašo.'));
        return;
      }

      const makeBlob = () => new Blob(chunks, {
        type: recorder.mimeType || 'audio/webm'
      });

      if (recorder.state === 'inactive') {
        resolve(makeBlob());
        return;
      }

      recorder.onstop = () => resolve(makeBlob());
      recorder.onerror = e => reject(
        e.error || new Error('Garso įrašymo klaida.')
      );

      recorder.stop();
    });

    const [blob] = await Promise.all([
      audioPromise,
      stopSpeech()
    ]);

    const text = $('transcript').value.trim();

    await storeItem({
      kind: 'conversation',
      blob: blob,
      text: text,
      createdAt: startedAt,
      duration: duration
    });

    if (playbackURL) {
      URL.revokeObjectURL(playbackURL);
    }

    playbackURL = URL.createObjectURL(blob);

    $('audioPlayback').src = playbackURL;
    $('audioPlayback').hidden = false;

    $('recordMessage').textContent =
      'Pokalbis išsaugotas kartu su tekstu.';

    await refreshList();

  } catch (err) {
    $('recordMessage').textContent =
      'Išsaugojimo klaida: ' + err.message;
  } finally {
    if (currentStream) {
      currentStream.getTracks()
        .forEach(t => t.stop());
      currentStream = null;
    }

    recorder = null;
    resetButtons();
  }
});

$('saveTextBtn').addEventListener('click', async () => {
  if (recording) return;

  const text = $('transcript').value.trim();

  if (!text) {
    $('saveMessage').textContent =
      'Pirmiausia įrašyk tekstą.';
    return;
  }

  try {
    await storeItem({
      kind: 'text',
      text: text,
      createdAt: Date.now()
    });

    $('saveMessage').textContent =
      'Užrašai išsaugoti šiame įrenginyje.';

    await refreshList();

  } catch (err) {
    $('saveMessage').textContent =
      'Nepavyko išsaugoti teksto.';
  }
});

$('analyzeBtn').addEventListener('click', () => {
  const lines = $('transcript').value
    .split(/\n+|(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean);

  const warnings = [];

  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {

      const a = lines[i].toLocaleLowerCase('lt');
      const b = lines[j].toLocaleLowerCase('lt');

      const overlap = a.split(/[^\p{L}]+/u)
        .filter(w => w.length > 4 && b.includes(w));

      const negation =
        /(^|\s)(ne[\p{L}]*|niekada)(?=\s|$|[.,!?])/u;

      if (overlap.length >= 2 &&
          negation.test(a) !== negation.test(b)) {

        warnings.push(
          'Galimas neatitikimas tarp teiginių: ' +
          '„' + lines[i] + '“ / ' +
          '„' + lines[j] + '“'
        );
      }
    }
  }

  $('analysisResult').textContent = warnings.length
    ? warnings.join('\n\n')
    : 'Bandomoji patikra nerado aiškaus neatitikimo. ' +
      'Tai neįrodo, kad teiginiai yra teisingi.';
});

$('clearBtn').addEventListener('click', async () => {
  if (recording) return;

  if (confirm(
    'Ar tikrai ištrinti visus išsaugotus įrašus?'
  )) {
    await clearItems();

    $('audioPlayback').hidden = true;
    $('audioPlayback').removeAttribute('src');

    if (playbackURL) {
      URL.revokeObjectURL(playbackURL);
      playbackURL = null;
    }

    $('transcript').value = '';

    await refreshList();
  }
});

(async () => {
  $('startBtn').disabled = true;

  try {
    await openDB();
    await refreshList();
    resetButtons();

    if ('serviceWorker' in navigator &&
        location.protocol.startsWith('http')) {

      navigator.serviceWorker
        .register('./sw.js')
        .catch(() => {});
    }

  } catch (err) {
    $('recordMessage').textContent =
      'Nepavyko atidaryti įrašų saugyklos.';
  }
})();

/* TruthScope AI v0.3.0 - Live analysis */

const livePanel = document.createElement('div');
livePanel.style.padding = '14px';
livePanel.style.margin = '12px 0';
livePanel.style.border = '1px solid #64748b';
livePanel.style.borderRadius = '12px';

const liveTitle = document.createElement('h3');
liveTitle.textContent = 'Analizė realiuoju laiku';

const liveStatus = document.createElement('p');
liveStatus.textContent = 'Laukiama pokalbio...';

const liveWarnings = document.createElement('div');

livePanel.appendChild(liveTitle);
livePanel.appendChild(liveStatus);
livePanel.appendChild(liveWarnings);

$('transcript').after(livePanel);

let liveSession = 0;
let liveAlerts = new Set();

function normalizeLive(text) {
  return text.toLocaleLowerCase('lt-LT')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function liveWords(text) {
  return normalizeLive(text)
    .split(' ')
    .filter(w => w.length >= 4);
}

function liveNegation(text) {
  return /(^|\s)(nebuvo|neturiu|neturėjau|nedariau|nepadariau|nemačiau|negirdėjau|nežinau|niekada|ne)(\s|$)/u
    .test(normalizeLive(text));
}

function liveNumbers(text) {
  return text.match(/\d+(?:[.,]\d+)?/g) || [];
}

function liveDays(text) {
  return normalizeLive(text).match(
    /pirmadien\p{L}*|antradien\p{L}*|trečiadien\p{L}*|ketvirtadien\p{L}*|penktadien\p{L}*|šeštadien\p{L}*|sekmadien\p{L}*/gu
  ) || [];
}

function addLiveWarning(type, a, b) {
  const key = type + normalizeLive(a) + normalizeLive(b);

  if (liveAlerts.has(key)) return;

  liveAlerts.add(key);

  const warning = document.createElement('div');

  warning.style.borderLeft = '4px solid #f59e0b';
  warning.style.padding = '10px';
  warning.style.marginTop = '10px';
  warning.style.whiteSpace = 'pre-wrap';

  warning.textContent =
    '⚠ ' + type + '\n\n' +
    'Ankstesnis teiginys: ' + a + '\n' +
    'Vėlesnis teiginys: ' + b + '\n\n' +
    'Reikia patikrinti kontekstą.';

  liveWarnings.prepend(warning);

  if (navigator.vibrate) {
    navigator.vibrate([150, 100, 150]);
  }
}

function analyzeLiveConversation() {
  if (!recording) return;

  if (liveSession !== startedAt) {
    liveSession = startedAt;
    liveAlerts.clear();
    liveWarnings.innerHTML = '';
  }

  const statements = finalText
    .split(/[.!?;\n]+/)
    .map(s => s.trim())
    .filter(s => s.length >= 15);

  const recent = statements.slice(-100);

  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {

      const a = recent[i];
      const b = recent[j];

      const wordsA = new Set(liveWords(a));
      const wordsB = new Set(liveWords(b));

      const common = [...wordsA]
        .filter(w => wordsB.has(w));

      if (common.length < 2) continue;

      const similarity = common.length /
        Math.max(wordsA.size, wordsB.size);

      if (similarity < 0.4) continue;

      if (liveNegation(a) !== liveNegation(b)) {
        addLiveWarning(
          'Galimas teiginio pasikeitimas',
          a, b
        );
      }

      const numbersA = liveNumbers(a);
      const numbersB = liveNumbers(b);

      if (numbersA.length && numbersB.length &&
          numbersA.join('|') !== numbersB.join('|')) {
        addLiveWarning(
          'Galimas skaičių neatitikimas',
          a, b
        );
      }

      const daysA = liveDays(a)
        .map(w => w.split('dien')[0]);

      const daysB = liveDays(b)
        .map(w => w.split('dien')[0]);

      if (daysA.length && daysB.length &&
          daysA.join('|') !== daysB.join('|')) {
        addLiveWarning(
          'Galimas laiko neatitikimas',
          a, b
        );
      }
    }
  }

  liveStatus.textContent =
    'Analizuojama realiuoju laiku | ' +
    'Teiginiai: ' + statements.length +
    ' | Perspėjimai: ' + liveAlerts.size;
}

setInterval(() => {
  if (recording) {
    analyzeLiveConversation();
  } else if (liveSession) {
    liveStatus.textContent =
      'Analizė baigta | Perspėjimai: ' +
      liveAlerts.size;
  }
}, 2000);
