// East Gate's optional model interface. The venue checker works without this module.
import { Engine, selectTopRouter } from './runtime/engine.js';
import { LlmClient } from './runtime/llm.js';
import { registerActions } from './east-gate-actions.js';

const base = new URL('./', import.meta.url);
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const names = {
  access_desk: 'Access desk', facility: 'Map reader', notice: 'Notice reader',
  website_read_map: 'Venue map', website_check_notices: 'Dated notices'
};

const scenarios = {normal:'Dated closure',two:'Back-to-back closures',absent:'Missing dates',clash:'Conflicting notices'};
const readTools = new Map();
registerActions({register(action) {
  if (action.effect === 'read') readTools.set('website_' + action.name, action.execute);
}});
const sameVisit = (a,b) => !!a && !!b && ['venue','day','sample'].every(k => a[k] === b[k]);
const visitText = v => 'Hall ' + v.venue + ' · East gate · ' + v.day + ' · ' + scenarios[v.sample];
const equalJSON = (a,b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a)!==Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && equalJSON(a[k],b[k]));
};
const fail = reason => ({ok:false, reason});
// Do not trust agreement by itself. Recompute each read from the selected visit,
// including validity windows and excluded records. No model prose is rendered.
export function reconcileVisit(visit, receipts) {
  try {
    if (!visit || !Object.hasOwn(scenarios,visit.sample) || !['A','B'].includes(visit.venue) ||
        typeof visit.day !== 'string' || visit.day < '2027-01-01' || visit.day > '2027-03-31' ||
        !sameVisit(visit,window.EastGate.current())) return fail('The selection changed. Check the current visit again.');
    if (!Array.isArray(receipts) || receipts.length > 64) return fail('Invalid set of reads.');
    const expected = new Map();
    for (const receipt of receipts) {
      const {tool,record} = receipt || {};
      if (!readTools.has(tool) || !record) return fail('A record is missing or its source is unknown.');
      if (!sameVisit(record,visit) || record.route !== 'E') return fail('The ' +
        (tool==='website_read_map'?'map':'notice') + ' lookup used a different hall, entrance, date or scenario.');
      if (!expected.has(tool)) expected.set(tool,readTools.get(tool)({venue:visit.venue,day:visit.day,sample:visit.sample}));
      if (!equalJSON(expected.get(tool),record)) return fail('A record differs from the published evidence. Check again.');
    }
    if (!expected.has('website_read_map') || !expected.has('website_check_notices'))
      return fail('A matching map and notice check are both required.');
    return {ok:true, reason:'Both reads match the selected visit.', result:window.EastGate.check(visit)};
  } catch {return fail('The selected visit or its evidence could not be verified.');}
}
export function promptForVisit(prompt,visit) {
  return 'Use the selected visit only: ' + visitText(visit) + ' (sample ' + visit.sample +
    '). Read both sources using facility and notice. The form supplies all lookup fields. ' +
    'Do not substitute another date or hall. Visitor question: ' + prompt;
}

// Each question starts a fresh session. Only same-site public files are loaded before
// the user-selected client is attached. No automatic endpoint detection or saved keys.
export async function createDesk({router, model, key, signal}, onRead = () => {}) {
  const endpoint = new URL(router);
  const local = localHosts.has(endpoint.hostname);
  if ((endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:')) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw Error('Use a clean HTTPS provider URL or a local HTTP address.');
  }
  if (!key && !local) throw Error('This provider requires a visitor key.');
  const engine = new Engine({originUrl:base.href, sandboxWorkerUrl:new URL('runtime/sandbox-worker.js', base).href});
  // This network has no external partners. Deny undeclared contacts and writes.
  engine.onConsent = async () => 'decline';
  engine.onActionConfirm = async () => false;
  const {manifest} = await engine.loadTop();
  // A completed tool span can also contain a rejected action. Count only successful
  // site receipts, and keep each pair tied to the same hall, day and scenario.
  const execute = engine.actions.execute.bind(engine.actions);
  engine.actions.execute = async (...args) => {
    const receipts = await execute(...args);
    for (const receipt of receipts || []) {
      if (receipt.status !== 'succeeded') continue;
      const tool = 'website_' + receipt.action.split('#').at(-1);
      if (Object.hasOwn(names, tool)) onRead(tool, receipt.result);
    }
    return receipts;
  };
  const active = selectTopRouter(manifest, endpoint.href.replace(/\/$/, ''), key, model);
  if (active.mock || active.baseUrl !== endpoint.href.replace(/\/$/, '')) throw Error('Unexpected model destination.');
  // For a visitor's existing anonymous loopback endpoint the runtime's keyless
  // mode omits the Authorization header. No key is created, read or persisted.
  active.publisherFunded = local && !key;
  engine.byokKey = key;
  engine.userRouter = active;
  engine.modelOverride = model;
  engine.top.llm = new LlmClient({...active, apiKey:key, trace:engine.trace});
  if(signal){
    const chat=engine.top.llm.chat.bind(engine.top.llm);
    engine.top.llm.chat = options=>{
      signal.throwIfAborted();
      return chat({...options,signal:options.signal ? AbortSignal.any([signal,options.signal]) : signal});
    };
  }
  return engine;
}

// Avoid displaying provider error bodies, which may echo prompts or credentials.
export function requestFailure(error, engine) {
  const spans=engine?.trace?.spans;
  const last=spans && [...spans.values()].reverse().find(s=>s.kind==='model_call' && s.httpStatus>=400);
  const code=Number(last?.httpStatus ?? error?.status ?? error?.cause?.status);
  const messages={
    400:'The provider rejected the request format. Choose a model with tool support.',
    401:'The provider did not accept the key. Check the provider URL and key together.',
    402:'The provider declined this request under its usage limits. No automatic retry.',
    403:'Access denied. Check the provider’s model permissions.',
    404:'No matching endpoint. Check the model ID, tool support and provider data policy.',
    408:'The provider timed out.',413:'The question or model context is too long.',
    422:'The model could not accept the input or tool definitions.',
    429:'Rate limited. Wait or use the local tools above.',
    502:'The provider could not complete this request.',503:'The model is temporarily unavailable.'
  };
  if (Number.isInteger(code)&&code>=400&&code<600)
    return 'Provider '+code+' · '+(messages[code] || 'The provider could not process this request.');
  if (error?.code==='LLM_NETWORK_ERROR' || /cors|network|failed to fetch/i.test(String(error?.message)))
    return 'No response from the provider. Check the connection and browser access.';
  return 'No verified answer. Check the provider, model name and support for streaming tools.';
}
function mount(root) {
  root.setAttribute('aria-labelledby','eg-agent-heading');
  root.innerHTML = `
    <div class="eg-proof">
      <div class="eg-panel-intro"><h2>Would these records pass?</h2><span class="eg-panel-tag">Local test · no key</span></div>
      <p class="eg-panel-copy">Run the same two tools the agents use. Then swap in a lookup from the other hall and see why the desk refuses it.</p>
      <div class="eg-tests">
        <button type="button" id="eg-test">Check both records</button>
        <button type="button" id="eg-negative">Try a mismatched hall</button>
      </div>
      <div id="eg-card" hidden>
        <p id="eg-origin"></p>
        <ol id="eg-audit"></ol>
        <p id="eg-verdict" role="status" aria-live="polite" aria-atomic="true"></p>
        <p id="eg-summary"></p>
        <div class="eg-tests"><button id="eg-save" type="button">Save evidence</button>
          <span>JSON · fictional records only</span></div>
      </div>
      <details id="eg-import"><summary>Recheck a saved pair on this device</summary>
        <p>Set the same visit above, then choose a saved East Gate JSON file. The check reruns both tools here. No upload. A match checks content, not who created the file.</p>
        <label>Saved evidence <input type="file" id="eg-file" accept=".json,application/json"></label>
      </details>
      <p id="eg-file-status" role="status"></p>
    </div>
    <div class="eg-panel-intro">
      <h2 id="eg-agent-heading">Ask the access desk</h2>
      <span class="eg-panel-tag">Optional AI</span>
    </div>
    <p class="eg-panel-copy">Ask about the visit selected above. The model chooses tools. The desk checks their results against the selection and uses verified records to word your question. No message goes to the venue.</p>
    <p id="eg-target"></p>
    <div class="eg-panel-config">
      <label>Provider key <input id="eg-key" data-agent-check="key" type="password" autocomplete="off" spellcheck="false" maxlength="1000" placeholder="Only for a provider that needs one"></label>
      <details id="eg-model-settings">
        <summary>Model settings</summary>
        <div>
          <label>Provider URL <input id="eg-router" type="url" autocomplete="off" spellcheck="false" value="https://api.otari.ai/api/v1" maxlength="300"></label>
          <label>Model <input id="eg-model" autocomplete="off" spellcheck="false" value="alibaba/qwen3.8-flash" maxlength="150"></label>
          <p>Use an OpenAI-compatible service with streaming and tools. An existing local server can run without a key. Enter its loopback URL and model name.</p>
        </div>
      </details>
    </div>
    <form id="eg-ask" autocomplete="off">
      <label for="eg-message">Question</label>
      <div class="eg-send-row">
        <input data-agent-check="input" id="eg-message" type="text" maxlength="900" required placeholder="What should I ask about the selected date?">
        <button type="submit" data-agent-check="send">Ask desk</button>
      </div>
    </form>
    <div class="eg-panel-privacy">
      <p>Ask desk sends your question, selected visit and retrieved records to <strong id="eg-host"></strong>. Provider charges may apply. Leave out personal details. Keys stay in this tab and go only to the selected provider.</p>
      <button type="button" id="eg-reset">Clear key &amp; chat</button>
    </div>
    <p id="eg-progress" role="status" aria-live="polite"></p>
    <div id="eg-response" hidden>
      <p id="eg-prompt"></p>
      <p id="eg-reply"></p>
      <p id="eg-reads"></p>
    </div>`;
  const q = s => root.querySelector(s);
  const key = q('#eg-key'), router = q('#eg-router'), model = q('#eg-model');
  const message = q('#eg-message'), progress = q('#eg-progress');
  const reply = q('#eg-reply'), reads = q('#eg-reads'), box = q('#eg-response');
  const form = q('#eg-ask'), controls = [key,router,model,message], submit = form.querySelector('button');
  const test=q('#eg-test'), negative=q('#eg-negative'), card=q('#eg-card'), file=q('#eg-file');
  const save=q('#eg-save'), fileStatus=q('#eg-file-status');
  let busy = false, revision = 0, packet = null, request = null;
  const selected = () => ({...window.EastGate.current()});
  const stillHere = (v,id) => revision === id && sameVisit(v,selected());
  const resetProof = () => {
    card.hidden=true; packet=null; save.hidden=true; fileStatus.textContent=''; file.value='';
    q('#eg-audit').replaceChildren(); q('#eg-verdict').textContent=q('#eg-summary').textContent='';
  };
  const invalidate = () => {
    revision++; request?.abort(); resetProof(); box.hidden=true; reads.textContent=reply.textContent=q('#eg-prompt').textContent='';
    q('#eg-target').textContent=visitText(selected());
    progress.textContent=busy ? 'Selection changed. The previous answer will be discarded.' : '';
  };
  function printCard(visit, receipts, source, allowSave=true) {
    const verdict=reconcileVisit(visit,receipts);
    const audit=q('#eg-audit');
    resetProof();
    card.hidden=false;
    q('#eg-origin').textContent=source+' · '+visitText(visit);
    card.dataset.match=String(verdict.ok);
    const safeRows=receipts.filter(r=>readTools.has(r?.tool) && r.record && ['A','B'].includes(r.record.venue)
      && Object.hasOwn(scenarios,r.record.sample) && /^2027-\d\d-\d\d$/.test(r.record.day));
    const seen=new Set();
    for (const {tool,record} of safeRows) {
      if (seen.has(tool)) continue;
      seen.add(tool);
      const li=document.createElement('li'), head=document.createElement('b'), note=document.createElement('span');
      const map=tool==='website_read_map';
      head.textContent=(map?'Map':'Notice')+' · Hall '+record.venue;
      let finding='Not used';
      if (verdict.ok) {
        const x=verdict.result;
        const codes=map ? x.guideIds : [...x.matched,...x.undated];
        const detail=map ? x.mapReason : x.noticeReason;
        finding=(codes.length && !codes.every(id=>detail.includes(id)) ? codes.join(' + ')+' · ' : '')+detail;
      } else if (!sameVisit(record,visit)) finding='Different visit';
      note.textContent=finding;
      li.append(head,note);audit.append(li);
    }
    q('#eg-verdict').textContent=verdict.ok?'Both checks match this visit.':'Answer withheld. '+verdict.reason;
    if (verdict.ok) {
      const x=verdict.result;
      q('#eg-summary').textContent=x.question+(x.followUp?' Next date to ask about · '+x.followUp+'. Confirm before changing tickets.':'');
      if(allowSave){
        packet={format:'east-gate-evidence/1',visit,receipts:[...readTools.keys()].map(tool=>({tool,record:receipts.find(r=>r.tool===tool).record}))};
        save.hidden=false;
      }
    }
    return verdict;
  }
  function checkHere(mix) {
    const visit=selected();
    try {
      const receipts=[...readTools].map(([tool,read])=>({tool,record:read(mix&&tool==='website_check_notices'?
        {...visit, venue:visit.venue==='A'?'B':'A'}:visit)}));
      printCard(visit,receipts,mix?'Deliberate mismatch · local tools':'Local tools · no model');
    } catch {resetProof();fileStatus.textContent='Choose a valid show date above before checking.';}
  }
  test.addEventListener('click',()=>checkHere(false));
  negative.addEventListener('click',()=>checkHere(true));
  save.addEventListener('click',()=>{
    if(!packet||!reconcileVisit(packet.visit,packet.receipts).ok)return invalidate();
    const link=document.createElement('a');
    const url=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)],{type:'application/json'}));
    link.download='East-Gate-'+packet.visit.venue+'-'+packet.visit.day+'-'+packet.visit.sample+'.json';
    link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  });
  file.addEventListener('change',async()=>{
    const f=file.files[0], id=revision, visit=selected();if(!f)return;
    resetProof();
    try {
      if (f.size>65536) throw Error();
      const data=JSON.parse(await f.text());
      if(!stillHere(visit,id))return;
      if(data?.format!=='east-gate-evidence/1'||!Array.isArray(data.receipts)||data.receipts.length!==2)throw Error();
      if(!sameVisit(data.visit,visit)) {fileStatus.textContent='The saved visit differs from your selection. No answer shown.';return;}
      const verdict=printCard(visit,data.receipts,'Rechecked here · no model',false);
      fileStatus.textContent=verdict.ok?'Verified against the current records.':'Answer withheld. '+verdict.reason;
    } catch {if(stillHere(visit,id)) fileStatus.textContent='Choose an East Gate evidence file under 64 KB.';}
  });
  for(const id of ['venue','day','sample'])for(const event of ['input','change'])
    document.getElementById(id).addEventListener(event,invalidate);
  invalidate();
  function destination() {
    try { q('#eg-host').textContent = new URL(router.value).origin; }
    catch { q('#eg-host').textContent = 'a valid provider URL you enter'; }
  }
  function clear() {
    invalidate();
    key.value = message.value = reply.textContent = reads.textContent = q('#eg-prompt').textContent = '';
    box.hidden = true;
    progress.textContent = '';
  }
  destination();
  router.addEventListener('input', () => { key.value = ''; destination(); });
  window.addEventListener('pagehide', clear);
  q('#eg-reset').addEventListener('click', () => { clear(); progress.textContent = 'Question, answer and key cleared.'; });
  function settingsError(text, element) {
    progress.textContent = text;
    if (element === model || element === router) q('#eg-model-settings').open = true;
    element.focus();
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const prompt = message.value.trim(), token = key.value.trim(), chosen = model.value.trim();
    let endpoint;
    try { endpoint = new URL(router.value.trim()); }
    catch { return settingsError('Enter your provider’s API base URL.', router); }
    if ((endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && localHosts.has(endpoint.hostname))) ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash)
      return settingsError('Use HTTPS or a loopback HTTP address without credentials or query parameters.', router);
    if (!chosen || chosen === 'mock-1') return settingsError('Enter a model that supports tools.', model);
    if ((!token && !localHosts.has(endpoint.hostname)) || token === 'demo')
      return settingsError('This provider needs a key. You can also use the venue checker above without AI.', key);
    if (!prompt) return settingsError('Enter a question about the venue.', message);
    if (token && (prompt.includes(token) || chosen.includes(token) || endpoint.href.includes(token)))
      return settingsError('Keep your provider key in the key field only.', key);
    const visit=selected(), ticket=++revision;
    try {window.EastGate.check(visit);} catch {progress.textContent='Choose a valid show date first.';return;}
    busy = true;request=new AbortController();
    resetProof();
    controls.forEach(control => control.readOnly = true);
    submit.setAttribute('aria-disabled','true');
    test.disabled=negative.disabled=file.disabled=true;
    message.value = '';
    q('#eg-prompt').textContent = prompt;
    box.hidden = false;
    reads.textContent = reply.textContent = '';
    progress.textContent = 'Opening the local agent network…';
    let stage = 'setup', desk;
    try {
      const completed = [];
      desk = await createDesk({router:endpoint.href,model:chosen,key:token,signal:request.signal}, (tool, record) => {
        if (!stillHere(visit,ticket)) return;
        completed.push({tool,record});
        reads.textContent = 'Read on this page · ' + completed.map(r=>names[r.tool]).join(' → ');
      });
      stage = 'model';
      if(!stillHere(visit,ticket))return;
      for await (const e of desk.streamTurn(promptForVisit(prompt,visit))) {
        if(!stillHere(visit,ticket))continue;
        if (e.type === 'agent.started') progress.textContent = (names[e.source.agent] || 'Desk') + ' is working…';
        if (e.type === 'turn.completed') {
          const verdict=reconcileVisit(visit,completed);
          if (verdict.ok && e.result.text?.trim()) {
            const {result}=verdict;
            printCard(visit,completed,'Model tool reads');
            reply.textContent = result.question + '\n\n' + result.mapReason + ' ' + result.noticeReason +
              (result.followUp ? '\nNext date to ask about · '+result.followUp+'. Confirm before changing tickets.' : '');
            progress.textContent = 'Checked both records · ' + visitText(visit) + ' · Confirm with the venue.';
          } else {
            reply.textContent = (verdict.ok?'The agent did not finish.':verdict.reason)+' Use Check both records for an independent local check.';
            progress.textContent = 'Comparison incomplete';
          }
        }
      }
    } catch (error) {
      if (!stillHere(visit,ticket)) return;
      progress.textContent = stage === 'setup' ? 'The agent network could not load. The local venue check still works.'
        : requestFailure(error,desk);
      reply.textContent = '';
    } finally {
      busy = false; request=null;
      controls.forEach(control => control.readOnly = false);
      submit.removeAttribute('aria-disabled');
      test.disabled=negative.disabled=file.disabled=false;
      if(!stillHere(visit,ticket))progress.textContent='Prior request discarded. Ready for a new check.';
    }
  });
}

if (typeof document !== 'undefined') {
  const root = document.querySelector('#agent-panel');
  if (root) mount(root);
}
