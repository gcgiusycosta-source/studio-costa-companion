function costaClock(){
  const p=Object.fromEntries(new Intl.DateTimeFormat('it-IT',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return {day:p.year+'-'+p.month+'-'+p.day,hm:p.hour+':'+p.minute};
}
function costaFuture(row,now){
  return row.event_date>now.day || (row.event_date===now.day && (!row.start_time || companionClock(row.start_time)>now.hm));
}
