let costaMode='oggi';
function initializeCompanionAssistant(){
  document.querySelectorAll('[data-assistant-mode]').forEach(b=>b.onclick=()=>{
    costaMode=b.dataset.assistantMode;
    document.querySelectorAll('[data-assistant-mode]').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b))});
    renderCompanionAssistant();
  });
}
function renderCompanionAssistant(){
  const box=$('assistantCompanionResults'),now=costaClock();
  if(!box)return;
  box.replaceChildren();
  $('assistantSnapshotAt').textContent=window.Costa365?.events?'Agenda Outlook · '+Costa365.at:'Archivio locale · '+fmtDateTime(snapshot?.generated_at);
  const rows=calendarItems().filter(e=>costaFuture(e,now)).filter(e=>{
    if(costaMode==='udienze')return eventKind(e)==='UDIENZA'&&e.event_date<=addDays(now.day,7);
    if(costaMode==='oggi')return e.event_date===now.day;
    return (costaMode==='memorie'?/memori/i:/liquidaz/i).test(e.title||'');
  }).sort(eventSort);
  if(!rows.length)box.textContent=window.Costa365?.events&&['memorie','liquidazioni'].includes(costaMode)?'Outlook contiene titoli generici. Consulta il fascicolo per i dettagli.':'Nessun impegno futuro trovato per questo filtro.';
  rows.forEach(e=>{
    const d=document.createElement('p');
    d.textContent=[fmtDate(e.event_date),e.start_time,e.title].filter(Boolean).join(' · ');
    if(e.practice_id&&practiceById(e.practice_id)){
      const b=document.createElement('button');b.textContent='Apri fascicolo';b.onclick=()=>openPractice(e.practice_id);d.append(b);
    }
    if(e.source_type==='LOCAL'){
      const b=document.createElement('button');b.textContent='Completa';b.onclick=()=>completeLocalTask(e.id);d.append(b);
    }
    box.append(d);
  });
}
