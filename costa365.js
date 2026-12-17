/* Public SPA client. Authorization Code + PKCE, transient access token only. */
window.Costa365=(()=>{
'use strict';
const tenant='studiolegaletfc.onmicrosoft.com',authority='https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0/';
const base='https://graph.microsoft.com/v1.0/me',encoder=new TextEncoder();
const redirect=location.origin+location.pathname;
const q=id=>document.getElementById('ms'+id);
const status=t=>q('Status').textContent=t;
const b64=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const digest=s=>crypto.subtle.digest('SHA-256',encoder.encode(s));
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
const stateKey='costa365.auth.v1';
let token='',expiry=0,drive=false,busy=false,index=[],generation=0;
const api={events:null,at:'',start,show,logout};
const params=new URLSearchParams(location.hash.slice(1));
if(params.has('code')||params.has('error'))history.replaceState(null,'',location.pathname);
function show(){
  if(!q('Panel').open)q('Panel').showModal();
}
async function login(){
  if(location.protocol!=='https:')return status('È necessario il sito HTTPS della Companion.');
  const id=q('Client').value.trim();
  if(!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id))return status('Verifica l’ID applicazione Microsoft.');
  const verifier=random(),state=random(),useDrive=q('Drive').checked;
  const scope='User.Read Calendars.ReadBasic'+(useDrive?' Files.ReadWrite.AppFolder':'');
  const challenge=b64(await digest(verifier));
  sessionStorage.setItem(stateKey,JSON.stringify({id,scope,state,verifier,useDrive,at:Date.now()}));
  localStorage.setItem('costa365.client',id);
  location.assign(authority+'authorize?'+new URLSearchParams({client_id:id,redirect_uri:redirect,response_type:'code',response_mode:'fragment',scope,state,code_challenge:challenge,code_challenge_method:'S256',prompt:'select_account'}));
}
async function json(url,bearer){
  if(!url.startsWith('https://graph.microsoft.com/v1.0/'))throw Error();
  const r=await fetch(url,{headers:{Authorization:'Bearer '+bearer,Prefer:'outlook.timezone="W. Europe Standard Time"'},cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});
  if(!r.ok)throw Error();
  return r.json();
}
async function list(path){
  let next=base+path,rows=[];
  while(next){
    const page=await json(next,token);
    rows.push(...page.value);
    next=page['@odata.nextLink'];
  }
  return rows;
}
async function authorize(){
  const auth=JSON.parse(sessionStorage.getItem(stateKey)||'null');
  sessionStorage.removeItem(stateKey);
  if(!auth||auth.state!==params.get('state')||!params.get('code')||Date.now()-auth.at>600000)throw Error();
  const response=await fetch(authority+'token',{method:'POST',cache:'no-store',redirect:'error',body:new URLSearchParams({grant_type:'authorization_code',code:params.get('code'),client_id:auth.id,redirect_uri:redirect,code_verifier:auth.verifier,scope:auth.scope})});
  if(!response.ok)throw Error();
  const result=await response.json();
  params.delete('code');
  const profile=await json(base+'?$select=userPrincipalName',result.access_token);
  const hash=Array.from(new Uint8Array(await digest(profile.userPrincipalName.toLowerCase()))).map(x=>x.toString(16).padStart(2,'0')).join('');
  if(hash!=='b0bddde9c111102b0790d425cf16bc0b52405f1f111b6b30d7be03cf5574f1c8')throw Error();
  drive=auth.useDrive;
  q('Drive').checked=drive;
  token=result.access_token;
  expiry=Date.now()+(result.expires_in-60)*1000;
  q('Files').hidden=!drive;
  await refresh();
}
function renderIndex(){
  const box=q('Index');box.replaceChildren();
  const needle=q('Filter').value.toLocaleLowerCase('it');
  for(const row of index){
    const text=['client','area','phase','status','rg_number','civil_rg','rgnr','authority'].map(k=>row[k]).filter(Boolean).join(' · ');
    if(!text.toLocaleLowerCase('it').includes(needle))continue;
    const p=document.createElement('p');p.textContent=text;box.append(p);
  }
}
async function download(g){
  const key=q('Key').value.trim().replaceAll('-','+').replaceAll('_','/');
  if(!key)return;
  const item=await json(base+'/drive/special/approot:/costa-mobile-v1.bin',token);
  const url=new URL(item['@microsoft.graph.downloadUrl']);
  if(url.protocol!=='https:'||item.size>16000000)throw Error();
  const response=await fetch(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
  if(!response.ok)throw Error();
  const bytes=new Uint8Array(await response.arrayBuffer()),header=bytes.slice(0,12);
  if(new TextDecoder().decode(header)!=='CostaMobile1')throw Error();
  const secret=await crypto.subtle.importKey('raw',Uint8Array.from(atob(key),x=>x.charCodeAt(0)),'AES-GCM',false,['decrypt']);
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(12,24),additionalData:header},secret,bytes.slice(24));
  const decoded=JSON.parse(new TextDecoder().decode(plain));
  if(g!==generation)return;
  index=decoded.rows;
  q('DriveAt').textContent='Indice dal PC · '+fmtDateTime(decoded.at)+' · '+index.length+' pratiche';
  renderIndex();
}
async function refresh(){
  if(busy)return;
  if(!token||Date.now()>=expiry){logout();return status('Accedi nuovamente a Microsoft.');}
  const g=generation;
  busy=true;status('Lettura di Outlook…');
  try{
    const calendars=(await list('/calendars?$select=id,name')).filter(c=>/^Studio Legale Costa · [0-9A-F]{8}$/.test(c.name));
    if(g!==generation)return;
    const select=q('Calendar'),old=select.value;
    select.replaceChildren(new Option('Seleziona calendario…',''));
    calendars.forEach(c=>select.add(new Option(c.name,c.id)));
    select.value=calendars.length===1?calendars[0].id:old;
    if(!select.value){status(calendars.length?'Scegli il calendario creato dal PC.':'Avvia prima la sincronizzazione dal PC.');return;}
    const now=costaClock();
    const range=new URLSearchParams({startDateTime:addDays(now.day,-1)+'T00:00:00Z',endDateTime:addDays(now.day,366)+'T00:00:00Z','$select':'id,start,end,subject,isAllDay,isCancelled','$top':'200'});
    const values=await list('/calendars/'+encodeURIComponent(select.value)+'/calendarView?'+range);
    if(g!==generation)return;
    const events=values.filter(x=>!x.isCancelled&&/^(Udienza|Appuntamento|Scadenza o attività|Impugnazione|Sessione di lavoro) · [A-F0-9]{8}$/.test(x.subject)).map(x=>({
      source_type:x.subject.startsWith('Udienza')?'HEARING':'EVENT',category:x.subject.split(' · ')[0].toUpperCase(),uid:'MS:'+x.id,title:x.subject,event_date:x.start.dateTime.slice(0,10),start_time:x.isAllDay?'':x.start.dateTime.slice(11,16),end_time:x.isAllDay?'':x.end.dateTime.slice(11,16)
    })).filter(e=>costaFuture(e,now)).sort(eventSort);
    api.events=events;api.at=fmtDateTime(new Date());
    const box=q('Results');box.replaceChildren();
    for(const e of events){const p=document.createElement('p');p.textContent=[fmtDate(e.event_date),e.start_time||'Tutto il giorno',e.title].join(' · ');box.append(p);}
    status('Outlook letto il '+api.at+' · '+events.length+' impegni futuri');
    if(snapshot)renderAll();
  }catch{if(g===generation)status('Outlook non aggiornato. Controlla accesso, calendario e rete.');}
  finally{
    if(g===generation&&drive&&q('Key').value){
      try{await download(g);}catch{if(g===generation){index=[];renderIndex();q('DriveAt').textContent='Verifica la chiave e il primo invio da OneDrive.';}}
    }
    busy=false;
  }
}
function logout(){
  generation++;token='';expiry=0;drive=false;api.events=null;index=[];
  q('Key').value='';q('Filter').value='';q('Files').hidden=true;q('DriveAt').textContent='';
  q('Results').replaceChildren();q('Calendar').replaceChildren();renderIndex();
  sessionStorage.removeItem(stateKey);status('Sessione locale chiusa.');
  if(snapshot)renderAll();
}
async function start(){
  document.querySelectorAll('[data-ms-open]').forEach(b=>b.onclick=show);
  q('Close').onclick=()=>q('Panel').close();
  q('Client').value=localStorage.getItem('costa365.client')||'';
  q('Login').onclick=()=>login().catch(()=>status('Verifica HTTPS e impostazioni del browser.'));
  q('Refresh').onclick=refresh;q('Calendar').onchange=refresh;q('Logout').onclick=logout;
  q('Filter').oninput=renderIndex;
  q('Key').oninput=()=>{generation++;index=[];renderIndex();q('DriveAt').textContent='';};
  if(params.has('code')||params.has('error')){
    show();
    try{await authorize();}catch{logout();status('Accesso non confermato. Controlla account personale, consenso e indirizzo di ritorno.');}
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&token)refresh();});
  setInterval(()=>{if(token&&Date.now()>=expiry)logout();else if(token&&!document.hidden)refresh();},300000);
}
return api;
})();
