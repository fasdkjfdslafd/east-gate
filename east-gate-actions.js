// Site-owned read actions. Public tool inputs are strictly limited to the three form controls.
const fields = {
  venue: {type: 'string', enum: ['A', 'B'], description: 'Hall A or B. Omit to use the current selection.'},
  day: {type: 'string', format: 'date', maxLength: 10, description: 'Performance date, YYYY-MM-DD. Omit to use the selected date.'},
  sample: {type: 'string', enum: ['normal','two','absent','clash'], description: 'Normal, consecutive closures, undated or conflicting notices. Omit to use the selected scenario.'}
};
const schema = {type:'object', additionalProperties:false, properties:fields};

function read(args, kind) {
  const api = window.EastGate;
  if (!api || !api.current || !api.check) throw Error('Venue records are not ready.');
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(k => !Object.hasOwn(fields, k))) throw Error('Unexpected venue parameter.');
  const {venue, day, sample} = {...api.current(), ...args};
  if (!fields.venue.enum.includes(venue) || !fields.sample.enum.includes(sample) ||
      typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10) !== day) {
    throw Error('Choose a valid hall, date and notice scenario.');
  }
  const row = api.check({venue, day, sample});
  if (!row || row.day !== day || row.venue !== venue || row.route !== 'E' || row.guaranteed !== false ||
      !Array.isArray(row.records?.guides) || !Array.isArray(row.records?.notices)) {
    throw Error('The venue record could not be verified.');
  }
  const result = {venue, day, sample, route:'E', fictional:true, guaranteed:false};
  const record = ({id,venue,route,from,to,state,equipment}) =>
    ({id,venue,route,from,to,...(state ? {state} : {}),...(equipment ? {equipment} : {})});
  if (kind === 'read_map') {
    result.guideIds = row.guideIds;
    result.mapStatus = row.mapStatus;
    result.mapReason = row.mapReason;
    result.maps = row.records.guides.filter(g => g.venue === venue && g.route === 'E').map(record);
  } else {
    Object.assign(result, {status:row.status, noticeStatus:row.noticeStatus, noticeReason:row.noticeReason,
      matched:row.matched, undated:row.undated,
      notices:row.records.notices.map(record), question:row.question, followUp:row.followUp,
      week:row.window.map(({day,status}) => ({day,status}))});
  }
  return result;
}

export function registerActions(actions) {
  for (const [name, description] of [
    ['read_map','Read east entrance map IDs and coverage dates from this page for a fictional concert hall. Omit parameters to use current selections.'],
    ['check_notices','Compare closure notices for the east entrance with the selected day. Return a verification question and the next day to ask about when relevant. Omit parameters to use current selections.']
  ]) {
    actions.register({name, description, effect:'read', inputSchema:schema, execute:(args = {}) => read(args,name)});
  }
}
