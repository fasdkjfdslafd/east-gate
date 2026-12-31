'use strict';

// Compare venue records only. The agent runtime and the visitor UI use the same rules.
const Planner = (() => {
  const defaultOrder = ['facility', 'notice'];
  const valid = d => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
    d.slice(0, 4) !== '0000' && Number.isFinite(Date.parse(d)) &&
    new Date(d).toISOString().slice(0, 10) === d;
  // Calendar days are venue-local labels. UTC arithmetic prevents a DST or time-zone shift.
  const nextDay = day => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
  const ids = rows => rows.map(row => row.id);
  const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const incomplete = row => row.from === null || row.to === null;

  function validate(site, input, order) {
    if (!input || !['A', 'B'].includes(input.venue) || input.route !== 'E' || !valid(input.day)) {
      throw Error('Choose Hall A or B, the east gate, and a valid date.');
    }
    if (!Array.isArray(order) || order.length !== 2 || !defaultOrder.every(name => order.includes(name))) {
      throw Error('Both evidence readers must run exactly once.');
    }
    if (!Array.isArray(site?.guides) || !Array.isArray(site?.notices) ||
        site.guides.length > 10 || site.notices.length > 10) {
      throw Error('Venue records unavailable or over the limit.');
    }
    const seen = new Set();
    for (const row of [...site.guides, ...site.notices]) {
      if (!row || !['A', 'B'].includes(row.venue) || !['E', 'W'].includes(row.route) ||
          typeof row.id !== 'string' || !/^[-A-Za-z0-9]{1,25}$/.test(row.id) || seen.has(row.id)) {
        throw Error('Each record needs a unique ID, hall and gate.');
      }
      seen.add(row.id);
      if ([row.from, row.to].some(d => d !== null && !valid(d)) ||
          (!incomplete(row) && row.from > row.to)) {
        throw Error('Invalid date interval in ' + row.id + '.');
      }
    }
    if (site.notices.some(row => !['closed', 'open'].includes(row.state))) {
      throw Error('Unknown bulletin status.');
    }
  }

  function read(rows, input) {
    const selected = [], excluded = [];
    for (const row of rows) {
      if (row.venue !== input.venue) {
        excluded.push({id: row.id, reason: 'Applies to Hall ' + row.venue + ' only.'});
      } else if (row.route !== input.route) {
        excluded.push({id: row.id, reason: 'Applies to the west gate only.'});
      } else {
        selected.push(row);
      }
    }
    return {selected: selected.sort(byId), excluded};
  }

  function inspect(records, day) {
    const excluded = [...records.facility.excluded, ...records.notice.excluded];
    function active(row) {
      if (incomplete(row)) return false;
      if (row.from <= day && day <= row.to) return true;
      const reason = row.from > day ? 'Starts on ' + row.from + '.' : 'Ended on ' + row.to + '.';
      excluded.push({id: row.id, reason});
      return false;
    }
    const maps = records.facility.selected.filter(active);
    const uncertainMaps = records.facility.selected.filter(incomplete);
    const guideIds = ids(maps);
    const undatedGuideIds = ids(uncertainMaps);
    let mapStatus, mapReason;
    if (maps.length > 1 || (maps.length && uncertainMaps.length)) {
      mapStatus = 'ambiguous';
      mapReason = 'Several maps may apply. Ask which one is current (' +
        [...guideIds, ...undatedGuideIds].join(', ') + ').';
    } else if (uncertainMaps.length) {
      mapStatus = 'unverified';
      mapReason = 'Map dates are incomplete (' + undatedGuideIds.join(', ') + ').';
    } else if (!maps.length) {
      mapStatus = 'missing';
      mapReason = 'No map covers this hall, gate and date.';
    } else if (maps[0].equipment !== 'ramp') {
      mapStatus = 'unverified';
      mapReason = maps[0].id + ' does not confirm a ramp at this gate.';
    } else {
      mapStatus = 'ramp';
      mapReason = maps[0].id + ' shows a ramp. The full route still needs confirmation.';
    }

    // No map can override an applicable closure or resolve conflicting bulletins.
    const notices = records.notice.selected.filter(active);
    const matched = ids(notices);
    const undated = ids(records.notice.selected.filter(incomplete));
    const shut = ids(notices.filter(row => row.state === 'closed'));
    const open = ids(notices.filter(row => row.state === 'open'));
    let noticeStatus, noticeReason;
    if (shut.length && open.length) {
      noticeStatus = 'conflict';
      noticeReason = 'Closure listed (' + shut.join(', ') + '). Opening also listed (' + open.join(', ') + ').';
    } else if (shut.length) {
      noticeStatus = 'closed';
      noticeReason = 'A closure covers this date (' + shut.join(', ') + ').';
    } else if (undated.length) {
      noticeStatus = 'undated';
      noticeReason = 'The dates of the work need confirmation.';
    } else if (!records.notice.selected.length) {
      noticeStatus = records.notice.excluded.length ? 'unrelated' : 'empty';
      noticeReason = noticeStatus === 'unrelated'
        ? 'The available notices cover another hall or gate.' : 'No bulletins were supplied.';
    } else {
      noticeStatus = 'clear';
      noticeReason = open.length ? 'Opening listed (' + open.join(', ') + '). Confirm the route.'
        : 'No dated closure matches. The entrance may still be unavailable.';
    }
    if (undated.length) noticeReason += ' Incomplete dates (' + undated.join(', ') + ').';

    const status = ['closed', 'conflict', 'undated'].includes(noticeStatus) || mapStatus === 'ramp'
      ? noticeStatus : mapStatus;
    return {day, status, mapStatus, mapReason, guideIds, undatedGuideIds, noticeStatus, noticeReason,
      matched, undated, excluded: excluded.sort(byId)};
  }

  function questionFor(venue, x) {
    const where = 'Hall ' + venue + ' on ' + x.day;
    const notices = x.matched.join(', ');
    const undated = x.undated.join(', ');
    const pending = undated ? ' Dates also need checking for ' + undated + '.' : '';
    const maps = [...x.guideIds, ...x.undatedGuideIds].join(', ');
    switch (x.status) {
      case 'closed':
        return pending.trimStart() + (pending ? ' ' : '') + 'Which other entrance offers a step-free route from the street to my seat at Hall ' + venue + ' on ' + x.day +
          ', given the east gate closure (' + notices + ')?';
      case 'conflict':
        return pending.trimStart() + (pending ? ' ' : '') + 'For ' + where + ', which east gate notice takes precedence (' + notices +
          '), and which entrance offers a step-free route to my seat?';
      case 'undated':
        return 'Do the east gate notices (' + undated + ') apply to ' + where +
          ', and which entrance offers a step-free route to my seat?';
      case 'missing':
        return 'For ' + where + ', could you send a current map showing a step-free route from the east gate or another entrance to my seat?';
      case 'ambiguous':
      case 'unverified':
        return 'For ' + where + ', can you clarify the east gate map information (' + maps +
          ') and confirm a step-free route from the street to my seat?';
      default:
        return 'For ' + where + ', can you confirm the east gate will be open' +
          (notices ? ' (' + notices + ')' : '') +
          ' and that the route from the street to my seat will be step-free?';
    }
  }

  function plan(site, input, order = defaultOrder) {
    validate(site, input, order);
    const sources = {facility: site.guides, notice: site.notices};
    const records = {};
    for (const name of order) records[name] = read(sources[name], input);
    const window = [];
    for (let day = input.day; window.length < 7 && valid(day); day = nextDay(day)) {
      window.push(inspect(records, day));
    }
    const chosen = window[0];
    // A follow-up is a date to ask about, never a performance or a travel recommendation.
    let followUp = null;
    if (chosen.status === 'closed' && chosen.mapStatus === 'ramp' && !chosen.undated.length) {
      for (const candidate of window.slice(1)) {
        if (candidate.mapStatus !== 'ramp' || candidate.undated.length ||
            candidate.noticeStatus === 'conflict') break;
        if (candidate.status === 'clear') {
          followUp = candidate.day;
          break;
        }
      }
    }
    return {venue: input.venue, route: input.route, ...chosen, question: questionFor(input.venue, chosen),
      window, followUp, log: ['access_desk', ...order], guaranteed: false};
  }
  return Object.freeze({plan, valid});
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Planner;
else globalThis.Planner = Planner;
