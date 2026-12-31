// East Gate's optional model interface. The venue checker works without this module.
import { Engine, selectTopRouter } from './runtime/engine.js';
import { LlmClient } from './runtime/llm.js';

const base = new URL('./', import.meta.url);
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const names = {
  access_desk: 'Access desk', facility: 'Map reader', notice: 'Notice reader',
  website_read_map: 'Venue map', website_check_notices: 'Dated notices'
};

// Each question starts a fresh session. Only same-site public files are loaded before
// the user-selected client is attached. No automatic endpoint detection or saved keys.
export async function createDesk({router, model, key}, onRead = () => {}) {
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
  return engine;
}

function mount(root) {
  root.setAttribute('aria-labelledby','eg-agent-heading');
  root.innerHTML = `
    <div class="eg-panel-intro">
      <h2 id="eg-agent-heading">Ask the access desk</h2>
      <span class="eg-panel-tag">Optional AI</span>
    </div>
    <p class="eg-panel-copy">Ask how the map and notices fit together. The desk can read these fictional records and draft a question. It cannot contact the venue.</p>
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
      <p>Ask desk sends the question and any records read to <strong id="eg-host"></strong>. Provider charges may apply. Leave out personal details. Keys stay in this tab and go only to the selected provider.</p>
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
  const form = q('#eg-ask'), controls = root.querySelectorAll('button, input');
  let busy = false;
  function destination() {
    try { q('#eg-host').textContent = new URL(router.value).origin; }
    catch { q('#eg-host').textContent = 'a valid provider URL you enter'; }
  }
  function clear() {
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
    busy = true;
    controls.forEach(control => control.disabled = true);
    message.value = '';
    q('#eg-prompt').textContent = prompt;
    box.hidden = false;
    reads.textContent = reply.textContent = '';
    progress.textContent = 'Opening the local agent network…';
    let stage = 'setup';
    try {
      const completed = new Map();
      const desk = await createDesk({router:endpoint.href,model:chosen,key:token}, (tool, record) => {
        const {venue, day, sample} = record;
        if (!completed.has(tool)) completed.set(tool, new Set());
        completed.get(tool).add([venue,day,sample].join('/'));
        reads.textContent = 'Read on this page · ' + [...completed.keys()].map(t => names[t]).join(' · ');
      });
      stage = 'model';
      for await (const e of desk.streamTurn(prompt)) {
        if (e.type === 'agent.started') progress.textContent = (names[e.source.agent] || 'Desk') + ' is working…';
        if (e.type === 'turn.completed') {
          const maps = completed.get('website_read_map'), notices = completed.get('website_check_notices');
          const target = maps?.size === 1 && [...maps][0];
          if (target && notices?.size === 1 && notices.has(target) && e.result.text?.trim()) {
            const [venue, day, sample] = target.split('/');
            const result = window.EastGate.check({venue,day,sample});
            // The agent chooses the tools. Public travel advice is constrained to their verified result.
            reply.textContent = result.question + '\n\n' + result.mapReason + ' ' + result.noticeReason;
            progress.textContent = 'Checked both records · Hall ' + venue + ' · ' + day + ' · Confirm with the venue.';
          } else {
            reply.textContent = 'Both records must refer to the same visit. Use the local check above, or ask again with the hall and date.';
            progress.textContent = 'Comparison incomplete';
          }
        }
      }
    } catch {
      progress.textContent = stage === 'setup' ? 'The agent network could not load. The local venue check still works.'
        : 'No verified answer. Check provider access, model name, browser permissions and tool support.';
      reply.textContent = '';
    } finally {
      busy = false;
      controls.forEach(control => control.disabled = false);
    }
  });
}

if (typeof document !== 'undefined') {
  const root = document.querySelector('#agent-panel');
  if (root) mount(root);
}
