// Selected dates are stored in the existing duration snapshot. Legacy durations
// continue to reserve the entire event; no existing booking is rewritten.
const released = "('Cancelled','Waitlist','Applied','Declined')";
export const isDaily = b => b?.daily !== undefined && b.daily !== null;
export function selectedDates(duration) {
  return typeof duration === 'string' && duration.startsWith('Dates: ') ? duration.slice(7).split(', ') : null;
}
export function quoteDaily(event, booth, dates, qty, today) {
  const bad = message => { throw Object.assign(new Error(message), {inputStatus:400}); };
  if (!Array.isArray(dates) || !dates.length || dates.length > 366) bad('Choose at least one event date.');
  if (new Set(dates).size !== dates.length) bad('Choose each date only once.');
  for (const d of dates) {
    if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d+'T00:00:00Z')) || new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d || d<event.start_date || d>event.end_date || d<today)
      bad('Choose available dates within this event, today or later.');
  }
  if (!Number.isSafeInteger(qty) || qty<1 || qty>20) bad('Choose a whole number of booths from 1 to 20.');
  if (!['number','string'].includes(typeof booth.daily) || !/^\d+(\.\d{1,2})?$/.test(String(booth.daily))) bad('This booth has no valid daily price.');
  const cents=Math.round(Number(booth.daily)*100), total=cents*dates.length*qty;
  if (cents<=0 || cents>100000000 || !Number.isSafeInteger(total)) bad('This booth has no valid daily price.');
  return {duration:'Dates: '+[...dates].sort().join(', '),total:total/100,price:cents*dates.length/100};
}
// All SQL fragments take trusted identifiers/expressions, never user input.
export const daysSql=e=>`WITH RECURSIVE calendar(day) AS (SELECT ${e}.start_date UNION ALL SELECT date(day,'+1 day') FROM calendar WHERE day<${e}.end_date) SELECT day FROM calendar`;
export const coversSql=(b,d)=>`(substr(${b}.duration,1,7)!='Dates: ' OR instr(', '||substr(${b}.duration,8)||', ', ', '||${d}||', ')>0)`;
export const heldSql=(e,d,exclude='NULL')=>`(SELECT COALESCE(SUM(held.qty),0) FROM bookings held WHERE held.event_id=${e}.id AND held.status NOT IN ${released} AND (${exclude} IS NULL OR held.id!=${exclude}) AND ${coversSql('held',d)})`;
export const fitsSql=(e,b)=>`(${e}.slots=0 OR NOT EXISTS (SELECT 1 FROM (${daysSql(e)}) capacity_days WHERE ${coversSql(b,'capacity_days.day')} AND ${heldSql(e,'capacity_days.day',b+'.id')}+${b}.qty>${e}.slots))`;
export const peakSql=e=>`(SELECT COALESCE(MAX(${heldSql(e,'capacity_days.day')}),0) FROM (${daysSql(e)}) capacity_days)`;
export const futureSql=(b,today)=>`(substr(${b}.duration,1,7)!='Dates: ' OR substr(${b}.duration,8,10)>=${today})`;
export async function availability(db,event) {
  if (!JSON.parse(event.booths||'[]').some(isDaily)) return null;
  const row=await db.prepare(`SELECT (SELECT json_group_array(json_object('date',capacity_days.day,'booked',${heldSql('e','capacity_days.day')})) FROM (${daysSql('e')}) capacity_days) AS days FROM events e WHERE e.id=?`).bind(event.id).first();
  return JSON.parse(row.days).map(r=>({date:r.date,remaining:event.slots?Math.max(0,event.slots-r.booked):null}));
}
