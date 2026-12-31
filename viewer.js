'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const state=()=>({venue:$('venue').value,day:$('day').value,sample:$('sample').value});
 function check(args={}){
   const {venue,day,sample}={...state(),...args};
   const records=makeRecords(sample);
   return {...Planner.plan(records,{venue,day,route:'E'}),sample,records};
 }
 window.EastGate=Object.freeze({current:state,check});
 const label={closed:'Closure listed',conflict:'Notices disagree',undated:'Dates missing',missing:'No current map',ambiguous:'Maps disagree',unverified:'Ramp unverified',clear:'Confirm with venue',unrelated:'No notice for this hall',empty:'No bulletin available'};
 const dayLabel={closed:'Closed',conflict:'Conflict',undated:'Dates?',missing:'Map?',ambiguous:'Maps?',unverified:'Ramp?',clear:'Check',unrelated:'Check',empty:'Check'};
 const pretty=(s,y=false)=>s?new Date(s+'T12:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',day:'numeric',month:'short',...(y?{year:'numeric'}:{})}):'?';
 const node=(tag,text,cl)=>{let c=document.createElement(tag);c.textContent=text??'';if(cl)c.className=cl;return c};
 function render(){
   let x;
   try{x=check()}catch(e){$('issue').textContent=e.message;$('issue').hidden=false;$('result').hidden=true;return}
   $('issue').hidden=true;$('result').hidden=false;
   const parts=x.question.split(/(\d{4}-\d\d-\d\d|Works-\d+|Update-\d+)/g);
   $('ask').replaceChildren(...parts.map((s,i)=>i%2?node('span',s,'keep'):document.createTextNode(s)));
   $('copy-result').textContent='You decide whether to send it.';
   $('label').textContent=label[x.status];$('symbol').textContent=x.status==='closed'?'×':'?';
   $('fig').textContent='Hall '+x.venue+'   /   East gate   /   '+pretty(x.day,true);
   $('facts').replaceChildren();
   for(const item of [...x.records.guides.filter(z=>z.venue===x.venue),...x.records.notices]){
    const ex=x.excluded.find(z=>z.id===item.id);
    const entry=node('div','','entry'),txt=node('div'),isMap=item.equipment!=null;
    const title=isMap?(x.mapStatus==='ramp'?'A ramp is marked on the map':'Ramp needs verification'):item.state==='closed'?'East gate closed for works':'East gate listed as open';
    const info=item.from&&item.to?pretty(item.from)+' – '+pretty(item.to):'Start and end dates missing';
    entry.append(node('span',item.id,'book '+(ex?'dim':!isMap&&item.state==='closed'?'warn':'')),txt);
    const later=ex&&item.venue===x.venue&&item.from>x.day&&item.from<=x.window.at(-1).day;
    txt.append(node('b',(later?'Later this week · ':ex?'Excluded · ':'')+title),node('p','Hall '+item.venue+'  ·  '+info+(ex&&!later?'  ·  '+ex.reason:'')));
    $('facts').append(entry);
   }
   $('week').replaceChildren();
   for(const wd of x.window){
    const cell=node('li','',wd.status);cell.append(node('b',pretty(wd.day)),node('span',dayLabel[wd.status]));
    cell.setAttribute('aria-label',pretty(wd.day,true)+', '+label[wd.status]+'. '+wd.mapReason+' '+wd.noticeReason);
    if(wd.day===x.day)cell.setAttribute('aria-current','date');
    $('week').append(cell)
   }
   $('next').textContent=x.followUp?'Next date to ask about  ·  '+pretty(x.followUp,true):x.status==='undated'?'Ask for the work dates first.':x.status==='conflict'?'Resolve the conflict before choosing a date.':'Ask the venue about your chosen date.';
   const names=x.excluded.filter(z=>x.records.notices.some(r=>r.id===z.id)).map(z=>z.id);
   $('trace-text').textContent=names.length?'Set aside for this visit: '+names.join(', ')+'. Check each record’s hall and dates above.':'The map and the work notices are checked independently for your date and entrance.';
   $('map-evidence').textContent=x.mapReason;
   $('notice-evidence').textContent=x.noticeReason;
   $('desk-evidence').textContent=x.followUp?'Ask for another entrance. The next date with no listed closure is '+pretty(x.followUp)+'.':x.status==='conflict'?'Ask which bulletin applies and where to enter. No alternative date offered.':'Confirm the route directly. No alternative date offered.';
   $('proof').textContent=JSON.stringify(x,null,2);
 }
 for(const id of ['venue','day','sample'])$(id).addEventListener('change',render);
 $('copy').addEventListener('click',async()=>{
   const text=$('ask').textContent;
   try{await navigator.clipboard.writeText(text);$('copy-result').textContent='Copied. No message sent.'}
   catch{const range=document.createRange();range.selectNodeContents($('ask'));const selection=getSelection();selection.removeAllRanges();selection.addRange(range);$('copy-result').textContent='Question selected. Use your device’s Copy command.'}
 });
 render();
})();
