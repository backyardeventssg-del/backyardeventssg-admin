import {previewFetch} from "./test-provider.js";
import {fitsSql, futureSql, selectedDates} from "./daily-booking.js";
import { RELEASED_SQL, logNotice, safeWebUrl } from "./booking-policy.js";

// Opt-in until preview acceptance and provider delivery checks are complete.
export function alertsReady(env) {
  return env.WAITLIST_ALERTS_ENABLED==="true" && !!env.RESEND_API_KEY && !!env.MAIL_FROM && !!safeWebUrl(env.PUBLIC_URL);
}

// A notification is an availability alert, never a reservation or payment approval.
// Each saved waitlist request receives at most one accepted alert. Failed attempts can be retried.
export async function notifyWaitlist(env, db, eventId, {retry=false,after=0}={}) {
  const result={sent:0,failed:0,review:0,pending:0,next:null,enabled:alertsReady(env)};
  if(!result.enabled) return result;
  const today=new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
  const event=await db.prepare("SELECT e.*, COALESCE((SELECT SUM(qty) FROM bookings WHERE event_id=e.id AND status NOT IN "+RELEASED_SQL+"),0) AS booked FROM events e WHERE id=?").bind(eventId).first();
  if(!event || event.end_date<today) return result;
  const capacity=Infinity;
  const rows=await db.prepare("SELECT b.*,s.value AS notice FROM bookings b LEFT JOIN settings s ON s.key='waitlist_notice:'||b.id WHERE b.event_id=? AND b.status='Waitlist' AND b.qty<=? AND b.id>? AND EXISTS (SELECT 1 FROM events e WHERE e.id=b.event_id AND "+fitsSql("e","b")+" AND "+futureSql("b","date('now','+8 hours')")+") AND " +
    "(s.key IS NULL OR json_extract(s.value,'$.state') IN ('failed','sending')) ORDER BY b.id LIMIT 6")
    .bind(eventId,Number.isFinite(capacity)?capacity:2147483647,after).all();
  result.pending=Math.max(0,rows.results.length-5);
  result.next=result.pending?rows.results[4].id:null;
  for(const booking of rows.results.slice(0,5)) {
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(booking.email||"")) {result.review++;continue;}
    const option=JSON.parse(event.booths||"[]").find(b=>b.name===booking.booth_type);
    const price=selectedDates(booking.duration)?booking.total:booking.duration==="Weekend"?option?.weekend:booking.duration==="Full week"?option?.week:0;
    if(!(Number(price)>0)) {result.review++;continue;}
    const key="waitlist_notice:"+booking.id,now=Date.now();
    let notice=booking.notice?JSON.parse(booking.notice):null;
    if(notice) {
      if(!retry || notice.state==="sent") continue;
      if(notice.payload?.to?.[0]!==booking.email) {result.review++;continue;}
      if(now-notice.created_ms>=23*3600e3) {result.review++;continue;}
      if(notice.state==="sending" && now-notice.attempt_ms<60000) continue;
    } else {
      const url=safeWebUrl(env.PUBLIC_URL).replace(/\/$/,"")+"/#/event/"+event.id;
      notice={state:"pending",created_ms:now,attempt_ms:0,attempts:0,idempotency_key:"waitlist/"+booking.id+"/"+crypto.randomUUID(),
        booking_id:booking.id,event_id:event.id,payload:{from:env.MAIL_FROM,to:[booking.email],
          subject:"Space may be available at "+event.title,
          text:`Hi ${booking.name},\n\nSpace may now be available at ${event.title} (${event.start_date} to ${event.end_date}). You requested ${booking.qty} booth(s).\n\n`+
            `Please contact the organiser about your existing waitlist request BOOK-${booking.id} if you are still interested. Your place is not reserved or confirmed until the organiser approves it. Availability can change.\n\n`+
            `Event details and contact options: ${url}\n\nPlease do not submit a second request for the same event. This alert does not take a payment.\n\nBackyard Events SG`}};
    }
    const old=booking.notice;
    notice={...notice,state:"sending",attempt_ms:now,attempts:notice.attempts+1};
    const encoded=JSON.stringify(notice);
    // Recheck eligibility inside the claim; concurrent admin actions cannot send the same alert twice.
    const eligible="EXISTS (SELECT 1 FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.id=? AND b.status='Waitlist' AND b.email=? AND e.end_date>=? AND " +
      fitsSql("e","b")+" AND "+futureSql("b","date('now','+8 hours')")+" AND " +
      "(substr(b.duration,1,7)='Dates: ' OR EXISTS (SELECT 1 FROM json_each(e.booths) opt WHERE json_extract(opt.value,'$.name')=b.booth_type AND " +
      "CASE b.duration WHEN 'Weekend' THEN json_extract(opt.value,'$.weekend') WHEN 'Full week' THEN json_extract(opt.value,'$.week') ELSE 0 END>0)))";
    const claimed=old?await db.prepare("UPDATE settings SET value=? WHERE key=? AND value=? AND "+eligible)
      .bind(encoded,key,old,booking.id,booking.email,today).run():
      await db.prepare("INSERT INTO settings(key,value) SELECT ?,? WHERE "+eligible+" ON CONFLICT(key) DO NOTHING")
      .bind(key,encoded,booking.id,booking.email,today).run();
    if(!claimed.meta?.changes) continue;
    let accepted=false,detail;
    try {
      const response=await previewFetch(env,"https://api.resend.com/emails",{method:"POST",headers:{authorization:"Bearer "+env.RESEND_API_KEY,
        "content-type":"application/json","Idempotency-Key":notice.idempotency_key},body:JSON.stringify(notice.payload),signal:AbortSignal.timeout(5000)});
      accepted=response.ok;detail="HTTP "+response.status;await response.body?.cancel();
    } catch {detail="Provider connection failed; delivery is uncertain.";}
    notice.state=accepted?"sent":"failed";notice.result=detail;
    if(accepted){notice.sent_at=new Date().toISOString();result.sent++;}else result.failed++;
    // Keep the same payload and provider key for safe retries within the provider retention window.
    await db.prepare("UPDATE settings SET value=? WHERE key=? AND value=?").bind(JSON.stringify(notice),key,encoded).run();
    try{await logNotice(db,{kind:"waitlist",result:accepted?"Waitlist alert accepted by email provider.":"Waitlist alert failed; review or retry.",body:"Booking "+booking.id+"; "+detail});}catch{/* retain delivery state */}
  }
  return result;
}

export async function tryWaitlist(env,db,eventId,options) {
  try{return await notifyWaitlist(env,db,eventId,options)}
  catch{
    try{await logNotice(db,{kind:"waitlist",result:"Waitlist processing needs attention.",body:"Event "+eventId});}catch{/* preserve the completed admin change */}
    return {sent:0,failed:1,review:0,pending:0,enabled:alertsReady(env)};
  }
}
