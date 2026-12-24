const $ = id => document.getElementById(id);
let recorder = null, chunks = [], currentStream = null;
let db;

function openDB(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('truthscope-local',1);
    req.onupgradeneeded=()=>{const d=req.result; if(!d.objectStoreNames.contains('items')) d.createObjectStore('items',{keyPath:'id',autoIncrement:true});};
    req.onsuccess=()=>{db=req.result;resolve(db)}; req.onerror=()=>reject(req.error);
  });
}
function storeItem(item){
  return new Promise((resolve,reject)=>{const tx=db.transaction('items','readwrite');tx.objectStore('items').add(item);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
}
function getItems(){
  return new Promise((resolve,reject)=>{const tx=db.transaction('items','readonly');const r=tx.objectStore('items').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
}
function clearItems(){
  return new Promise((resolve,reject)=>{const tx=db.transaction('items','readwrite');tx.objectStore('items').clear();tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
}
async function refreshList(){
  const items=await getItems(); const el=$('savedList');
  if(!items.length){el.textContent='Įrašų dar nėra.';return;}
  el.innerHTML='';
  items.slice().reverse().forEach(item=>{
    const div=document.createElement('div');div.className='saved-item';
    const date=new Date(item.createdAt).toLocaleString('lt-LT');
    div.textContent=`${item.kind==='audio'?'Garso įrašas':'Teksto užrašai'} · ${date}`;
    if(item.kind==='audio' && item.blob){const a=document.createElement('audio');a.controls=true;a.src=URL.createObjectURL(item.blob);a.style.display='block';a.style.marginTop='8px';div.appendChild(a);}
    if(item.kind==='text'){const p=document.createElement('p');p.className='muted small';p.textContent=item.text.slice(0,240);div.appendChild(p);}
    el.appendChild(div);
  });
}
$('startBtn').addEventListener('click',async()=>{
  try{
    currentStream=await navigator.mediaDevices.getUserMedia({audio:true});
    chunks=[];
    recorder=new MediaRecorder(currentStream);
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};
    recorder.onstop=async()=>{
      const blob=new Blob(chunks,{type:recorder.mimeType||'audio/webm'});
      await storeItem({kind:'audio',blob,createdAt:Date.now()});
      $('audioPlayback').src=URL.createObjectURL(blob);$('audioPlayback').hidden=false;
      $('recordMessage').textContent='Garso įrašas išsaugotas šiame telefone.';
      currentStream.getTracks().forEach(t=>t.stop());currentStream=null;
      await refreshList();
    };
    recorder.start();$('recordStatus').textContent='Įrašoma';$('startBtn').disabled=true;$('stopBtn').disabled=false;
    $('recordMessage').textContent='Įrašymas vyksta. Baik jį paspausdamas „Baigti“.';
  }catch(err){$('recordMessage').textContent='Nepavyko pasiekti mikrofono. Patikrink leidimus ir ar puslapis atidarytas per HTTPS.';}
});
$('stopBtn').addEventListener('click',()=>{
  if(recorder && recorder.state!=='inactive')recorder.stop();
  $('recordStatus').textContent='Neįrašoma';$('startBtn').disabled=false;$('stopBtn').disabled=true;
});
$('saveTextBtn').addEventListener('click',async()=>{
  const text=$('transcript').value.trim();if(!text){$('saveMessage').textContent='Pirmiausia įrašyk tekstą.';return;}
  await storeItem({kind:'text',text,createdAt:Date.now()});$('saveMessage').textContent='Užrašai išsaugoti šiame telefone.';await refreshList();
});
$('analyzeBtn').addEventListener('click',()=>{
  const lines=$('transcript').value.split(/\n+/).map(s=>s.trim()).filter(Boolean);
  const warnings=[];
  for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++){
    const a=lines[i].toLocaleLowerCase('lt'),b=lines[j].toLocaleLowerCase('lt');
    const overlap=a.split(/\W+/).filter(w=>w.length>4&&b.includes(w));
    if(overlap.length>=2 && ((/nebuvo|neįvyko|ne|niekada/.test(a)) !== (/nebuvo|neįvyko|ne|niekada/.test(b)))){
      warnings.push(`Galimas skirtumas tarp ${i+1} ir ${j+1} eilučių. Patikrink kontekstą: „${lines[i]}“ / „${lines[j]}“`);
    }
  }
  $('analysisResult').textContent=warnings.length?warnings.join('\n\n'):'Automatinė bandomoji patikra nerado aiškaus neatitikimo. Tai nereiškia, kad teiginiai yra teisingi.';
});
$('clearBtn').addEventListener('click',async()=>{
  if(confirm('Ar tikrai ištrinti visus šiame prototipe išsaugotus įrašus?')){await clearItems();$('audioPlayback').hidden=true;$('transcript').value='';await refreshList();}
});
(async()=>{await openDB();await refreshList();if('serviceWorker' in navigator && location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(()=>{});})();
const SpeechAPI = window.SpeechRecognition ||
                  window.webkitSpeechRecognition;

const speechBtn = document.createElement('button');
speechBtn.textContent = 'Pradėti kalbos atpažinimą';
speechBtn.type = 'button';
speechBtn.style.margin = '12px 0';

$('transcript').before(speechBtn);

if (SpeechAPI) {
  const recognition = new SpeechAPI();

  recognition.lang = 'lt-LT';
  recognition.continuous = true;
  recognition.interimResults = true;

  let active = false;
  let previous = '';

  speechBtn.onclick = () => {
    if (active) {
      recognition.stop();
    } else {
      previous = $('transcript').value.trim();
      try {
        recognition.start();
      } catch (e) {
        alert(e.message);
      }
    }
  };

  recognition.onstart = () => {
    active = true;
    speechBtn.textContent = 'Baigti kalbos atpažinimą';
  };

  recognition.onresult = (event) => {
    let text = previous ? previous + '\n' : '';

    for (let i = 0; i < event.results.length; i++) {
      text += event.results[i][0].transcript + ' ';
    }

    $('transcript').value = text;
  };

  recognition.onend = () => {
    active = false;
    speechBtn.textContent = 'Pradėti kalbos atpažinimą';
  };

  recognition.onerror = (event) => {
    alert('Atpažinimo klaida: ' + event.error);
  };
} else {
  speechBtn.disabled = true;
  speechBtn.textContent = 'Naršyklė nepalaiko kalbos atpažinimo';
}
