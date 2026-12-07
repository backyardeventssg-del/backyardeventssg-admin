// Shared booking and payment rules. Keep both independently deployed copies identical.
export const RELEASED_SQL = "('Cancelled','Waitlist','Applied','Declined')";
export const problem = (message, status = 400) => Object.assign(new Error(message), { inputStatus: status });

export async function readBytes(request, limit = 65536) {
  if (Number(request.headers.get("content-length")) > limit) throw problem("This request is too large.", 413);
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks = []; let size = 0;
  while (true) {
    const {value,done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw problem("This request is too large.", 413); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.byteLength; }
  return bytes;
}

export function moneyCents(value) {
  if (!["string","number"].includes(typeof value) || !/^\d+(?:\.\d{1,2})?$/.test(String(value))) return null;
  const [whole,fraction=""] = String(value).split(".");
  const cents = Number(whole)*100 + Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function paymentMatches(booking, payment) {
  return !!booking?.pay_id && !!payment && typeof payment === "object" &&
    payment.id === booking.pay_id &&
    payment.reference_number === "BYE-" + booking.id &&
    typeof payment.currency === "string" && payment.currency.toUpperCase() === "SGD" &&
    moneyCents(payment.amount) !== null && moneyCents(payment.amount) === moneyCents(booking.total);
}

export async function logNotice(db, entry) {
  const note = JSON.stringify({at:new Date().toISOString(),...entry});
  await db.prepare(
    "INSERT INTO settings (key,value) VALUES ('hooklog',json_array(json(?))) " +
    "ON CONFLICT(key) DO UPDATE SET value=(SELECT json_group_array(json(value)) FROM (" +
    "SELECT ? AS value,-1 AS seq UNION ALL " +
    "SELECT value,CAST(key AS INTEGER) AS seq FROM json_each(CASE WHEN json_valid(settings.value) " +
    "AND json_type(settings.value)='array' THEN settings.value ELSE '[]' END) ORDER BY seq LIMIT 20))"
  ).bind(note,note).run();
}

export async function confirmPayment(db, booking, payment) {
  if (!paymentMatches(booking,payment)) throw problem("Payment details do not match the saved booking.",409);
  if (payment.status !== "completed") return {paid:false,confirmed:false,changed:false};
  const refunded = Number(payment.refunded_amount || 0) > 0 ||
    (Array.isArray(payment.payments) && payment.payments.some(p => Number(p.refunded_amount || 0)>0 || /refund/i.test(String(p.status))));
  if (refunded) throw problem("This payment has a refund and needs manual review.",409);
  if (booking.status === "Paid") return {paid:true,confirmed:true,changed:false};

  const today = new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
  const changed = await db.prepare(
    "UPDATE bookings SET status='Paid' WHERE id=? AND pay_id=? AND total=? " +
    "AND status IN ('New','Approved','Contacted') " +
    "AND EXISTS (SELECT 1 FROM events e WHERE e.id=bookings.event_id AND e.end_date>=? AND " +
    "(e.slots=0 OR (SELECT COALESCE(SUM(b.qty),0) FROM bookings b WHERE b.event_id=e.id " +
    "AND b.id!=bookings.id AND b.status NOT IN " + RELEASED_SQL + ")+bookings.qty<=e.slots))"
  ).bind(booking.id,booking.pay_id,booking.total,today).run();
  const reviewKey = "payment_review:" + booking.id + ":" + booking.pay_id;
  if (changed.meta?.changes) {
    await db.prepare("UPDATE settings SET value=json_set(value,'$.resolved_at',?) WHERE key=?")
      .bind(new Date().toISOString(),reviewKey).run();
    return {paid:true,confirmed:true,changed:true};
  }
  const latest = await db.prepare("SELECT status,pay_id FROM bookings WHERE id=?").bind(booking.id).first();
  if (latest?.status==="Paid" && latest.pay_id===payment.id) return {paid:true,confirmed:true,changed:false};

  // Keep evidence of received money without promising a booth that is not available.
  const note = {at:new Date().toISOString(),kind:"review",ref:"BYE-"+booking.id,
    result:"Payment received; booking needs review before a booth can be confirmed.",
    body:"Booking "+booking.id+"; check status, event capacity, dates and payment link.",
    payment_request_id:booking.pay_id,amount:payment.amount,currency:payment.currency};
  await db.prepare("INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO NOTHING")
    .bind(reviewKey,JSON.stringify(note)).run();
  return {paid:true,confirmed:false,changed:false,review:true};
}

export async function changeBooking(db, id, body) {
  const current = await db.prepare("SELECT * FROM bookings WHERE id=?").bind(id).first();
  if (!current) throw problem("Booking not found.",404);
  const statuses = ["New","Applied","Waitlist","Approved","Contacted","Paid","Declined","Cancelled"];
  if (body.status !== undefined && !statuses.includes(body.status)) throw problem("Please choose a valid status.");
  if (body.show_public !== undefined && typeof body.show_public !== "boolean") throw problem("Public visibility must be true or false.");
  if (body.status === undefined && body.show_public === undefined) throw problem("No booking change was provided.");
  if (current.status==="Paid" && body.status!==undefined && body.status!=="Paid")
    throw problem("Keep the paid record. Review refunds and cancellations before changing its status.",409);
  const target=body.status===undefined?current.status:body.status;
    if(target==="Paid" && current.status!=="Paid" && await db.prepare("SELECT 1 FROM settings WHERE key=?").bind("payment_link_lock:"+id).first())
      throw problem("Review the unfinished payment-link request before marking this booking Paid.",409);
  const changed=await db.prepare(
    "UPDATE bookings SET status=?,show_public=? WHERE id=? AND status=? AND " +
      "(?!='Paid' OR status='Paid' OR NOT EXISTS (SELECT 1 FROM settings WHERE key='payment_link_lock:'||bookings.id)) AND " +
    "(?=status OR ? IN " + RELEASED_SQL + " OR EXISTS (" +
    "SELECT 1 FROM events e WHERE e.id=bookings.event_id AND (e.slots=0 OR " +
    "(SELECT COALESCE(SUM(b.qty),0) FROM bookings b WHERE b.event_id=e.id AND b.id!=bookings.id " +
    "AND b.status NOT IN " + RELEASED_SQL + ")+bookings.qty<=e.slots)))"
  ).bind(target,body.show_public===undefined?current.show_public:(body.show_public?1:0),
      id,current.status,target,target,target).run();
  if (!changed.meta?.changes) throw problem("The booking changed or this event has no space. Refresh before trying again.",409);
  const released=["Cancelled","Waitlist","Applied","Declined"];
  return {eventId:current.event_id,released:!released.includes(current.status) && released.includes(target)};
}

export function safeWebUrl(value) {
  if (typeof value!=="string") return "";
  try { const u=new URL(value); return ["https:","http:"].includes(u.protocol)?u.href:""; }
  catch { return ""; }
}

export async function readJson(request) {
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json"))
    throw problem("Please send a JSON request.",415);
  let value;
  try { value=JSON.parse(new TextDecoder().decode(await readBytes(request))); }
  catch (err) { if(err.inputStatus) throw err; throw problem("Please send valid JSON."); }
  if (!value || typeof value!=="object" || Array.isArray(value)) throw problem("Please send a JSON object.");
  return value;
}

export async function getSite(db) {
  try {
    const row=await db.prepare("SELECT value FROM settings WHERE key='site'").first();
    if (!row) return {};
    const value=JSON.parse(row.value);
    if (!value || typeof value!=="object" || Array.isArray(value)) throw new Error("Invalid site settings");
    return value;
  } catch { throw problem("Site settings are temporarily unavailable. Please try again later.",503); }
}

export function imageType(bytes) {
  const prefix=(values)=>values.every((v,i)=>bytes[i]===v);
  if (bytes.length>=3 && prefix([255,216,255])) return "image/jpeg";
  if (bytes.length>=8 && prefix([137,80,78,71,13,10,26,10])) return "image/png";
  if (bytes.length>=12 && prefix([82,73,70,70]) && [87,69,66,80].every((v,i)=>bytes[i+8]===v)) return "image/webp";
  return "";
}
