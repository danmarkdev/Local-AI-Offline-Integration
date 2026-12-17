const NAME = "Dan AI";
const MODELS = [
  { id: "qwen2.5:0.5b", label: "Qwen 2.5 0.5B · 398 MB" },
  { id: "qwen2.5:1.5b", label: "Qwen 2.5 1.5B · 986 MB" },
  { id: "gemma3:270m", label: "Gemma 3 270M · 292 MB" },
  { id: "gemma3:1b", label: "Gemma 3 1B · 806 MB" },
  { id: "llama3.2:1b", label: "Llama 3.2 1B · 1.3 GB" },
  { id: "smollm2:360m", label: "SmolLM2 360M · 726 MB" }
];
const DEFAULT_PROMPTS = [
  {title:"Explain code",text:"Explain this code clearly, step by step. Mention any assumptions:\n\n"},
  {title:"Debug code",text:"Help me find and fix the bug. Explain the cause and show the corrected code:\n\n"},
  {title:"Improve writing",text:"Improve this writing while keeping my meaning and tone:\n\n"},
  {title:"Summarize",text:"Summarize the following into the key points:\n\n"}
];
const ICON_SEND = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const $ = id => document.getElementById(id);
const store = {get(k,d){try{return JSON.parse(localStorage.getItem(k)) ?? d}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{}}};
const savedChats=store.get("chats", []);
let chats=(Array.isArray(savedChats)?savedChats:[]).filter(c=>c&&Array.isArray(c.messages)).map(c=>({...c,pinned:!!c.pinned,archived:!!c.archived,title:String(c.title||"New chat")}));
const savedPrompts=store.get("prompts", DEFAULT_PROMPTS);
let prompts=Array.isArray(savedPrompts)?savedPrompts:DEFAULT_PROMPTS;
const savedSettings=store.get("settings", {system:"",temperature:.7,context:8192});
let settings=savedSettings&&typeof savedSettings==="object"?savedSettings:{system:"",temperature:.7,context:8192};
let installed=[], cur=null, busy=false, pulling=false, ctrl=null, attach=null, editTarget=null;

document.title=NAME; $("brand").textContent=NAME; $("send").innerHTML=ICON_SEND;
const esc=s=>String(s??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
function hl(code){
  const re=/(\/\/.*|#.*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)|\b(\d+(?:\.\d+)?)\b|\b(function|const|let|var|return|if|else|elif|for|while|import|from|export|class|def|async|await|try|except|catch|new|in|of|None|null|true|false|True|False|self|this|and|or|not)\b/g;
  let out="",last=0,m; while((m=re.exec(code))){out+=esc(code.slice(last,m.index));out+=`<span class="${m[1]?"tc":m[2]?"ts":m[3]?"tn":"tk"}">${esc(m[0])}</span>`;last=re.lastIndex;} return out+esc(code.slice(last));
}
const hlLines=code=>code.replace(/\n$/," ").trimEnd().split("\n").map(l=>`<span class="line">${hl(l)}</span>`).join("");
function md(t){return String(t||"").split("```").map((p,i)=>{if(i%2){const nl=p.indexOf("\n"),lang=nl>-1?p.slice(0,nl).trim():"",code=nl>-1?p.slice(nl+1):p;return `<div class="code"><div class="codebar"><span>${esc(lang||"code")}</span><button data-copy>Copy</button></div><pre><code>${hlLines(code)}</code></pre></div>`;}return esc(p).replace(/`([^`\n]+)`/g,"<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g,"<b>$1</b>");}).join("");}
function save(){store.set("chats",chats)}
function active(){return chats.find(c=>c.id===cur)}
function setContextMeter(){const c=active(),n=c?c.messages.reduce((a,m)=>a+String(m.content||"").length,0):0;$("context-meter").textContent=`~${Math.ceil(n/4)} / ${Number(settings.context)||8192} tokens`;}
function renderList(){
  const c=active(); $("tab").textContent=c?.title||"New conversation";
  $("pin-chat").textContent=c?.pinned?"★":"☆"; $("pin-chat").title=c?.pinned?"Unpin chat":"Pin chat";
  $("archive-chat").textContent=c?.archived?"Unarchive":"Archive";
  ["pin-chat","archive-chat"].forEach(id=>$(id).disabled=!c);
  const filter=$("chat-filter").value,query=$("search").value.trim().toLowerCase();
  const visible=chats.filter(x=>(filter==="all"?!x.archived:filter==="pinned"?x.pinned:!!x.archived)&&(!query||x.title.toLowerCase().includes(query)||x.messages.some(m=>String(m.content).toLowerCase().includes(query))));
  $("list").innerHTML="";
  visible.forEach(chat=>{
    const el=document.createElement("div");el.className="item"+(chat.id===cur?" on":"")+(chat.pinned?" pinned":"");
    el.innerHTML=`<span>${chat.pinned?"★ ":""}${esc(chat.title)}</span><div class="item-actions"><button data-action="rename" title="Rename">✎</button><button data-action="delete" title="Delete">×</button></div>`;
    el.onclick=()=>{if(!busy){cur=chat.id;renderList();renderChat();$("app").classList.remove("sidebar-open");}};
    el.querySelectorAll("[data-action]").forEach(b=>b.onclick=e=>{e.stopPropagation();if(b.dataset.action==="delete")deleteChat(chat.id);else renameChat(chat);});
    $("list").appendChild(el);
  });
  if(!visible.length){const empty=document.createElement("div");empty.className="list-empty";empty.textContent=query?"No matching chats":"No conversations yet";$("list").appendChild(empty);}
}
function turnHTML(m,i,c){
  const isUser=m.role==="user",lastAssistant=!isUser&&i===c.messages.length-1;
  const actions=isUser?`<button data-edit="${i}">Edit</button>`:`<button data-copy-reply="${i}">Copy</button>${lastAssistant?`<button data-regenerate>Regenerate</button>`:""}`;
  const content=isUser?esc(m.shown??m.content):m.content?md(m.content):busy?'<span class="typing-indicator" role="status" aria-label="Dan AI is typing"><i></i><i></i><i></i></span>':"";
  const avatar=isUser?"":'<img src="../images/DanAI-logo.svg" alt="Dan AI">';
  return `<div class="turn ${isUser?"you":"dan"}"><span class="gut">${avatar}</span><div class="${isUser?"bubble":"body"}">${content}<div class="turn-actions">${actions}</div></div></div>`;
}
function renderChat(){
  const c=active();
  $("col").innerHTML=c&&c.messages.length?c.messages.map((m,i)=>turnHTML(m,i,c)).join(""):`<div class="empty"><h2>What can I help you with?</h2><p>Your private, local assistant for coding, ideas, and everyday questions.</p><div class="ideas">${DEFAULT_PROMPTS.slice(0,4).map((p,i)=>`<button data-prompt="${i}"><span>${i+1}</span>${esc(p.title)}</button>`).join("")}</div></div>`;
  const chosen=c?.model||store.get("model",""); if(chosen&&[...$("model").options].some(o=>o.value===chosen))$("model").value=chosen;
  setContextMeter(); $("chat").scrollTop=$("chat").scrollHeight;
}
function newChat(){if(busy)return;const c={id:Date.now().toString(36)+Math.random().toString(36).slice(2,5),title:"New chat",messages:[],pinned:false,archived:false,model:$("model").value};chats.unshift(c);cur=c.id;save();renderList();renderChat();$("input").focus();}
function deleteChat(id){if(busy)return;chats=chats.filter(c=>c.id!==id);if(cur===id)cur=chats[0]?.id??null;save();renderList();renderChat();}
function renameChat(c){if(busy)return;const title=prompt("Rename conversation",c.title);if(title?.trim()){c.title=title.trim().slice(0,80);save();renderList();}}
const isAvailableModel = id => installed.includes(id);
function fillModelSelect(keep){
  const sel=$("model");
  sel.innerHTML="";
  const placeholder=new Option("Choose a free local model", "");
  placeholder.disabled=true;
  sel.add(placeholder);
  if(installed.length){
    const local=document.createElement("optgroup");
    local.label="Installed locally · offline ready";
    installed.forEach(name=>{
      const known=MODELS.find(model=>name===model.id||name===`${model.id}:latest`);
      local.appendChild(new Option(known?`${known.label.split(" · ")[0]} · installed`:name,name));
    });
    sel.appendChild(local);
  }
  const available=document.createElement("optgroup");
  available.label="Free local models · download once";
  MODELS.filter(model=>!installed.includes(model.id)).forEach(model=>available.appendChild(new Option(model.label,model.id)));
  sel.appendChild(available);
  sel.disabled=false;
  const wanted=keep||active()?.model||store.get("model","");
  sel.value=wanted&&[...sel.options].some(option=>option.value===wanted)?wanted:installed[0]||MODELS[0].id;
  syncModel(false);
}
function syncModel(persist=true){
  const model=$("model").value;
  if(persist){store.set("model",model);if(active()){active().model=model;save();}}
  const installedModel=isAvailableModel(model);
  $("model-install").disabled=!model||installedModel||pulling;
  if(installedModel){
    $("mname").textContent=model;
    $("model-hint").textContent="";
    $("model-hint").hidden=true;
  }else if(model){
    $("mname").textContent=model;
    $("model-hint").textContent="Free model · internet needed for the first download, then it works offline.";
    $("model-hint").hidden=false;
  }else{
    $("mname").textContent="Choose a model";
    $("model-hint").textContent="Choose a free local model. Download it once to use it offline.";
    $("model-hint").hidden=false;
  }
}
async function installModel(){
  const model=$("model").value;
  if(!model||installed.includes(model)||pulling)return;
  pulling=true;
  let failure="";
  $("model-install").disabled=true;
  $("model-refresh").disabled=true;
  $("model-hint").textContent=`Downloading ${model}…`;
  try{
    const response=await OllamaAPI.pull(model);
    if(!response.ok)throw Error(await response.text()||`Ollama error (${response.status})`);
    const reader=response.body.getReader();
    const decoder=new TextDecoder();
    let buffer="";
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      buffer+=decoder.decode(value,{stream:true});
      const lines=buffer.split("\n");
      buffer=lines.pop();
      for(const line of lines){
        if(!line.trim())continue;
        const progress=JSON.parse(line);
        if(progress.error)throw Error(progress.error);
        const percent=progress.total?` · ${Math.floor(progress.completed/progress.total*100)}%`:"";
        $("model-hint").textContent=`${progress.status||"Downloading model"}${percent}`;
      }
    }
    await loadModels(model);
  }catch(error){
    failure=`Could not download model: ${error.message}`;
  }finally{
    pulling=false;
    $("model-refresh").disabled=false;
    syncModel(false);
    if(failure)$("model-hint").textContent=failure;
  }
}
async function loadModels(keep){
  try{
    const response=await OllamaAPI.tags();
    if(!response.ok){
      let detail="Ollama is not running";
      try{detail=(await response.json()).error||detail;}catch{}
      throw Error(detail);
    }
    const data=await response.json();
    installed=(data.models||[]).map(model=>model.name);
    $("dot").className="dot ok";
    fillModelSelect(keep);
  }catch(error){
    installed=[];
    $("dot").className="dot err";
    fillModelSelect(keep);
    $("mname").textContent=error.message||"Ollama is not running";
  }
}
function buildMessages(c){const msgs=c.messages.map(m=>({role:m.role,content:m.content}));const sys=[settings.system,c.instructions].filter(Boolean).join("\n\n");if(sys)msgs.unshift({role:"system",content:sys});return msgs;}
async function requestAnswer(c){
  const reply={role:"assistant",content:""};
  c.messages.push(reply);
  busy=true;
  renderList();
  renderChat();
  const body=$("col").lastElementChild?.querySelector(".body");
  $("app").classList.add("busy");
  $("send").innerHTML=ICON_STOP;
  ctrl=new AbortController();
  try{const res=await OllamaAPI.chat({model:c.model||$("model").value,stream:true,messages:buildMessages(c).slice(0,-1),options:{temperature:Number(settings.temperature),num_ctx:Number(settings.context)}},ctrl.signal);if(!res.ok){
      const raw=await res.text();
      let detail=raw;
      try{detail=JSON.parse(raw).error||raw;}catch{}
      throw Error(`Ollama error (${res.status}): ${detail}`);
    }
    const reader=res.body.getReader(),dec=new TextDecoder();let buf="";while(true){const {done,value}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});const lines=buf.split("\n");buf=lines.pop();for(const line of lines){if(!line.trim())continue;const p=JSON.parse(line);reply.content+=p.message?.content||"";}if(body){body.innerHTML=md(reply.content)+'<span class="cursor"></span>';$("chat").scrollTop=$("chat").scrollHeight;}}}catch(e){if(e.name!=="AbortError")reply.content+=(reply.content?"\n\n":"")+`Error: ${e.message}`;}
  if(!reply.content)reply.content="(stopped)";busy=false;ctrl=null;$("app").classList.remove("busy");$("send").innerHTML=ICON_SEND;save();renderChat();renderList();$("input").focus();
}
async function send(){
  if(busy){ctrl?.abort();return;}
  const text=$("input").value.trim();
  if(!text&&!attach)return;
  const model=$("model").value;
  if(!isAvailableModel(model)){
    $("model-hint").textContent="Download this model first to use it.";
    return;
  }
  if(!active())newChat();
  const c=active();
  if(editTarget){
    c.messages=c.messages.slice(0,editTarget.index);
    editTarget=null;
    $("cancel-edit").hidden=true;
    $("chip").textContent="";
  }
  c.model=model;
  const content=attach?`${text}\n\n[file: ${attach.name}]\n${attach.text}`:text;
  c.messages.push({role:"user",content,shown:text+(attach?`  [+ ${attach.name}]`:"")});
  if(c.messages.length===1)c.title=(text||attach.name).slice(0,48);
  $("input").value="";
  $("input").style.height="auto";
  attach=null;
  $("chip").textContent="";
  save();
  await requestAnswer(c);
}
function exportData(){const data={app:NAME,version:1,exportedAt:new Date().toISOString(),chats,settings,prompts};const blob=new Blob([JSON.stringify(data,null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=`dan-ai-backup-${new Date().toISOString().slice(0,10)}.json`;a.click();URL.revokeObjectURL(a.href);}
function importData(file){const reader=new FileReader();reader.onload=()=>{try{const data=JSON.parse(reader.result);const incoming=Array.isArray(data)?data:data.chats;if(!Array.isArray(incoming))throw Error("No chat list found in this backup.");const normalized=incoming.filter(c=>c&&Array.isArray(c.messages)).map(c=>({...c,title:String(c.title||"Imported chat"),id:`${c.id||Date.now()}-${Math.random().toString(36).slice(2,6)}`}));chats=[...normalized,...chats];if(data.settings&&typeof data.settings==="object")settings={...settings,...data.settings};save();store.set("settings",settings);cur=chats[0]?.id||null;renderList();renderChat();}catch(e){alert(`Could not import backup: ${e.message}`);}};reader.readAsText(file);}
function renderPrompts(){ $("prompt-list").innerHTML=prompts.map((p,i)=>`<div class="prompt-row"><button data-use-prompt="${i}"><b>${esc(p.title)}</b><span>${esc(p.text)}</span></button><button data-delete-prompt="${i}" aria-label="Delete prompt">×</button></div>`).join("");}
function applyPrompt(p){if(!active())newChat();$("input").value=p.text;$("input").focus();$("prompts-dialog").close();}

$("model").onchange=()=>syncModel();$("model-refresh").onclick=()=>loadModels($("model").value);$("model-install").onclick=installModel;$("new").onclick=newChat;$("send").onclick=send;$("cancel-edit").onclick=()=>{editTarget=null;$("cancel-edit").hidden=true;$("input").value="";$("chip").textContent="";};
$("menu").onclick=()=>$("app").classList.toggle("sidebar-open");$("backdrop").onclick=()=>$("app").classList.remove("sidebar-open");
$("search").oninput=renderList;$("chat-filter").onchange=renderList;
$("pin-chat").onclick=()=>{const c=active();if(c){c.pinned=!c.pinned;save();renderList();}};
$("archive-chat").onclick=()=>{const c=active();if(c){c.archived=!c.archived;save();if(c.archived&&$("chat-filter").value==="all")cur=chats.find(x=>!x.archived)?.id||null;renderList();renderChat();}};
$("input").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}});
$("input").addEventListener("input",e=>{e.target.style.height="auto";e.target.style.height=e.target.scrollHeight+"px";});
$("clip").onclick=()=>$("file").click();$("chip").onclick=()=>{attach=null;$("chip").textContent="";};
$("file").onchange=async e=>{const f=e.target.files[0];if(!f)return;if(f.size>200000){$("chip").textContent="File too large (max 200 KB).";return;}if(!/\.(txt|md|csv|json|js|ts|py|html|css|xml|yaml|yml|log|sh|sql)$/i.test(f.name)){ $("chip").textContent="Text and code files only for now.";return;}attach={name:f.name,text:await f.text()};$("chip").textContent=`Attached: ${f.name} · click to remove`;e.target.value="";};
$("col").addEventListener("click",async e=>{
  const q=e.target.closest("[data-prompt]");if(q){applyPrompt(DEFAULT_PROMPTS[Number(q.dataset.prompt)]);return;}
  const use=e.target.closest("[data-use-prompt]");if(use){applyPrompt(prompts[Number(use.dataset.usePrompt)]);return;}
  const delPrompt=e.target.closest("[data-delete-prompt]");if(delPrompt){prompts.splice(Number(delPrompt.dataset.deletePrompt),1);store.set("prompts",prompts);renderPrompts();return;}
  const copy=e.target.closest("[data-copy]");if(copy){const code=[...copy.closest(".code").querySelectorAll(".line")].map(l=>l.textContent).join("\n");await navigator.clipboard?.writeText(code);copy.textContent="Copied";setTimeout(()=>copy.textContent="Copy",1200);return;}
  const copyReply=e.target.closest("[data-copy-reply]");if(copyReply){await navigator.clipboard?.writeText(active()?.messages[Number(copyReply.dataset.copyReply)]?.content||"");copyReply.textContent="Copied";setTimeout(()=>copyReply.textContent="Copy",1200);return;}
  const edit=e.target.closest("[data-edit]");if(edit){const c=active(),i=Number(edit.dataset.edit),m=c.messages[i];editTarget={index:i};$("input").value=m.shown??m.content;$("cancel-edit").hidden=false;$("chip").textContent="Editing this message. Sending replaces it and the replies after it.";$("input").focus();return;}
  if(e.target.closest("[data-regenerate]")){const c=active();if(c?.messages.at(-1)?.role==="assistant"){c.messages.pop();save();requestAnswer(c);}return;}
});
$("settings-open").onclick=()=>{$("system-prompt").value=settings.system||"";$("chat-instructions").value=active()?.instructions||"";$("temperature").value=settings.temperature??.7;$("temp-value").value=Number($("temperature").value).toFixed(1);$("context-size").value=settings.context||8192;$("settings-dialog").showModal();};
$("temperature").oninput=()=>$("temp-value").value=Number($("temperature").value).toFixed(1);
$("save-settings").onclick=()=>{settings={system:$("system-prompt").value.trim(),temperature:Number($("temperature").value),context:Math.max(2048,Number($("context-size").value)||8192)};if(active()){active().instructions=$("chat-instructions").value.trim();save();}store.set("settings",settings);setContextMeter();};
$("export-settings").onclick=exportData;$("clear-chats").onclick=()=>{if(busy||!chats.length)return;if(confirm("Delete all conversations saved in this browser? This cannot be undone.")){chats=[];cur=null;save();renderList();renderChat();}};$("import-file").onchange=e=>{if(e.target.files[0])importData(e.target.files[0]);e.target.value="";};
$("prompts-open").onclick=()=>{renderPrompts();$("prompts-dialog").showModal();};$("prompts-close").onclick=()=>$("prompts-dialog").close();
$("prompt-list").onclick=e=>{const u=e.target.closest("[data-use-prompt]");if(u){applyPrompt(prompts[Number(u.dataset.usePrompt)]);return;}const d=e.target.closest("[data-delete-prompt]");if(d){prompts.splice(Number(d.dataset.deletePrompt),1);store.set("prompts",prompts);renderPrompts();}};
$("prompt-add-form").onsubmit=e=>{e.preventDefault();prompts.push({title:$("prompt-title").value.trim(),text:$("prompt-text").value.trim()});store.set("prompts",prompts);e.target.reset();renderPrompts();};
try{
  $("app").classList.remove("sidebar-open");
  cur=chats.find(c=>!c.archived)?.id??chats[0]?.id??null;
  renderList();
  renderChat();
  loadModels();
}catch(error){
  $("mname").textContent=`App startup error: ${error.message}`;
  console.error(error);
}

if("serviceWorker" in navigator){navigator.serviceWorker.register("sw.js").catch(()=>{});}
