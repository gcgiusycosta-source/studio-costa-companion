const $=id=>document.getElementById(id);
function plannerLocalToday(){return CompanionCore.localDate();}
let snapshot=null;
let activeView="homeView";
let agendaMode="week";
let agendaSelectedDay="";
let homeMode="week";
let homeSelectedDate="";
let homeAnchorDate="";
let localTasks=[];
let pendingMobileActions=[];
let checklistMode="todo";
let hearingMode="list";
let hearingSelectedDay="";
let activePracticeFilter="all";
let activeTool="codes";

// Tutti i dati persistenti sensibili passano esclusivamente da CompanionStorage.
const {dbGet,dbSet,storeAll,storePut,storeDelete}=CompanionStorage;
function uid(){return (crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(16).slice(2)}`)}
function deviceId(){
  let value=localStorage.getItem("studioCostaDeviceId");
  if(!value){value=`iphone-${uid()}`;localStorage.setItem("studioCostaDeviceId",value)}
  return value;
}

const COMPANION_BUILD=COMPANION_VERSION;
async function invalidateOldAppShell(){
  const key="studioCostaCompanionBuild";
  if(localStorage.getItem(key)===COMPANION_BUILD)return;
  // Non cancellare a mano la cache del service worker: la nuova versione si
  // attiva solo dopo precache completo e conferma dell'utente.
  localStorage.setItem(key,COMPANION_BUILD);
}


let _companionSWRegistration=null;
let _companionSWListening=false;
let _companionUserRequestedReload=false;
function companionShowPendingUpdate(registration){
  if(!registration?.waiting)return;
  const notice=$("updateNotice");
  if(notice)notice.classList.remove("hidden");
}
function companionNetworkStatus(){
  const node=$("networkStatus");
  if(!node)return;
  const online=navigator.onLine;
  node.textContent=online?"Rete attiva":"Offline";
  node.classList.toggle("is-offline",!online);
}
async function ensureOfflineShell(){
  companionNetworkStatus();
  if(!location.protocol.startsWith("http")||!("serviceWorker" in navigator))return false;
  const registration=await navigator.serviceWorker.register(
    "service-worker.js?v="+encodeURIComponent(COMPANION_BUILD),{scope:"./",updateViaCache:"none"}
  );
  _companionSWRegistration=registration;
  if(!_companionSWListening){
    _companionSWListening=true;
    navigator.serviceWorker.addEventListener("controllerchange",()=>{
      if(_companionUserRequestedReload)location.reload();
    });
    window.addEventListener("online",companionNetworkStatus);
    window.addEventListener("offline",companionNetworkStatus);
  }
  if(!registration._companionWatching){
    registration._companionWatching=true;
    registration.addEventListener("updatefound",()=>{
      const installing=registration.installing;
      if(!installing)return;
      installing.addEventListener("statechange",()=>{
        if(installing.state==="installed"&&navigator.serviceWorker.controller)companionShowPendingUpdate(registration);
      });
    });
  }
  companionShowPendingUpdate(registration);
  await registration.update().catch(()=>{});
  companionShowPendingUpdate(registration);
  await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(new Error("Modalità offline non ancora pronta")),12000))]);
  return true;
}
function companionApplyUpdate(){
  const registration=_companionSWRegistration;
  if(!registration?.waiting)return;
  const pending=pendingMobileActions.filter(a=>a.sync_status!=="IMPORTATA_DAL_GESTIONALE").length;
  const message=pending
    ?`Sono presenti ${pending} modifiche ancora da riportare al desktop. I dati registrati non saranno cancellati, ma prima di aggiornare è prudente esportare le modifiche e salvare eventuali campi aperti. Continuare?`
    :"Hai salvato le modifiche che stavi scrivendo? L'app verrà riaperta nella nuova versione, senza cancellare i dati locali.";
  if(!confirm(message))return;
  _companionUserRequestedReload=true;
  registration.waiting.postMessage({type:"ACTIVATE_UPDATE"});
}

function updateOfflineStatus(ready){
  const label=$("syncStatus");
  if(!label||!snapshot)return;
  const base=`Ultimo aggiornamento: ${fmtDateTime(snapshot.generated_at)}`;
  label.textContent=ready?`${base} · Disponibile offline`:`${base} · Offline non ancora pronto`;
  const warning=$("offlineWarning");
  if(warning){
    warning.textContent=ready?"":"Archivio salvato sul dispositivo. La modalità offline non è ancora pronta: mantieni la connessione finché l’app non indica Disponibile offline.";
    warning.classList.toggle('hidden',!!ready);
  }
}
function refreshOfflineAvailability(){
  // Import and persistence have already succeeded; cache failure must not report data loss.
  ensureOfflineShell().then(updateOfflineStatus).catch(()=>updateOfflineStatus(false));
}

function base64UrlToBytes(value){
  if(typeof value!=="string"||!value){
    throw new Error("File SCM1 non valido.");
  }
  let base64=value.replace(/-/g,"+").replace(/_/g,"/");
  while(base64.length%4!==0) base64+="=";
  const binary=atob(base64);
  return Uint8Array.from(binary,char=>char.charCodeAt(0));
}
const b64bytes=base64UrlToBytes;

async function decryptCompanion(packageData){
  // Gli aggiornamenti correnti del gestionale usano il formato SCM0 senza password.
  // I pacchetti storici SCM1 non sono decifrabili senza la password originale.
  if(packageData?.format!=='SCM0')throw Error('Formato non supportato: riesportare .scmobile dal gestionale aggiornato.');
  const parsed=await decodePlainExchange(packageData,'SCM0');
  const archiveData=
    parsed&&parsed.data&&typeof parsed.data==="object"
      ? parsed.data
      : parsed;

  if(!archiveData||typeof archiveData!=="object"){
    throw new Error("Struttura dati non riconosciuta.");
  }

  const hasPractices=Array.isArray(archiveData.practices);
  const hasEvents=Array.isArray(archiveData.events);
  if(!hasPractices||!hasEvents){
    throw new Error("Struttura dati non riconosciuta.");
  }

  const normalized={
    formatVersion:Number(parsed?.formatVersion||1),
    exportedAt:parsed?.exportedAt||parsed?.generated_at||packageData.exportedAt||"",
    source:parsed?.source||"Studio Legale Costa",
    archiveId:parsed?.archiveId||parsed?.archive_id||packageData.archiveId||"",
    plannerWindows:Array.isArray(archiveData.plannerWindows)?archiveData.plannerWindows:[],
    plannerBlocks:Array.isArray(archiveData.plannerBlocks)?archiveData.plannerBlocks:[],
    plannerBlockExceptions:Array.isArray(archiveData.plannerBlockExceptions)?archiveData.plannerBlockExceptions:[],
    plannerProfileSettings:archiveData.plannerProfileSettings||{},
    plannerComputedDays:Array.isArray(archiveData.plannerComputedDays)?archiveData.plannerComputedDays:[],
    plannerTaskTargets:Array.isArray(archiveData.plannerTaskTargets)?archiveData.plannerTaskTargets:[],
    plannerUndatedTasks:Array.isArray(archiveData.plannerUndatedTasks)?archiveData.plannerUndatedTasks:[],
    plannerChecklistEstimates:Array.isArray(archiveData.plannerChecklistEstimates)?archiveData.plannerChecklistEstimates:[],
    plannerChecklistSessions:Array.isArray(archiveData.plannerChecklistSessions)?archiveData.plannerChecklistSessions:[],
    scadenze:archiveData.scadenze&&archiveData.scadenze.schema==='STUDIO_COSTA_SCADENZE'?archiveData.scadenze:null,
    practices:archiveData.practices,
    events:archiveData.events,
    tasks:Array.isArray(archiveData.tasks)?archiveData.tasks:[],
    deadlines:Array.isArray(archiveData.deadlines)?archiveData.deadlines:[],
    documents:Array.isArray(archiveData.documents)?archiveData.documents:[],
    folderDocuments:Array.isArray(archiveData.folderDocuments)?archiveData.folderDocuments:[],
    checklists:Array.isArray(archiveData.checklists)?archiveData.checklists:[],
    checklistItems:Array.isArray(archiveData.checklistItems)?archiveData.checklistItems:[],
    hearingPlans:Array.isArray(archiveData.hearingPlans)?archiveData.hearingPlans:[],
    hearingChecklistItems:Array.isArray(archiveData.hearingChecklistItems)?archiveData.hearingChecklistItems:[],
    creset:Array.isArray(archiveData.creset)?archiveData.creset:[],
    legalLibrary:Array.isArray(archiveData.legalLibrary)?archiveData.legalLibrary:[],
    plugins:Array.isArray(archiveData.plugins)?archiveData.plugins:[],
    companion_schema:Number(archiveData.companion_schema||1),
    companion_version:archiveData.companion_version||"",
    capabilities:Array.isArray(archiveData.capabilities)?archiveData.capabilities:[],
    controlled_writeback:Boolean(archiveData.controlled_writeback)
  };


  if(normalized.practices.length===0){
    throw new Error("Archivio valido ma privo di pratiche.");
  }
  return normalized;
}

async function importCompanionFile(file,password){
  if(!file){
    throw new Error("Seleziona prima il file .scmobile esportato dal gestionale.");
  }

  let packageData;
  try{
    packageData=JSON.parse(await file.text());
  }catch(_){
    throw new Error("File SCM1 non valido.");
  }

  if(packageData?.format==='SCM1')throw new Error('File storico cifrato: riesportare il file .scmobile dal gestionale aggiornato. Il nuovo formato SCM0 non richiede password.');
  const decoded=await decryptCompanion(packageData);
  const candidate={
    generated_at:decoded.exportedAt,
    archive_id:decoded.archiveId,
    plannerWindows:decoded.plannerWindows,
    plannerBlocks:decoded.plannerBlocks,
    plannerBlockExceptions:decoded.plannerBlockExceptions,
    plannerProfileSettings:decoded.plannerProfileSettings,
    plannerComputedDays:decoded.plannerComputedDays,
    plannerTaskTargets:decoded.plannerTaskTargets,
    plannerUndatedTasks:decoded.plannerUndatedTasks,
    plannerChecklistEstimates:decoded.plannerChecklistEstimates,
    plannerChecklistSessions:decoded.plannerChecklistSessions,
    scadenze:decoded.scadenze,
    practices:decoded.practices,
    events:decoded.events,
    tasks:decoded.tasks,
    deadlines:decoded.deadlines,
    documents:decoded.documents,
    folderDocuments:decoded.folderDocuments,
    checklists:decoded.checklists,
    checklistItems:decoded.checklistItems,
    hearingPlans:decoded.hearingPlans,
    hearingChecklistItems:decoded.hearingChecklistItems,
    creset:decoded.creset,
    legalLibrary:decoded.legalLibrary,
    plugins:decoded.plugins,
    companion_schema:decoded.companion_schema,
    companion_version:decoded.companion_version,
    capabilities:decoded.capabilities,
    controlled_writeback:decoded.controlled_writeback
  };

  await dbSet("snapshot",candidate);
  snapshot=candidate;
  await reconcilePendingActions(candidate);
  refreshOfflineAvailability();
  return candidate;
}

function openImportScreen(){
  $("pairError").textContent="";
  $("pairScreen").classList.remove("hidden");
  $("emptyScreen").classList.add("hidden");
  $("app").classList.add("hidden");
}
async function decryptEnvelope(envelope){
  const keyBytes=b64bytes(envelope.key);
  const key=await crypto.subtle.importKey("raw",keyBytes,{name:"AES-GCM"},false,["decrypt"]);
  const plain=await crypto.subtle.decrypt(
    {
      name:"AES-GCM",
      iv:b64bytes(envelope.nonce),
      additionalData:new TextEncoder().encode("STUDIO-COSTA-SNAPSHOT-V1")
    },
    key,
    b64bytes(envelope.payload)
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
function pairToken(){
  const queryToken=new URLSearchParams(location.search).get("token")||"";
  return document.querySelector('meta[name="pair-token"]')?.content||queryToken||localStorage.getItem("studioPairToken")||"";
}
async function loadCached(){
  const cached=await dbGet("snapshot");
  localTasks=await storeAll("local_tasks");
  pendingMobileActions=await storeAll("pending_mobile_actions");
  if(cached){snapshot=cached;return true}
  return false;
}

function fmtDate(value){
  if(!value)return "";
  const d=new Date(value+"T12:00:00");
  if(Number.isNaN(d.getTime()))return value;
  return new Intl.DateTimeFormat("it-IT",{day:"2-digit",month:"2-digit",year:"numeric"}).format(d);
}
function fmtDateTime(value){
  if(!value)return "—";
  const d=new Date(value);
  if(Number.isNaN(d.getTime()))return value;
  return new Intl.DateTimeFormat("it-IT",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"}).format(d);
}
function fmtWeekday(value){
  if(!value)return "";
  const d=new Date(value+"T12:00:00");
  if(Number.isNaN(d.getTime()))return "";
  return new Intl.DateTimeFormat("it-IT",{weekday:"long"}).format(d);
}
function isoDate(value){
  if(!value)return "";
  const text=String(value);
  const match=text.match(/\d{4}-\d{2}-\d{2}/);
  if(match)return match[0];
  const d=new Date(value);
  return Number.isNaN(d.getTime())?"":d.toISOString().slice(0,10);
}
function companionDateDisplay(id){
  const input=$(id),label=$(id+'Text');
  if(input&&label)label.textContent=fmtDate(input.value||plannerLocalToday());
}
function companionClock(value){
  const text=String(value||'').trim(),match=/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/.exec(text);
  return match&&Number(match[1])<24&&Number(match[2])<60?match[1].padStart(2,'0')+':'+match[2]:text;
}
function calendarLookup(){
  const statuses=new Map(), planning=new Map(), steps=new Map();
  for(const action of pendingMobileActions){
    const id=String(action.task_id??action.target_id);
    if(["task_status","complete_task","reopen_task"].includes(action.action_type))statuses.set(id,action);
    if(action.action_type==="deadline_planning_time")planning.set(id+"|"+action.due_date,action);
  }
  for(const row of snapshot?.scadenze?.deadline_rows||[]){
    const id=String(row.task_id);
    if(!steps.has(id))steps.set(id,row.kind);
  }
  return {statuses,planning,steps};
}

function normalizeCalendarItem(item,sourceType,lookup=calendarLookup()){
  const eventDate=isoDate(item.event_date||item.date||item.due_date||item.deadline_date||item.start_date||item.data);
  const category=(item.category||item.type||item.kind||(sourceType==="DEADLINE"?"SCADENZA":sourceType==="TASK"?"ATTIVITA":"IMPEGNO")).toString().toUpperCase();
  const taskId=item.source_id??item.task_id??item.id;
  const id=String(taskId);
  const isTask=["TASK","DEADLINE"].includes(item.source_type||sourceType);
  const pendingTask=isTask&&lookup.statuses.get(id);
  const pendingPlanning=item.planning_time&&lookup.planning.get(id+"|"+eventDate);
  const planningTime = pendingPlanning?.target_time || item.planning_time;
  return {
    ...item,
    deadline_step_kind:(isTask&&lookup.steps.get(id))||'',
    event_date:eventDate,
    start_time:companionClock(planningTime||item.start_time||item.time||item.ora||""),
    end_time:companionClock(planningTime && planningTime!==item.start_time ? "" : item.end_time||""),
    title:item.title||item.name||item.description||item.oggetto||(category==="SCADENZA"?"Scadenza":"Attività"),
    category,
    source_type:item.source_type||sourceType,
    practice_id:item.practice_id||item.pratica_id||item.practiceId||"",
    status:pendingTask?.new_status||item.status||""
  };
}

function calendarItems(){
  const lookup=calendarLookup();
  const raw=[
    ...(snapshot?.events||[]).map(i=>normalizeCalendarItem(i,i.source_type||"EVENT",lookup)),
    ...(snapshot?.tasks||[]).map(i=>normalizeCalendarItem(i,"TASK",lookup)),
    ...(snapshot?.deadlines||[]).map(i=>normalizeCalendarItem(i,"DEADLINE",lookup)),
    ...localTasks.filter(i=>!["ELIMINATA","COMPLETATA"].includes(String(i.status||"").toUpperCase())).map(i=>
      normalizeCalendarItem({...i,category:i.category||"ATTIVITÀ",source_type:"LOCAL",event_date:i.date,start_time:i.start_time,end_time:i.end_time},"LOCAL",lookup)
    )
  ].filter(i=>i.event_date).filter(i=>{
    const st=String(i.status||"").toUpperCase().replaceAll("_"," ");
    if(i.source_type==="TASK"||i.source_type==="DEADLINE")return !["ANNULLATA","ANNULLATO","CANCELLATA","CANCELLATO","COMPLETATA","COMPLETATO","DEPOSITATA","DEPOSITATO","ARCHIVIATA","ARCHIVIATO","CHIUSA","CHIUSO"].includes(st);
    return !["ANNULLATA","CANCELLATA"].includes(st);
  });
  if(window.Costa365?.events){
    const today=costaClock().day;
    return [...raw.filter(i=>i.event_date<today||i.source_type==='LOCAL'),...Costa365.events];
  }
  const seen=new Set();
  return raw.filter(i=>{
    const key=[i.source_type,i.uid||i.source_id||i.task_id||i.id||"",i.event_date,i.start_time||"",i.title||"",i.practice_id||""].join("|");
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  });
}
// Calcoli di calendario eseguiti come date locali, senza conversioni UTC.
function addDays(dateString,days){return CompanionCore.addDays(dateString,days)}
function startOfWeek(dateString){return CompanionCore.startOfWeek(dateString)}
function monthBounds(dateString){return CompanionCore.monthBounds(dateString)}
function shiftPeriod(dateString,mode,step){return CompanionCore.shiftPeriod(dateString,mode,step)}

function escapeHtml(value){
  return String(value??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[m]));
}
function nonEmpty(value){
  if(value===null||value===undefined)return false;
  if(typeof value==="string")return value.trim()!=="";
  if(Array.isArray(value))return value.length>0;
  if(typeof value==="object")return Object.values(value).some(nonEmpty);
  return true;
}
function practiceById(id){
  return snapshot?.practices?.find(p=>String(p.id)===String(id));
}

function showApp(){
  $("pairScreen")?.classList.add("hidden");
  $("emptyScreen")?.classList.add("hidden");
  $("app")?.classList.remove("hidden");
  const syncText=`Ultimo aggiornamento importato: ${fmtDateTime(snapshot.generated_at)}`;
  if($("syncStatus"))$("syncStatus").textContent=syncText;
  if($("headerSync"))$("headerSync").textContent=fmtDateTime(snapshot.generated_at);
  if($("agendaDate"))$("agendaDate").value=plannerLocalToday();
  if($("hearingDate"))$("hearingDate").value=plannerLocalToday();
  populatePracticeSelect();
  document.body.dataset.activeView = activeView || "homeView";
  renderAll();
  updatePendingIndicator();
  refreshOfflineAvailability();
}

function switchView(target){
  if(target==="agendaView")target="plannerView";
  activeView=target;
  document.body.dataset.activeView=target;
  document.querySelectorAll(".view").forEach(v=>v.classList.toggle("hidden",v.id!==target));
  document.querySelectorAll(".bottom-nav button").forEach(b=>{const active=b.dataset.target===target;b.classList.toggle("active",active);if(active)b.setAttribute("aria-current","page");else b.removeAttribute("aria-current")});
  document.querySelectorAll("[data-top-target]").forEach(b=>b.classList.toggle("active",b.dataset.topTarget===target));
  const titles={assistantView:"Assistente Digitale",scadenzeView:"Scadenze",homeView:"Home",hearingsView:"Udienze",agendaView:"Agenda",plannerView:"Agenda",checklistsView:"Checklist",practicesView:"Pratiche",toolsView:"Strumenti",searchView:"Ricerca"};
  if($("pageTitle"))$("pageTitle").textContent=titles[target]||"Studio Legale Costa";
  if(target==="homeView")renderHome();
  if(target==="assistantView")renderCompanionAssistant();
  if(target==="scadenzeView")renderScadenze();
  if(target==="hearingsView")renderHearings();
  if(target==="agendaView")renderAgenda();
  if(target==="plannerView")renderMobilePlanner($("plannerDate")?.value||plannerLocalToday(),calendarItems().sort(eventSort));
  if(target==="checklistsView")renderChecklists();
  if(target==="practicesView")renderPractices();
  if(target==="toolsView")renderPlugins();
  if(target==="searchView")renderGlobalSearch();
  window.scrollTo({top:0,behavior:window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"});
}

async function makePlainExchange(payload,format){
  const text=JSON.stringify(payload);
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return {format,formatVersion:1,encrypted:false,payload:text,sha256:Array.from(new Uint8Array(hash)).map(v=>v.toString(16).padStart(2,'0')).join('')};
}
async function decodePlainExchange(data,format){
  if(data?.format!==format||data.formatVersion!==1||typeof data.payload!=='string')throw new Error('Formato non valido');
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data.payload));
  const digest=Array.from(new Uint8Array(hash)).map(v=>v.toString(16).padStart(2,'0')).join('');
  if(digest!==data.sha256)throw new Error('Checksum del file non valido');
  return JSON.parse(data.payload);
}
