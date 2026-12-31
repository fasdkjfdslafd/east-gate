'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const state=()=>({venue:$('venue').value,day:$('day').value,sample:$('sample').value});
 const dayField=$('day');
 function check(args={}){
   const {venue,day,sample}={...state(),...args};
   if(!Planner.valid(day)||day<dayField.min||day>dayField.max)throw Error($('date-range').textContent);
   const records=makeRecords(sample);
   return {...Planner.plan(records,{venue,day,route:'E'}),sample,records};
 }
 window.EastGate=Object.freeze({current:state,check});
 const label={closed:'Closure listed',conflict:'Notices disagree',undated:'Dates missing',missing:'No current map',ambiguous:'Maps disagree',unverified:'Ramp unverified',clear:'Confirm with venue',unrelated:'No notice for this hall',empty:'No bulletin available'};
 const dayLabel={closed:'Closed',conflict:'Conflict',undated:'Dates?',missing:'Map?',ambiguous:'Maps?',unverified:'Ramp?',clear:'Check',unrelated:'Check',empty:'Check'};
 const pretty=(s,y=false)=>s?new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',day:'numeric',month:'short',...(y?{year:'numeric'}:{})}):'?';
 const node=(tag,text,cl)=>{let c=document.createElement(tag);c.textContent=text??'';if(cl)c.className=cl;return c};
 const dates=row=>{
   if(!row.from||!row.to)return 'Dates missing';
   if(row.from===row.to)return pretty(row.from);
   return pretty(row.from)+'–'+(row.from.slice(0,7)===row.to.slice(0,7)?Number(row.to.slice(8)):pretty(row.to));
 };
 const list=rows=>rows.map(r=>r.id).join(' and ');
 function explain(x){
   const notices=x.records.notices;
   const active=notices.filter(r=>x.matched.includes(r.id));
   if(x.status==='conflict'){
     return list(active.filter(r=>r.state==='closed'))+' says closed. '+
       list(active.filter(r=>r.state==='open'))+' says open for the same gate on '+pretty(x.day)+'.';
   }
   if(x.status==='undated'){
     return x.undated.join(' and ')+' has no work dates. Ask whether the closure affects '+pretty(x.day)+'.';
   }
   if(x.status==='closed'){
     if(x.mapStatus!=='ramp'||!x.guideIds.length)return list(active)+' lists a closure. Ask for an up-to-date route map before making plans.';
     const later=notices.filter(r=>r.state==='closed'&&r.venue===x.venue&&r.route===x.route&&
       r.from>x.day&&x.followUp&&r.from<x.followUp);
     if(later.length)return list(active)+' covers '+dates(active[0])+'. '+later[0].id+' adds '+dates(later[0])+'.';
     return x.guideIds[0]+' shows a ramp, but '+active[0].id+' closes the east gate on '+dates(active[0])+'.';
   }
   if(x.status==='missing'){
     const guide=x.records.guides.find(r=>r.venue===x.venue&&r.route===x.route&&r.to&&r.to<x.day);
     return guide?guide.id+' expired on '+pretty(guide.to)+'. Ask for a current route to your seat.':x.mapReason;
   }
   if(x.status==='unrelated'){
     const other=notices[0].venue;
     return list(notices)+(notices.length===1?' applies':' apply')+' only to Hall '+other+'. Check Hall '+x.venue+' separately.';
   }
   if(x.status==='clear'&&!active.length){
     return list(notices)+(notices.length===1?' doesn’t':' don’t')+' cover '+pretty(x.day)+'. The ramp alone cannot confirm entry.';
   }
   return x.noticeReason;
 }
 // Compare consecutive visitor selections. Replaying a cue with the same inputs
 // keeps the last comparison visible. This history never affects the planner.
 let previous,ready=false;
 function comparison(x){
   const old=previous;
   if(old&&old.venue===x.venue&&old.day===x.day&&old.sample===x.sample)return;
   const change=$('change');
   const reason=explain(x);
   let from,to,caption='';
   if(old){
     if(old.venue!==x.venue){
       from='Hall '+old.venue;to='Hall '+x.venue;
     }else if(old.day!==x.day){
       caption='Show date';from=pretty(old.day);to=pretty(x.day);
     }else if(old.followUp!==x.followUp){
       caption='Date to ask about';from=old.followUp?pretty(old.followUp):'On hold';to=x.followUp?pretty(x.followUp):'On hold';
     }else if(old.status!==x.status){
       from=label[old.status];to=label[x.status];
     }
   }
   change.replaceChildren();
   if(from){
     if(caption)change.append(node('span',caption,'change-label'));
     const arrow=node('span','→','arrow');
     arrow.setAttribute('aria-hidden','true');
     change.append(node('span',from),arrow,node('span',' to ','sr'),node('strong',to));
   }else change.append(node('strong','Why ask?'));
   $('why').replaceChildren(...reason.split(/(Map-[AB]|Works-\d+|Update-\d+)/g)
     .map((s,i)=>i%2?node('b',s,'keep'):document.createTextNode(s)));
   if(ready){
     const summary=from?(caption?caption+' changed from ':'Changed from ')+from+' to '+to+'. ':
       'Hall '+x.venue+', '+pretty(x.day,true)+'. ';
     const followUp=x.followUp&&to!==pretty(x.followUp)?' Ask about '+pretty(x.followUp)+'.':'';
     $('update').textContent=summary+reason+followUp+
       (old?.question===x.question?' The question is unchanged.':' The box office question has been updated.');
   }
   ready=true;
   previous=x;
 }
 function render(){
   let x;
   try{x=check()}catch(e){
     $('issue').textContent=e.message;
     dayField.setAttribute('aria-invalid',String(!dayField.validity.valid));
     $('result').hidden=true;
     $('update').textContent='';
     previous=null;
     return;
   }
   dayField.removeAttribute('aria-invalid');
   $('issue').textContent='';$('result').hidden=false;
   const parts=x.question.split(/(\d{4}-\d\d-\d\d|Works-\d+|Update-\d+)/g);
   $('ask').replaceChildren(...parts.map((s,i)=>i%2?node('span',s,'keep'):document.createTextNode(s)));
   if($('copy-result').textContent!=='You decide whether to send it.')$('copy-result').textContent='You decide whether to send it.';
   $('label').textContent=label[x.status];$('symbol').textContent=x.status==='closed'?'×':'?';
   $('fig').textContent='Hall '+x.venue+'   /   East gate   /   '+pretty(x.day,true);
   $('facts').replaceChildren();
   for(const item of [...x.records.guides.filter(z=>z.venue===x.venue),...x.records.notices]){
    const ex=x.excluded.find(z=>z.id===item.id);
    const entry=node('div','','entry'),txt=node('div'),isMap=item.equipment!=null;
    const title=isMap?(item.equipment==='ramp'?'A ramp is marked on the map':'Ramp needs verification'):item.state==='closed'?'East gate closed for works':'East gate listed as open';
    const info=dates(item);
    entry.append(node('span',item.id,'book '+(ex?'dim':!isMap&&item.state==='closed'?'warn':'')),txt);
    const later=ex&&item.venue===x.venue&&item.route===x.route&&item.from>x.day&&item.from<=x.window.at(-1).day;
    const reason=ex&&!later?(item.venue!==x.venue?'Other hall':item.to<x.day?'Ended before show date':'Starts after show date'):'';
    txt.append(node('b',(later?'Later this week · ':ex?'Excluded · ':'')+title),node('p','Hall '+item.venue+'  ·  '+info+(reason?'  ·  '+reason:'')));
    $('facts').append(entry);
   }
   $('week').replaceChildren();
   $('selected-day').textContent='Show date · '+pretty(x.day,true);
   for(const wd of x.window){
    const cell=node('li','',wd.status);
    if(wd.day===x.day){
      cell.classList.add('show-day');
      cell.append(node('span','Selected show date, ','sr'));
    }
    cell.append(node('b',pretty(wd.day)),node('span',dayLabel[wd.status]),node('span','. '+wd.mapReason+' '+wd.noticeReason,'sr'));
    $('week').append(cell)
   }
   $('next').textContent=x.followUp?'Next date to ask about  ·  '+pretty(x.followUp,true):x.status==='undated'?'Ask for the work dates first.':x.status==='conflict'?'Resolve the conflict before choosing a date.':x.status==='missing'?'Ask for an up-to-date map.':x.status==='unrelated'?'Confirm entry with Hall '+x.venue+'.':'Ask the venue about your chosen date.';
   comparison(x);
   const names=x.excluded.filter(z=>x.records.notices.some(r=>r.id===z.id)).map(z=>z.id);
   $('trace-text').textContent=names.length?'Excluded for '+pretty(x.day)+' at Hall '+x.venue+' · '+names.join(', ')+'. Each day is checked separately.':'The map and the work notices are checked independently for your date and entrance.';
   $('map-evidence').textContent=x.mapReason;
   $('notice-evidence').textContent=x.noticeReason;
   $('desk-evidence').textContent=x.followUp?'Ask for another entrance. The next date with no listed closure is '+pretty(x.followUp)+'.':x.status==='conflict'?'Ask which bulletin applies and where to enter. No alternative date offered.':'Confirm the route directly. No alternative date offered.';
   $('proof').textContent=JSON.stringify(x,null,2);
 }
 for(const id of ['venue','day','sample'])$(id).addEventListener('change',render);
 $('copy').setAttribute('aria-describedby','ask');
 $('copy').addEventListener('click',async()=>{
   const text=$('ask').textContent;
   try{await navigator.clipboard.writeText(text);$('copy-result').textContent='Copied. No message sent.'}
   catch{const range=document.createRange();range.selectNodeContents($('ask'));const selection=getSelection();selection.removeAllRanges();selection.addRange(range);$('copy-result').textContent='Question selected. Use your device’s Copy command.'}
 });
 render();
})();
