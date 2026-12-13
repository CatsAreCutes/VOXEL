const $ = s => document.querySelector(s);
const state = { recorder: null, chunks: [], stream: null, busy: false };
const titles = { chat:"Talk to VOXEL", live:"Live voice", brain:"Brain & learning", memories:"Memories", recordings:"Audio recordings" };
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
$("#mic-button").addEventListener("click", async () => {
  if (state.recorder && state.recorder.state === "recording") { state.recorder.stop(); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    $("#live-help").textContent = "This browser does not support microphone recording. Try a current version of Chrome or Oculus Browser with microphone permission enabled."; return;
  }
  try {
    state.stream = await navigator.mediaDevices.getUserMedia({audio:true});
    state.chunks=[];
    const mime = ["audio/webm;codecs=opus","audio/webm","audio/mp4"].find(t => MediaRecorder.isTypeSupported(t));
    state.recorder = new MediaRecorder(state.stream, mime ? {mimeType:mime} : {});
    state.recorder.ondataavailable = e => { if(e.data.size) state.chunks.push(e.data); };
    state.recorder.onstop = finishRecording;
    state.recorder.start();
    $("#mic-button").textContent = "■ Stop recording";
    $("#live-title").textContent = "I'm listening...";
    $("#live-help").textContent = "Speak naturally. Press Stop when you're finished.";
    $("#live-orb").classList.add("listening");
  } catch(e) { $("#live-help").textContent = "Microphone unavailable: " + e.message; }
});
async function finishRecording() {
  const blob = new Blob(state.chunks, {type:state.recorder.mimeType || "audio/webm"});
  state.stream?.getTracks().forEach(t=>t.stop()); state.stream=null;
  $("#mic-button").textContent = "● Start speaking";
  $("#live-orb").classList.remove("listening");
  $("#live-title").textContent = "Thinking about what you said...";
  $("#live-help").textContent = "Sending the audio for transcription...";
  try {
    const save = $("#save-audio").checked;
    const data = await api("/api/transcribe?save="+save, {method:"POST",headers:{"Content-Type":blob.type || "audio/webm"},body:blob});
    const transcript = data.transcript || "(I couldn't recognize any words in that recording.)";
    $("#transcript-text").textContent = transcript;
    if (data.recording) $("#live-help").textContent = "Original audio saved. You can replay or delete it in Recordings.";
    else $("#live-help").textContent = "Audio processed. Original audio was not saved.";
    if (data.transcript) {
      addMessage("user", transcript);
      const before = $("#live-reply").textContent;
      await sendChat(transcript, true);
      const latest = [...document.querySelectorAll("#chat-window .message.voxel .bubble p")].pop();
      $("#live-reply").textContent = latest?.textContent || before;
    }
    $("#live-title").textContent = "Ready for another conversation?";
    loadRecordings();
  } catch(e) { $("#live-title").textContent = "I couldn't process that audio."; $("#live-help").textContent = e.message; }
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
  const box=$("#recording-list");box.innerHTML="";
  try{
    const {recordings}=await api("/api/recordings");
    if(!recordings.length){box.innerHTML='<div class="empty-state">No saved audio yet. Go to Live Voice and enable audio saving before recording.</div>';return;}
    recordings.forEach(r=>{
      const card=document.createElement("div");card.className="item-card";
      const content=document.createElement("div");content.className="item-content";
      const p=document.createElement("p");p.textContent=r.transcript||"Audio recording";
      const small=document.createElement("small");small.textContent=new Date(r.createdAt).toLocaleString();
      content.append(p,small);
      const audio=document.createElement("audio");audio.controls=true;audio.src="/api/recordings/"+r.id+"/audio";
      const del=document.createElement("button");del.className="delete-button";del.textContent="Delete";del.onclick=async()=>{await api("/api/recordings/"+r.id,{method:"DELETE"});loadRecordings();};
      card.append(content,audio,del);box.append(card);
    });
  }catch(e){box.innerHTML='<div class="empty-state">'+e.message+'</div>';}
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
    $("#status-title").textContent=s.groqConfigured?"Brain connected":"Needs API key";
    $("#status-detail").textContent=s.groqConfigured?"Ready · "+s.model:"Add GROQ_API_KEY in Render";
    $(".pulse").style.background=s.groqConfigured?"#63e5a7":"#e7b65b";
    $("#model-pill").textContent=s.model;
    $("#footer-status").textContent=s.memories+" memories · "+s.recordings+" recordings";
    updateVowels(s.vowelProgress);
  }catch(e){$("#status-title").textContent="Server unavailable";$("#status-detail").textContent=e.message;}
}
$("#refresh-button").addEventListener("click",()=>{refresh();loadMemories();loadRecordings();});
refresh();loadMemories();loadRecordings();
