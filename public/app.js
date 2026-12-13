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
let audioContext=null, analyser=null, micStream=null, listenTimer=null, learnCount=0;
let lastPatternAt=0, lastVoiceAt=0, voiceBeganAt=0, lastReplyAt=0;
let userIsSpeaking=false, voxelIsSpeaking=false, pendingReplyTimer=null, voiceTurnCount=0;

function extractFeatures(data, sampleRate) {
  const n=data.length, features=[];
  let rms=0, crossings=0;
  for(let i=0;i<n;i++){rms+=data[i]*data[i];if(i>0 && ((data[i]>=0)!==(data[i-1]>=0)))crossings++;}
  features.push(Math.sqrt(rms/n), crossings/n);
  const bins=16, chunk=Math.floor(n/bins);
  for(let b=0;b<bins;b++){let energy=0;for(let i=b*chunk;i<(b+1)*chunk;i++)energy+=data[i]*data[i];features.push(Math.sqrt(energy/Math.max(1,chunk)));}
  return features.map(v=>Number(v.toFixed(5)));
}

// Audio-only feedback: VOXEL reacts to sound activity, not a transcript.
function talkBack() {
  if(!micStream || voxelIsSpeaking || !("speechSynthesis" in window)) return;
  const replies=[
    "I hear you. I'm here, learning your voice.",
    "I like hearing your voice. Every sound helps me learn.",
    "I'm noticing how your sounds change.",
    "I found another sound pattern. I'm keeping the pattern, not a recording.",
    "Keep talking. I'm still learning the sounds in your voice.",
    "Some sounds are starting to seem familiar to me."
  ];
  const line=replies[voiceTurnCount % replies.length];
  voiceTurnCount++;
  const utterance=new SpeechSynthesisUtterance(line);
  utterance.rate=0.91;
  utterance.pitch=0.91;
  utterance.volume=1;
  const available=speechSynthesis.getVoices();
  const englishVoice=available.find(v=>/^en(-|_)/i.test(v.lang));
  if(englishVoice) utterance.voice=englishVoice;
  voxelIsSpeaking=true;
  $("#live-title").textContent="VOXEL is talking";
  $("#live-help").textContent="VOXEL is answering aloud. It pauses sound analysis while it speaks so it doesn't learn its own reply.";
  utterance.onend=utterance.onerror=()=>{
    voxelIsSpeaking=false;
    if(micStream){
      $("#live-title").textContent="I'm listening to you";
      $("#live-help").textContent="Talk naturally. When you pause, VOXEL will answer aloud. No audio recordings or transcripts are made.";
    }
  };
  speechSynthesis.speak(utterance);
}

async function learnFrame() {
  if(!analyser || voxelIsSpeaking) return;
  const data=new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(data);
  const rms=Math.sqrt(data.reduce((sum,v)=>sum+v*v,0)/data.length);
  const now=Date.now();

  if(rms>=0.012) {
    if(!userIsSpeaking) {
      userIsSpeaking=true;
      voiceBeganAt=now;
      if(pendingReplyTimer){clearTimeout(pendingReplyTimer);pendingReplyTimer=null;}
      $("#live-title").textContent="I'm listening to you";
    }
    lastVoiceAt=now;

    // Only numerical features are sent to the server, never microphone audio.
    if(now-lastPatternAt>=1100) {
      lastPatternAt=now;
      const features=extractFeatures(data,audioContext.sampleRate);
      try {
        const result=await api("/api/learn-sound",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({features})});
        learnCount=result.samples;
        $("#transcript-text").textContent="Learned sound samples: "+result.samples+" · Sound patterns noticed: "+result.patterns+" · Current pattern seen "+result.patternSamples+" times.";
        $("#footer-status").textContent=result.samples+" learned sound samples · "+result.patterns+" patterns";
      } catch(e) {
        $("#live-help").textContent="Learning paused: "+e.message;
      }
    }
    return;
  }

  if(userIsSpeaking && now-lastVoiceAt>850) {
    userIsSpeaking=false;
    const speakingDuration=lastVoiceAt-voiceBeganAt;
    if(speakingDuration>350 && now-lastReplyAt>1700) {
      lastReplyAt=now;
      pendingReplyTimer=setTimeout(()=>{
        pendingReplyTimer=null;
        talkBack();
      },300);
    }
  }
}

$("#mic-button").addEventListener("click", async () => {
  if(micStream) {
    clearInterval(listenTimer); listenTimer=null;
    if(pendingReplyTimer){clearTimeout(pendingReplyTimer);pendingReplyTimer=null;}
    if("speechSynthesis" in window) speechSynthesis.cancel();
    voxelIsSpeaking=false; userIsSpeaking=false;
    micStream.getTracks().forEach(t=>t.stop()); micStream=null;
    if(audioContext){await audioContext.close();audioContext=null;}
    analyser=null; $("#mic-button").textContent="● Start always-on listening";
    $("#live-title").textContent="Listening paused"; $("#live-orb").classList.remove("listening");
    $("#live-help").textContent="Microphone is off. Learned sound patterns are saved; no audio was kept.";
    return;
  }
  try {
    micStream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    audioContext=new (window.AudioContext||window.webkitAudioContext)();
    await audioContext.resume();
    analyser=audioContext.createAnalyser(); analyser.fftSize=2048;
    audioContext.createMediaStreamSource(micStream).connect(analyser);
    lastPatternAt=0; lastVoiceAt=0; userIsSpeaking=false;
    $("#mic-button").textContent="■ Stop listening";
    $("#live-title").textContent="I'm listening to you";
    $("#live-help").textContent="Talk naturally. When you pause, VOXEL will answer aloud. No audio recordings or transcripts are made.";
    $("#live-orb").classList.add("listening");
    listenTimer=setInterval(learnFrame,250);
    // Start with a spoken greeting after the microphone permission click.
    talkBack();
  } catch(e) {
    micStream?.getTracks().forEach(t=>t.stop()); micStream=null;
    $("#live-help").textContent="Microphone permission is needed: "+e.message;
  }
});
async function loadSoundLearning(){
  try{const d=await api("/api/sound-learning");learnCount=d.samples||0;$("#transcript-text").textContent="Learned sound samples: "+d.samples+" · Sound patterns noticed: "+d.patterns;}
  catch(e){}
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
  speak(examples[v]);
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
    $("#footer-status").textContent=s.memories+" memories · "+(s.soundSamples||0)+" learned sound samples";
    updateVowels(s.vowelProgress);
  }catch(e){$("#status-title").textContent="Server unavailable";$("#status-detail").textContent=e.message;}
}
$("#refresh-button").addEventListener("click",()=>{refresh();loadMemories();loadRecordings();loadSoundLearning();});
refresh();loadMemories();loadRecordings();loadSoundLearning();
