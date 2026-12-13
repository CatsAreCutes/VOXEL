const $ = s => document.querySelector(s);
const state = { recorder: null, chunks: [], stream: null, busy: false };
const titles = { chat:"Talk to VOXEL", live:"Live voice", brain:"Brain & learning", memories:"Memories", recordings:"No recordings" };
function showTab(tab) {
  document.querySelectorAll(".nav-button").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  document.querySelectorAll(".page").forEach(p => p.classList.toggle("active", p.id === "page-" + tab));
  $("#page-title").textContent = titles[tab];
  if (tab === "memories") loadMemories();
  if (tab === "recordings") loadRecordings();
}
document.querySelectorAll(".nav-button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
function addMessage(role, text) {
  const row = document.createElement("div"); row.className = "message " + role;
  const avatar = document.createElement("div"); avatar.className = "avatar"; avatar.textContent = role === "user" ? "Y" : "V";
  const bubble = document.createElement("div"); bubble.className = "bubble";
  const label = document.createElement("b"); label.textContent = role === "user" ? "YOU" : "VOXEL";
  const p = document.createElement("p"); p.textContent = text;
  bubble.append(label, p); row.append(avatar, bubble); $("#chat-window").append(row); $("#chat-window").scrollTop = $("#chat-window").scrollHeight;
}
async function api(url, options={}) {
  const r = await fetch(url, options); const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "Request failed."); return data;
}
function speak(text) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = 0.88; utterance.pitch = 0.9; utterance.volume = 1;
  speechSynthesis.speak(utterance);
}
async function sendChat(text, speakReply=false) {
  if (state.busy) return;
  state.busy = true;
  try {
    const data = await api("/api/chat", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:text})});
    addMessage("voxel", data.reply);
    if (speakReply) speak(data.reply);
    if (data.learnedMemory) $("#footer-status").textContent = "A new memory was saved.";
  } catch(e) { addMessage("voxel", "I couldn't reach my brain: " + e.message); }
  finally { state.busy = false; }
}
$("#chat-form").addEventListener("submit", async e => {
  e.preventDefault(); const input=$("#chat-input"); const text=input.value.trim(); if(!text)return;
  input.value=""; addMessage("user",text); await sendChat(text);
});
let audioContext=null, analyser=null, micStream=null, listenTimer=null;
let lastVoiceAt=0, lastFeatureAt=0, userIsSpeaking=false, voxelIsSpeaking=false;
let activeLessonVowel=null, activeLessonConsonant=null;
let vowelModels={}, consonantModels={}, segmentFeatures=[], segmentBusy=false, activeStage="vowels";
const VOWELS=["A","E","I","O","U"];
const CONSONANTS=["M","S","F","L","R"];
const CONSONANT_EXAMPLES={M:"mmm (as in moon)",S:"sss (as in sun)",F:"fff (as in fish)",L:"lll (as in leaf)",R:"rrr (as in red)"};

function extractVowelFeatures() {
  const spectrum=new Float32Array(analyser.frequencyBinCount);
  analyser.getFloatFrequencyData(spectrum);
  const rate=audioContext.sampleRate, fftSize=analyser.fftSize;
  const bands=18, low=180, high=4200, features=[];
  for(let band=0;band<bands;band++){
    const from=low*Math.pow(high/low,band/bands);
    const to=low*Math.pow(high/low,(band+1)/bands);
    let energy=0;
    for(let i=1;i<spectrum.length;i++){
      const hz=i*rate/fftSize;
      if(hz>=from && hz<to && Number.isFinite(spectrum[i])) energy+=Math.pow(10,spectrum[i]/10);
    }
    features.push(energy);
  }
  const total=features.reduce((sum,n)=>sum+n,0)||1;
  return features.map(n=>Number((n/total).toFixed(6)));
}

function averageFrames(frames) {
  const length=frames[0].length;
  return Array.from({length},(_,i)=>Number((frames.reduce((sum,row)=>sum+row[i],0)/frames.length).toFixed(6)));
}

function showLesson(vowel) {
  activeStage="vowels";
  activeLessonVowel=vowel;
  activeLessonConsonant=null;
  segmentFeatures=[];
  const examples={A:"apple",E:"egg",I:"igloo",O:"octopus",U:"umbrella"};
  $("#live-title").textContent="Learning "+vowel;
  $("#live-help").textContent="VOXEL doesn't know this sound yet. Say the starting vowel sound in "+examples[vowel]+", and hold it for a moment. When you pause, VOXEL will try to make the sound back.";
  $("#live-reply").textContent="Waiting to hear your "+vowel+" sound. No voice examples are built in.";
}

function showConsonantLesson(letter) {
  activeStage="consonants";
  activeLessonVowel=null;
  activeLessonConsonant=letter;
  segmentFeatures=[];
  $("#live-title").textContent="Stage 2: learning "+letter;
  $("#live-help").textContent="The vowel stage is complete! Now teach VOXEL the consonant sound "+CONSONANT_EXAMPLES[letter]+". Make the sound clearly, then pause so VOXEL can learn it and try it back.";
  $("#live-reply").textContent="Consonants unlocked: teach VOXEL "+letter+".";
}
function updateStageDisplay() {
  const vowelCount=VOWELS.filter(v=>vowelModels[v]?.samples>0).length;
  const consonantCount=CONSONANTS.filter(c=>consonantModels[c]?.samples>0).length;
  const unlocked=vowelCount===5;
  const sidebarTitle=$("#current-stage-label");
  const sidebarDetail=$("#current-stage-detail");
  if(sidebarTitle) sidebarTitle.textContent=unlocked ? (consonantCount===5 ? "03 / NEXT SOUNDS" : "02 / CONSONANTS") : "01 / VOWELS";
  if(sidebarDetail) sidebarDetail.textContent=unlocked ? consonantCount+"/5 starter consonants learned" : "Vowels learned: "+vowelCount+"/5";
  const vProgress=$("#stage-vowels-progress");
  const cProgress=$("#stage-consonants-progress");
  if(vProgress) vProgress.textContent=vowelCount+"/5 "+(unlocked ? "COMPLETE" : "LEARNED");
  if(cProgress) cProgress.textContent=unlocked ? consonantCount+"/5 LEARNED" : "LOCKED — NEED 5/5 VOWELS";
  const vStage=$("#stage-vowels"), cStage=$("#stage-consonants");
  if(vStage) vStage.classList.toggle("complete",unlocked);
  if(cStage) {
    cStage.classList.toggle("active",unlocked && consonantCount<5);
    cStage.classList.toggle("complete",consonantCount===5);
    cStage.classList.toggle("muted",!unlocked);
  }
}
function askForNextVowel() {
  const nextVowel=VOWELS.find(v=>!vowelModels[v] || vowelModels[v].samples<1);
  if(nextVowel){showLesson(nextVowel);updateStageDisplay();return;}
  activeLessonVowel=null;
  const nextConsonant=CONSONANTS.find(c=>!consonantModels[c] || consonantModels[c].samples<1);
  if(nextConsonant){showConsonantLesson(nextConsonant);updateStageDisplay();return;}
  activeStage="complete";
  activeLessonConsonant=null;
  updateStageDisplay();
  $("#live-title").textContent="Starter sounds learned!";
  $("#live-help").textContent="VOXEL has learned your five vowel examples and its five starter consonant examples. The next stage will build combinations of these sounds.";
  $("#live-reply").textContent="Stage 1 and the starter part of Stage 2 are complete.";
}

function playLearnedSound(model, soundType="vowel") {
  if(!audioContext || !model || !Array.isArray(model.centroid)) return;
  voxelIsSpeaking=true;
  $("#live-title").textContent="VOXEL is trying to speak";
  $("#live-help").textContent="This is VOXEL's own synthesized attempt, shaped by the sound pattern it learned from you. It is not a saved recording.";
  const now=audioContext.currentTime;
  const duration=0.68;
  const output=audioContext.createGain();
  output.gain.setValueAtTime(0.0001,now);
  output.gain.linearRampToValueAtTime(0.1,now+0.06);
  output.gain.setValueAtTime(0.1,now+0.48);
  output.gain.exponentialRampToValueAtTime(0.0001,now+duration);
  output.connect(audioContext.destination);

  let source;
  if(soundType==="S" || soundType==="F") {
    // Fricatives are noise-like, so use generated noise shaped by the learned spectrum.
    const frameCount=Math.ceil(audioContext.sampleRate*duration);
    const buffer=audioContext.createBuffer(1,frameCount,audioContext.sampleRate);
    const samples=buffer.getChannelData(0);
    for(let i=0;i<samples.length;i++) samples[i]=Math.random()*2-1;
    source=audioContext.createBufferSource();
    source.buffer=buffer;
  } else {
    source=audioContext.createOscillator();
    source.type="sawtooth";
    source.frequency.setValueAtTime(soundType==="M"?105:125,now);
  }

  const spectrum=model.centroid;
  const maxValue=Math.max(...spectrum,0.000001);
  const centers=spectrum.map((_,i)=>180*Math.pow(4200/180,(i+0.5)/spectrum.length));
  spectrum.forEach((energy,i)=>{
    const filter=audioContext.createBiquadFilter();
    filter.type="bandpass";
    filter.frequency.value=centers[i];
    filter.Q.value=(soundType==="S"||soundType==="F")?1.6:2.8;
    const bandGain=audioContext.createGain();
    bandGain.gain.value=Math.pow(Math.max(0,energy/maxValue),0.6)*0.4;
    source.connect(filter);
    filter.connect(bandGain);
    bandGain.connect(output);
  });
  source.start(now);
  source.stop(now+duration);
  source.onended=()=>{
    voxelIsSpeaking=false;
    if(micStream) $("#live-title").textContent="Listening to you";
    if(micStream && !activeLessonVowel && !activeLessonConsonant) {
      $("#live-help").textContent="Say another sound. VOXEL will compare it with the patterns it learned and try again.";
    }
  };
}

async function finishVowelTurn() {
  if(segmentBusy) return;
  segmentBusy=true;
  const frames=segmentFeatures.splice(0);
  try {
    if(frames.length<3) {
      $("#live-title").textContent="I need a longer sound";
      $("#live-help").textContent="Try holding the vowel for a little longer, then pause.";
      return;
    }
    const features=averageFrames(frames);
    if(activeLessonVowel) {
      const learned=activeLessonVowel;
      const data=await api("/api/learn-vowel",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({vowel:learned,features})
      });
      vowelModels=data.vowelModels||vowelModels;
      $("#transcript-text").textContent="Vowels learned: "+VOWELS.filter(v=>vowelModels[v]?.samples>0).length+"/5";
      $("#live-reply").textContent="VOXEL learned a sound pattern for "+learned+". Now it is trying to make it back.";
      activeLessonVowel=null;
      playLearnedSound(vowelModels[learned]);
      updateStageDisplay();
      setTimeout(()=>{if(micStream) askForNextVowel();},1100);
    } else if(activeLessonConsonant) {
      const learned=activeLessonConsonant;
      const data=await api("/api/learn-consonant",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({consonant:learned,features})
      });
      consonantModels=data.consonantModels||consonantModels;
      $("#transcript-text").textContent="Vowels: 5/5 · Starter consonants: "+CONSONANTS.filter(c=>consonantModels[c]?.samples>0).length+"/5";
      $("#live-reply").textContent="VOXEL learned a sound pattern for "+learned+". Now it is trying to make it back.";
      activeLessonConsonant=null;
      playLearnedSound(consonantModels[learned],learned);
      updateStageDisplay();
      setTimeout(()=>{if(micStream) askForNextVowel();},1100);
    } else if(activeStage==="consonants") {
      const result=await api("/api/recognize-consonant",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({features})
      });
      if(result.consonant) {
        $("#live-reply").textContent="VOXEL's closest consonant match is "+result.consonant+". It is trying to make that sound.";
        playLearnedSound(consonantModels[result.consonant]||{centroid:features},result.consonant);
      } else {
        $("#live-title").textContent="I haven't learned that consonant yet";
        $("#live-help").textContent="Teach VOXEL its starter consonant sounds first.";
      }
    } else {
      const result=await api("/api/recognize-vowel",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({features})
      });
      if(result.vowel) {
        $("#live-reply").textContent="VOXEL's closest vowel match is "+result.vowel+". It is trying to make that sound.";
        playLearnedSound(vowelModels[result.vowel]||{centroid:features});
      } else {
        $("#live-title").textContent="I haven't learned that sound yet";
        $("#live-help").textContent="VOXEL needs to hear your vowel examples first.";
      }
    }
  } catch(e) {
    $("#live-help").textContent="Learning paused: "+e.message;
  } finally {
    segmentBusy=false;
  }
}

async function learnFrame() {
  if(!analyser || voxelIsSpeaking || segmentBusy) return;
  const timeData=new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(timeData);
  const rms=Math.sqrt(timeData.reduce((sum,v)=>sum+v*v,0)/timeData.length);
  const now=Date.now();
  if(rms>=0.012) {
    if(!userIsSpeaking) {
      userIsSpeaking=true;
      segmentFeatures=[];
      $("#live-title").textContent=activeLessonVowel?"Listening to your "+activeLessonVowel:"Listening to your voice";
    }
    lastVoiceAt=now;
    if(now-lastFeatureAt>=130) {
      lastFeatureAt=now;
      segmentFeatures.push(extractVowelFeatures());
    }
    return;
  }
  if(userIsSpeaking && now-lastVoiceAt>750) {
    userIsSpeaking=false;
    await finishVowelTurn();
  }
}

$("#mic-button").addEventListener("click", async () => {
  if(micStream) {
    clearInterval(listenTimer); listenTimer=null;
    voxelIsSpeaking=false; userIsSpeaking=false; segmentFeatures=[];
    micStream.getTracks().forEach(t=>t.stop()); micStream=null;
    if(audioContext){await audioContext.close();audioContext=null;}
    analyser=null; activeLessonVowel=null; activeLessonConsonant=null;
    $("#mic-button").textContent="● Start listening and learning";
    $("#live-title").textContent="Learning paused";
    $("#live-orb").classList.remove("listening");
    $("#live-help").textContent="Microphone is off. VOXEL remembers learned numerical sound models, not audio recordings.";
    return;
  }
  try {
    micStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    audioContext=new (window.AudioContext||window.webkitAudioContext)();
    await audioContext.resume();
    analyser=audioContext.createAnalyser(); analyser.fftSize=4096;
    audioContext.createMediaStreamSource(micStream).connect(analyser);
    userIsSpeaking=false; segmentFeatures=[]; segmentBusy=false;
    $("#mic-button").textContent="■ Stop listening";
    $("#live-orb").classList.add("listening");
    $("#live-help").textContent="VOXEL starts without learned vowel sounds. It listens to your voice, stores sound patterns, and tries to make them back. No recordings or transcripts.";
    try {
      const data=await api("/api/sound-learning");
      vowelModels=data.vowelModels||{};
      consonantModels=data.consonantModels||{};
    } catch { vowelModels={}; consonantModels={}; }
    for(const v of VOWELS) if(!vowelModels[v]) vowelModels[v]={centroid:null,samples:0};
    for(const c of CONSONANTS) if(!consonantModels[c]) consonantModels[c]={centroid:null,samples:0};
    $("#transcript-text").textContent="Vowel sound models learned: "+VOWELS.filter(v=>vowelModels[v].samples>0).length+"/5";
    askForNextVowel();
    updateStageDisplay();
    listenTimer=setInterval(learnFrame,180);
  } catch(e) {
    micStream?.getTracks().forEach(t=>t.stop()); micStream=null;
    $("#live-help").textContent="Microphone permission is needed: "+e.message;
  }
});
async function loadSoundLearning(){
  try{
    const d=await api("/api/sound-learning");
    vowelModels=d.vowelModels||{};
    consonantModels=d.consonantModels||{};
    for(const v of VOWELS) if(!vowelModels[v]) vowelModels[v]={centroid:null,samples:0};
    for(const c of CONSONANTS) if(!consonantModels[c]) consonantModels[c]={centroid:null,samples:0};
    $("#transcript-text").textContent="Vowel sound models learned: "+VOWELS.filter(v=>vowelModels[v].samples>0).length+"/5";
    updateStageDisplay();
  } catch(e){}
}
async function loadMemories() {
  const box=$("#memory-list"); box.innerHTML="";
  try {
    const {memories}=await api("/api/memories");
    if(!memories.length){box.innerHTML='<div class="empty-state">No memories yet. Chat with VOXEL or add one above.</div>';return;}
    memories.forEach(m=>{
      const card=document.createElement("div");card.className="item-card";
      const content=document.createElement("div");content.className="item-content";
      const p=document.createElement("p");p.textContent=m.text;
      const small=document.createElement("small");small.textContent=(m.source||"memory")+" · "+new Date(m.createdAt).toLocaleString();
      content.append(p,small);
      const del=document.createElement("button");del.className="delete-button";del.textContent="Delete";del.onclick=async()=>{await api("/api/memories/"+m.id,{method:"DELETE"});loadMemories();};
      card.append(content,del);box.append(card);
    });
  }catch(e){box.innerHTML='<div class="empty-state">'+e.message+'</div>';}
}
$("#memory-form").addEventListener("submit",async e=>{
  e.preventDefault();const input=$("#memory-input");const text=input.value.trim();if(!text)return;
  try{await api("/api/memories",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text})});input.value="";loadMemories();}
  catch(err){alert(err.message);}
});
async function loadRecordings(){
  const box=$("#recording-list");
  box.innerHTML="<div class=\"empty-state\">VOXEL does not store audio recordings. It keeps only learned numerical sound-pattern summaries.</div>";
}
document.querySelectorAll(".vowel-card").forEach(card=>card.addEventListener("click",async()=>{
  const v=card.dataset.vowel;
  const examples={A:"ah",E:"eh",I:"ih",O:"oh",U:"uh"};
  $("#footer-status").textContent="Teach VOXEL your "+v+" sound in Live Voice.";
  try{const data=await api("/api/vowel-practice",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({vowel:v})});updateVowels(data.vowelProgress);}
  catch(e){console.error(e);}
}));
function updateVowels(progress){
  document.querySelectorAll(".vowel-card").forEach(card=>{const v=card.dataset.vowel;card.querySelector("small").textContent=(progress[v]||0)+" practices";});
}
async function refresh(){
  try{
    const s=await api("/api/status");
    $("#status-title").textContent="Sound learner ready";
    $("#status-detail").textContent=s.groqConfigured?"Chat brain connected · "+s.model:"Live sound learning works without an API key; chat needs GROQ_API_KEY";
    $(".pulse").style.background="#63e5a7";
    $("#model-pill").textContent=s.model;
    $("#footer-status").textContent=s.memories+" memories · "+(s.trainedVowels||0)+"/5 vowels · "+(s.trainedConsonants||0)+"/5 starter consonants";
    updateVowels(s.vowelProgress);
  }catch(e){$("#status-title").textContent="Server unavailable";$("#status-detail").textContent=e.message;}
}
$("#refresh-button").addEventListener("click",()=>{refresh();loadMemories();loadRecordings();loadSoundLearning();});
refresh();loadMemories();loadRecordings();loadSoundLearning();
