import {validateAddons} from '../../lib/booking-addons.js';
import {sendPaidInvoice} from "../../lib/zoho-invoice.js";
import { paymentEmail } from "../../lib/payment-email.js";
import {fitsSql, peakSql, futureSql, isDaily} from "../../lib/daily-booking.js";
const checkoutUrl=(env,id,url)=>env.PAYMENT_REVIEW_ENABLED==="true" && env.PUBLIC_URL && id ? env.PUBLIC_URL.replace(/\/$/, "")+"/api/checkout/"+encodeURIComponent(id) : url;
import { tryWaitlist } from "../../lib/waitlist.js";
import { RELEASED_SQL, problem as inputError, readBytes, readJson, getSite, confirmPayment, changeBooking, paymentMatches, logNotice, safeWebUrl, imageType } from "../../lib/booking-policy.js";
// Admin site backend. Every request needs the admin password.
// Needs: D1 binding "DB", R2 binding "BUCKET", secret "ADMIN_PASSWORD" (see README.md).
const J = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    "referrer-policy": "no-referrer",
  } });
const NOT_HELD = RELEASED_SQL; // statuses that don't use up a booth
const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
const CATS = ["Food & beverage", "Jewellery & accessories", "Fashion & apparel", "Art & prints", "Home & living", "Beauty & wellness", "Plants & florals", "Kids & toys", "Stationery & crafts", "Zero-waste & sustainable", "Other"];
const contactText=(c,key,n)=>{
  if(c[key]!==undefined && typeof c[key]!=="string") throw inputError("Please check the "+key+" field.");
  return (c[key] || "").trim().slice(0,n);
};
const cFields=(c,cats=CATS)=>[contactText(c,"name",100),contactText(c,"business",100),
  cats.includes(c.category)?c.category:(cats.includes("Other")?"Other":cats[cats.length-1]),
  contactText(c,"phone",30),contactText(c,"email",120),contactText(c,"social",200),contactText(c,"notes",500)];
const catsOf = (site) => (Array.isArray(site.cats) && site.cats.length ? site.cats : CATS);
// Keep only the fields the public site understands, trimmed to sensible lengths.
const T = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
function cleanSite(x) {
  x = x && typeof x === "object" ? x : {};
  const h = x.hero || {}, c = x.contact || {}, bn = x.banner || {};
  const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const key = (k) => (typeof k === "string" && /^[\w./-]{1,120}$/.test(k) ? k : "");
  const cats = [...new Set(arr(x.cats, 40).map((v) => T(v, 40)).filter(Boolean))];
  return {
    hero: { title: T(h.title, 140), text: T(h.text, 600), photos: arr(h.photos, 3).map(key) },
    contact: { wa: T(c.wa, 20).replace(/\D/g, ""), email: T(c.email, 120), ig: safeWebUrl(T(c.ig, 200)), fb: safeWebUrl(T(c.fb, 200)) },
    faq: arr(x.faq, 30).map((f) => ({ q: T(f && f.q, 160), a: T(f && f.a, 1500) })).filter((f) => f.q && f.a),
    themes: arr(x.themes, 3).map((t) => ({ name: T(t && t.name, 40), text: T(t && t.text, 300) })),
    banner: { on: !!bn.on, text: T(bn.text, 200) },
    cats: cats.length ? cats : CATS,
    siteUrl: safeWebUrl(T(x.siteUrl, 200)),
    terms: { text: T(x.terms && x.terms.text, 8000), ver: "" },
    gallery: arr(x.gallery, 12).map((g) => ({ key: key(g && g.key), caption: T(g && g.caption, 120) })).filter((g) => g.key),
    quotes: arr(x.quotes, 8).map((q) => ({ text: T(q && q.text, 400), name: T(q && q.name, 100) })).filter((q) => q.text),
  };
}
const evOut = (r) => ({ ...r, booths: parse(r.booths, []), images: parse(r.images, []) });

function validateEvent(e) {
  for(const field of ["kind","theme","venue","description","includes","pack"])
    if(e[field]!==undefined && typeof e[field]!=="string") throw inputError("Please check the "+field+" field.");
  if(e.apply!==undefined && typeof e.apply!=="boolean" && ![0,1].includes(e.apply)) throw inputError("Please choose a valid application setting.");
  const validDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v + "T00:00:00Z")) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
  if (typeof e.title !== "string" || !e.title.trim() || e.title.length > 200)
    throw inputError("Please enter an event title of up to 200 characters.");
  if (!validDate(e.start_date) || !validDate(e.end_date || e.start_date) || (e.end_date || e.start_date) < e.start_date)
    throw inputError("Please enter valid dates, with the end on or after the start.");
  if (!Number.isSafeInteger(Number(e.slots || 0)) || Number(e.slots || 0) < 0)
    throw inputError("Capacity must be a whole number of booths, or zero for no limit.");
  if (!Array.isArray(e.booths) || !e.booths.length || e.booths.length > 36)
    throw inputError("Please add between 1 and 36 priced table options.");
  const names = new Set(),options=new Set();
  for (const b of e.booths) {
    if (!b || typeof b.name !== "string" || !b.name.trim() || b.name.length > 60 || names.has(b.name.trim().toLowerCase()))
      throw inputError("Each booth type needs a different name of up to 60 characters.");
    names.add(b.name.trim().toLowerCase());
    validateAddons(b.addons);
    if(b.group!==undefined || b.option!==undefined){
      if(typeof b.group!=="string"||!b.group.trim()||b.group.length>60||(typeof b.option!=="string"||!b.option.trim()||b.option.length>60)) throw inputError("Choose a valid booth type and table option.");
      const key=b.group.trim().toLowerCase()+"/"+b.option;
      if(options.has(key))throw inputError("Each booth type can have only one of each table option.");
      options.add(key);
    }
    for(const [field,max] of [["size",40],["details",300]])
      if(b[field]!==undefined && (typeof b[field]!=="string" || b[field].length>max)) throw inputError("Please check the booth "+field+" field.");
    if(b.chairs!==undefined && (!Number.isSafeInteger(b.chairs)||b.chairs<0||b.chairs>100)) throw inputError("Chairs must be a whole number from 0 to 100.");
    if(isDaily(b) && (!(["number","string"].includes(typeof b.daily)) || !/^\d+(\.\d{1,2})?$/.test(String(b.daily)))) throw inputError("Enter a daily price with up to two decimal places.");
    const prices = isDaily(b)?[Number(b.daily)]:[Number(b.weekend || 0), Number(b.week || 0)];
    if (prices.some((p) => !Number.isFinite(p) || p < 0 || p > 1000000) || !prices.some((p) => p > 0))
      throw inputError("Each booth needs a positive price for at least one booking length.");
  }
  if(e.booths.some(isDaily) && (Date.parse(e.end_date||e.start_date)-Date.parse(e.start_date))/86400000>365) throw inputError("Daily-priced events can span up to 366 days.");
  if (e.images !== undefined && (!Array.isArray(e.images) || e.images.some((i) => !i || typeof i.key !== "string" || !/^[\w./-]{1,120}$/.test(i.key))))
    throw inputError("Please choose valid uploaded images.");
}

function evFields(e) {
  const booths = (Array.isArray(e.booths) ? e.booths : []).slice(0, 36).map((b) => ({
    addons:validateAddons(b.addons), name: String(b.name || "").trim().slice(0, 60), size: String(b.size || "").slice(0, 40),
    weekend: +b.weekend || 0, week: +b.week || 0, details: T(b.details,300),
    ...(isDaily(b)?{daily:Number(b.daily)}:{}), ...(b.chairs!==undefined?{chairs:b.chairs}:{}),
    ...(b.group?{group:b.group.trim(),option:b.option}:{}),
  }));
  const images = (Array.isArray(e.images) ? e.images : []).slice(0, 24)
    .filter((i) => i && typeof i.key === "string")
    .map((i) => ({ key: i.key, kind: i.kind === "layout" ? "layout" : "space" }));
  return [e.title.trim(), e.kind || "Craft fair", e.theme || "", e.start_date, e.end_date || e.start_date,
    e.venue || "", +e.slots || 0, e.description || "", JSON.stringify(booths),
    String(e.includes || "").slice(0, 2000), JSON.stringify(images), e.apply ? 1 : 0, String(e.pack || "").trim().slice(0, 6000)];
}

// HitPay helpers. Uses the sandbox until you set HITPAY_BASE to the live address (see README).
const expose = (msg) => Object.assign(new Error(msg), { expose: true });
async function hp(env, path, init = {}) {
  if (!env.HITPAY_API_KEY) throw expose("HitPay isn't connected yet. Add the HITPAY_API_KEY secret (see README).");
  const base = (env.HITPAY_BASE || "https://api.sandbox.hit-pay.com/v1").replace(/\/$/, "");
  const res = await fetch(base + path, {
    ...init, headers: { "X-BUSINESS-API-KEY": env.HITPAY_API_KEY, "X-Requested-With":"XMLHttpRequest", "Accept":"application/json", ...(init.headers || {}) },
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Keep provider response bodies out of the UI and logs: they can contain submitted details.
    const message=res.status===401||res.status===403 ? "HitPay rejected the API credentials. Check that the key belongs to the selected HitPay environment." :
      res.status===400||res.status===422 ? "HitPay rejected the payment details. Check the booking and payment-method settings." :
      "HitPay could not confirm the request. Review it in HitPay before retrying.";
    const fields=Object.keys(j.errors||{}).filter(k=>["amount","currency","payment_methods","payment_methods.0","name","email","purpose","reference_number","expires_after","redirect_url"].includes(k));
    throw Object.assign(expose(message+" (HTTP "+res.status+")"+(fields.length?" Fields: "+fields.join(", ")+".":"")),
      {providerStatus:res.status,definitiveRejection:[400,401,403,422].includes(res.status)});
  }
  return j;
}
// Emails (Resend). Every attempt is written to the "HitPay reports" list so a failure is never silent.
async function logMail(db,result,body) {
  try { await logNotice(db,{kind:"email",result,body:String(body || "").slice(0,300)}); }
  catch { /* logging must not undo a saved payment */ }
}
async function sendMail(env, db, to, subject, text, extras = {}) {
  const list = Array.isArray(to) ? to : to ? [to] : [];
  const missing = ["RESEND_API_KEY", "MAIL_FROM"].filter((k) => !env[k]);
  if (missing.length) { await logMail(db, "Email NOT sent: this admin project is missing " + missing.join(" and ") + ".", subject); return "missing " + missing.join(","); }
  if (!list.length) { await logMail(db, "Email NOT sent: no address to send to (" + subject + "). For the owner email, add the NOTIFY_EMAIL secret to this admin project.", subject); return "no address"; }
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: "Bearer " + env.RESEND_API_KEY, "content-type": "application/json" },
      body: JSON.stringify({ from: env.MAIL_FROM, to: list, subject, text, ...extras }),
    });
    await r.body?.cancel();
    await logMail(db, r.ok ? "Email sent to " + list.join(", ") : "Email FAILED (" + r.status + ") to " + list.join(", "), subject);
    return r.ok ? "sent" : "failed " + r.status;
  } catch (e) { await logMail(db, "Email FAILED: " + e.message, subject); return "error"; }
}
const ownersOf = (env) => String(env.NOTIFY_EMAIL || env.NOTIFY_MAIL || "").split(",").map((x) => x.trim()).filter(Boolean);
// Sends the "payment received" email to you and the confirmation to the vendor. Call only right after a booking changed to Paid.
async function notifyPaid(env, db, bid) {
  const b = await db.prepare("SELECT b.*, e.title AS t, e.start_date AS sd, e.end_date AS ed, e.venue AS v FROM bookings b LEFT JOIN events e ON e.id = b.event_id WHERE b.id = ?").bind(bid).first();
  if (!b) return;
  await sendMail(env, db, ownersOf(env), `Payment received: ${b.business || b.name}`, `${b.business || b.name} paid $${b.total} for ${b.t}. The booking is now marked Paid.`);
    const email = paymentEmail(b);
    await sendMail(env, db, b.email, `Payment received: your booth at ${b.t}`, email.text, {html:email.html,attachments:email.attachments});
}
async function applyPayment(env, db, booking, payment) {
  const result=await confirmPayment(db,booking,payment);
  if (result.changed) {
    await notifyPaid(env,db,booking.id);
    await sendPaidInvoice(env,db,booking.id);
  }
  return result;
}

export async function onRequest({ request: r, env, params }) {
  const [a, id, sub] = params.path || [];
  const m = r.method;
  const db = env.DB;
  const admin = env.ADMIN_PASSWORD && r.headers.get("authorization") === "Bearer " + env.ADMIN_PASSWORD;

  try {
    // Photos are public anyway, so <img> tags can load them without the password.
    if (a === "img" && id && m === "GET") {
      const o = await env.BUCKET.get(id);
      if (!o) return new Response("Not found", { status: 404 });
      return new Response(o.body, {
        headers: {
          "content-type": o.httpMetadata?.contentType || "image/jpeg",
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff",
        },
      });
    }

    // ---- everything below needs the password ----
    if (!admin) return J({ error: "Wrong or missing password." }, 401);

    if (a === "events" && id && ["PUT","DELETE"].includes(m)) {
      const removed=await db.prepare("SELECT 1 FROM settings WHERE key=? AND json_extract(value,'$.removed')=1").bind("event_archived:"+id).first();
      if(removed)return J({error:"This event listing was permanently removed. Its booking history is still available."},409);
    }
    if (a === "events" && id && sub === "remove-listing" && m === "DELETE") {
      const event=await db.prepare("SELECT id FROM events WHERE id=?").bind(id).first();
      if(!event)return J({error:"Event not found."},404);
      const result=await db.prepare("INSERT INTO settings(key,value) SELECT 'event_archived:'||id,? FROM events WHERE id=? AND end_date < date('now','+8 hours') ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(JSON.stringify({removed:true,removed_at:new Date().toISOString()}),id).run();
      if(!result.meta.changes)return J({error:"Permanent removal is available only after the event ends (Singapore time). Use Archive for now."},409);
      return J({ok:true});
    }
    if (a === "events" && id && sub === "archive" && m === "PUT") {
      const {archived}=await readJson(r);
      if(typeof archived!=="boolean")return J({error:"Choose archive or restore."},400);
      const event=await db.prepare("SELECT id FROM events WHERE id=?").bind(id).first();
      if(!event)return J({error:"Event not found."},404);
      const key="event_archived:"+event.id;
      if(archived)await db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING").bind(key,JSON.stringify({archived_at:new Date().toISOString()})).run();
      else await db.prepare("DELETE FROM settings WHERE key=?").bind(key).run();
      return J({ok:true,archived});
    }
    if (a === "ping") {
      let upgraded = true;
      try { await db.prepare("SELECT show_public, terms_at FROM bookings LIMIT 1").first(); await db.prepare("SELECT apply, pack FROM events LIMIT 1").first(); await db.prepare("SELECT phone FROM subscribers LIMIT 1").first(); } catch { upgraded = false; }
      return J({ ok: true, upgraded });
    }

    // ---- PayNow payment link for one booking (fixed amount) ----
    if (a === "bookings" && id && sub === "pay" && m === "POST") {
      const b = await db.prepare(`SELECT b.*, e.title AS event_title FROM bookings b
                                  LEFT JOIN events e ON e.id = b.event_id WHERE b.id = ?`).bind(id).first();
      if (!b) return J({ error: "Booking not found." }, 404);
      const {regenerate}=await readJson(r);
      if(regenerate!==undefined && typeof regenerate!=="boolean") return J({error:"Regenerate must be true or false."},400);
      if (!["New","Approved","Contacted"].includes(b.status)) return J({error:"Only an active, unpaid booking can receive a payment link."},409);
      if (b.pay_id) {
        const existing=await hp(env,"/payment-requests/"+encodeURIComponent(b.pay_id));
        if (!paymentMatches(b,existing)) return J({error:"The existing payment link needs review."},409);
        if (existing.status==="completed") {
          await applyPayment(env,db,b,existing);
          return J({error:"This payment was received. Check its confirmation before creating another link."},409);
        }
        if (existing.status==="pending" && !regenerate && safeWebUrl(b.pay_url)) return J({url:checkoutUrl(env,b.pay_id,b.pay_url)});
        if (!["expired","canceled","cancelled","failed"].includes(existing.status))
          return J({error:"The old link is still active. Cancel it in HitPay or wait until it expires before creating another."},409);
      }
      if (!(b.total>0)) return J({error:"This booking has no price, so there is nothing to charge."},400);
      const currentEvent=await db.prepare("SELECT end_date FROM events WHERE id=?").bind(b.event_id).first();
      if(!currentEvent || currentEvent.end_date<new Date(Date.now()+8*3600e3).toISOString().slice(0,10))
        return J({error:"This event is no longer open for payment links."},409);
      // A durable lock prevents two clicks from creating two provider requests.
      if(!env.HITPAY_API_KEY) return J({error:"Payment service is not configured."},503);
      const lock="payment_link_lock:"+b.id;
      const claim=JSON.stringify({at:new Date().toISOString(),booking_id:b.id,old_request_id:b.pay_id,attempt:crypto.randomUUID()});
      const claimed=await db.prepare("INSERT INTO settings(key,value) SELECT ?,? FROM bookings b WHERE b.id=? AND b.pay_id=? AND b.status=? AND b.total=? " +
        "AND EXISTS (SELECT 1 FROM events e WHERE e.id=b.event_id AND " +fitsSql("e","b")+" AND "+futureSql("b","date('now','+8 hours')")+") ON CONFLICT(key) DO NOTHING")
        .bind(lock,claim,b.id,b.pay_id,b.status,b.total).run();
      if(!claimed.meta.changes) return J({error:"A previous payment-link attempt needs review. Open HitPay reports and check booking "+b.id+" in HitPay before trying again."},409);
      const form = new URLSearchParams();
      form.set("amount", Number(b.total).toFixed(2));
      form.set("currency", "SGD");
      form.set("allow_repeated_payments", "false");
      form.append("payment_methods[]", "paynow_online");
      form.set("name", b.name);
      if (b.email) form.set("email", b.email);
      // HitPay emails its own receipt only after successful payment.
      form.set("send_email", b.email && !env.previewConfirmed ? "true" : "false");
      form.set("send_sms", "false");
      form.set("purpose", `${b.event_title || "Event"}: ${b.qty} x ${b.booth_type || "booth"}, ${b.duration}`.slice(0, 200));
      form.set("reference_number", "BOOK-" + b.id);
      // Single-use links use a duration. Default 72 hours; change with PAY_EXPIRY_HOURS.
      const hrs = Math.min(Math.max(Number(env.PAY_EXPIRY_HOURS) || 72, 1), 24 * 60);
      form.set("expires_after", Math.ceil(hrs * 60) + " mins");
      // After paying, HitPay sends the vendor back to this page, which checks the payment with HitPay and sends the emails.
      if (env.PUBLIC_URL) form.set("redirect_url", env.PUBLIC_URL.replace(/\/$/, "") + "/api/paid");
      // Register payment_request.completed in the HitPay dashboard for PUBLIC_URL + /api/hitpay.
      let j;
      try {
        j=await hp(env,"/payment-requests",{method:"POST",body:form});
        if(typeof j.id!=="string" || !safeWebUrl(j.url)) throw expose("HitPay did not return a valid payment link. Review the request before retrying.");
      } catch(error) {
        const message=error.expose?error.message:"The connection to HitPay ended without a confirmed result. Check booking "+b.id+" in HitPay before trying again.";
        if(error.definitiveRejection) {
          await db.prepare("DELETE FROM settings WHERE key=? AND value=?").bind(lock,claim).run();
        } else {
          await db.prepare("UPDATE settings SET value=? WHERE key=? AND value=?")
            .bind(JSON.stringify({...JSON.parse(claim),failure:message,provider_status:error.providerStatus||null}),lock,claim).run();
        }
        try { await logNotice(db,{kind:"payment-link",result:message,body:"Booking "+b.id+(error.definitiveRejection?"; rejected before creation. Correct the settings before retrying.":"; outcome uncertain. Retry remains blocked.")}); } catch { /* preserve the payment result if reporting fails */ }
        throw expose(message);
      }
      // Keep the provider identity even if the booking changed while the request was in flight.
      await db.prepare("UPDATE settings SET value=? WHERE key=?")
        .bind(JSON.stringify({at:new Date().toISOString(),booking_id:b.id,old_request_id:b.pay_id,request_id:j.id}),lock).run();
      const saved=await db.prepare("UPDATE bookings SET pay_id=?,pay_url=? WHERE id=? AND pay_id=? AND status=? AND total=?")
        .bind(j.id,j.url,id,b.pay_id,b.status,b.total).run();
      if(!saved.meta.changes) return J({error:"The booking changed while the link was created. Review the new request in HitPay before sending it."},409);
      await db.prepare("DELETE FROM settings WHERE key=?").bind(lock).run();
      return J({url:checkoutUrl(env,j.id,j.url)},201);
    }
    if (a === "bookings" && id && sub === "pay" && m === "GET") {
      const b=await db.prepare("SELECT * FROM bookings WHERE id=?").bind(id).first();
      if(!b) return J({error:"Booking not found."},404);
      if(!b.pay_id) return J({status:"none",paid:false,confirmed:false});
      const payment=await hp(env,"/payment-requests/"+encodeURIComponent(b.pay_id));
      return J({status:payment.status || "unknown",...await applyPayment(env,db,b,payment)});
    }

    if (a === "mailtest" && m === "POST") {
      const to = ownersOf(env);
      const r = await sendMail(env, db, to, "Test email from your admin site", "If you can read this, payment emails from the admin site will reach you.");
      return J({ result: r, to, from: env.MAIL_FROM || null, hasKey: !!env.RESEND_API_KEY });
    }

    if (a === "hooklog" && m === "GET") {
      const cur = await db.prepare("SELECT value FROM settings WHERE key = 'hooklog'").first();
      const review=await db.prepare("SELECT value FROM settings WHERE key LIKE 'payment_review:%' AND json_extract(value,'$.resolved_at') IS NULL").all();
      const locks=await db.prepare("SELECT value FROM settings WHERE key LIKE 'payment_link_lock:%'").all();
      return J([...review.results.map(r=>JSON.parse(r.value)),...locks.results.map(r=>{
        const x=JSON.parse(r.value);return {at:x.at,kind:"review",result:"Payment link request needs review."+(x.failure?" "+x.failure:""),body:"Booking "+x.booking_id+"; check HitPay before clearing the link lock."};
      }),...(cur?parse(cur.value,[]):[])].sort((a,b)=>b.at.localeCompare(a.at)));
    }

    if (a === "events" && m === "GET") {
      const { results } = await db
        .prepare(
          `SELECT e.*, EXISTS(SELECT 1 FROM settings WHERE key='event_archived:'||e.id AND json_extract(value,'$.removed')=1) AS removed, EXISTS(SELECT 1 FROM settings WHERE key='event_archived:'||e.id) AS archived, ${peakSql("e")} AS booked
           FROM events e ORDER BY start_date`
        ).all();
      return J(results.map(evOut));
    }

    if (a === "upload" && m === "POST") {
      const type = r.headers.get("content-type") || "";
      const ext = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" }[type];
      if (!ext) return J({ error: "Please use JPG, PNG or WebP images." }, 400);
      const buf=await readBytes(r,6e6);
      if(imageType(buf)!==type) return J({error:"The file contents do not match the selected image type."},400);
      const key = crypto.randomUUID() + "." + ext;
      await env.BUCKET.put(key, buf, { httpMetadata: { contentType: type } });
      return J({ key }, 201);
    }

    if (a === "bookings" && m === "GET") {
      const { results } = await db
        .prepare(`SELECT b.*, e.title AS event_title, EXISTS(SELECT 1 FROM settings WHERE key='payment_link_lock:'||b.id) AS payment_link_pending FROM bookings b
                  LEFT JOIN events e ON e.id = b.event_id ORDER BY b.id DESC`).all();
      return J(results.map(b=>({...b,pay_url:checkoutUrl(env,b.pay_id,b.pay_url),can_delete:b.status!=="Paid"&&!b.pay_id&&!b.pay_url&&!b.payment_link_pending,
        delete_reason:b.status==="Paid"?"Paid booking: kept in payment history.":b.pay_id||b.pay_url?"Payment link issued: kept for tracking.":b.payment_link_pending?"Payment request in progress: kept for tracking.":""})));
    }
    if (a === "bookings" && id && m === "PATCH") {
      const body = await readJson(r);
      if(body.status==="Paid") {
        const booking=await db.prepare("SELECT * FROM bookings WHERE id=?").bind(id).first();
        if(booking?.pay_id && booking.status!=="Paid") {
          if(body.show_public!==undefined && typeof body.show_public!=="boolean") return J({error:"Public visibility must be true or false."},400);
          const payment=await hp(env,"/payment-requests/"+encodeURIComponent(booking.pay_id));
          const result=await applyPayment(env,db,booking,payment);
          if(!result.confirmed) return J({error:result.review?"Payment received; review capacity and booking status first.":"HitPay has not confirmed this payment."},409);
        }
      }
      const change=await changeBooking(db,id,body);
      const waitlist=change.released?await tryWaitlist(env,db,change.eventId):null;
      return J({ok:true,waitlist});
    }
    // Check every unpaid payment link with HitPay in one go (safety net if the automatic update ever misses one).
    if (a === "payments" && id === "check" && m === "POST") {
      const body=await readJson(r);
      const after=Number(body.after || 0);
      if(!Number.isSafeInteger(after) || after<0) return J({error:"Invalid payment page."},400);
      const {results}=await db.prepare("SELECT * FROM bookings WHERE pay_id!='' AND status!='Paid' AND id>? ORDER BY id LIMIT 40").bind(after).all();
      let paid=0,review=0; const failed=[];
      for(const b of results) {
        try {
          const payment=await hp(env,"/payment-requests/"+encodeURIComponent(b.pay_id));
          const result=await applyPayment(env,db,b,payment);
          if(result.changed) paid++;
          if(result.review) review++;
        } catch { failed.push(b.id); }
      }
      return J({checked:results.length,paid,review,failed,next:results.length===40?results.at(-1).id:null});
    }
    if (a === "bookings" && id && m === "DELETE") {
      const b=await db.prepare("SELECT id,event_id,status FROM bookings WHERE id=?").bind(id).first();
      if(!b) return J({error:"Booking not found."},404);
      const removed=await db.prepare("DELETE FROM bookings WHERE id=? AND status!='Paid' AND pay_id='' AND pay_url='' AND NOT EXISTS (SELECT 1 FROM settings WHERE key=?)")
        .bind(id,"payment_link_lock:"+id).run();
      if(!removed.meta.changes) return J({error:"This booking has a payment record, payment link or payment request in progress. It cannot be deleted here. You can delete unpaid bookings without any payment link or request."},409);
      const waitlist=!["Cancelled","Waitlist","Applied","Declined"].includes(b.status)?await tryWaitlist(env,db,b.event_id):null;
      return J({ok:true,waitlist});
    }

    if(a==="waitlist" && id==="notify" && m==="POST") {
      const body=await readJson(r),eventId=Number(body.event_id),after=Number(body.after||0);
      if(!["string","number"].includes(typeof body.event_id)||!Number.isSafeInteger(eventId)||eventId<1||(body.after!==undefined&&!["string","number"].includes(typeof body.after))||!Number.isSafeInteger(after)||after<0) return J({error:"Choose an event first."},400);
      return J(await tryWaitlist(env,db,eventId,{retry:true,after}));
    }

    if (a === "events" && m === "POST") {
      const e = await readJson(r);
      validateEvent(e);
      await db
        .prepare(`INSERT INTO events (title, kind, theme, start_date, end_date, venue, slots, description, booths, includes, images, apply, pack, pack_token)
                  VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(...evFields(e), evFields(e)[12] ? crypto.randomUUID().replace(/-/g, "") : "").run();
      return J({ ok: true }, 201);
    }
    if (a === "events" && id && m === "PUT") {
      const e = await readJson(r);
      validateEvent(e);
      const f = evFields(e);
      const old = await db.prepare("SELECT pack_token,slots,start_date,end_date FROM events WHERE id = ?").bind(id).first();
      if (!old) return J({ error: "Event not found." }, 404);
      if((e.start_date!==old.start_date || (e.end_date||e.start_date)!==old.end_date) && await db.prepare("SELECT 1 FROM bookings WHERE event_id=? LIMIT 1").bind(id).first()) return J({error:"This event has bookings. Keep its dates unchanged or create a separate event."},409);
      const token = f[12] ? (old && old.pack_token) || crypto.randomUUID().replace(/-/g, "") : "";
      const updated=await db
        .prepare(`UPDATE events SET title=?, kind=?, theme=?, start_date=?, end_date=?, venue=?, slots=?,
                  description=?, booths=?, includes=?, images=?, apply=?, pack=?, pack_token=? WHERE id=?
                  AND (?=slots OR ?=0 OR ? >= ${peakSql("events")})
                  AND ((start_date=? AND end_date=?) OR NOT EXISTS (SELECT 1 FROM bookings WHERE event_id=events.id))`)
        .bind(...f, token, id,f[6],f[6],f[6],f[3],f[4]).run();
      if(!updated.meta.changes) return J({error:"Capacity cannot be lower than the booths already reserved."},409);
      const grew=old.slots>0 && (f[6]===0 || f[6]>old.slots);
      return J({ok:true,waitlist:grew?await tryWaitlist(env,db,id):null});
    }
    if (a === "events" && id && m === "DELETE") {
      const row = await db.prepare("SELECT id FROM events WHERE id = ?").bind(id).first();
      if (!row) return J({ error: "Event not found." }, 404);
      const removed = await db.prepare("DELETE FROM events WHERE id = ? AND NOT EXISTS (SELECT 1 FROM bookings WHERE event_id = ?)").bind(id, id).run();
      if (!removed.meta.changes) return J({ error: "This event has bookings. Use Archive to hide it while keeping your records." }, 409);
      // Uploaded images may be used by other events or the homepage, so keep them.
      return J({ ok: true });
    }

    // ---- contacts (vendors and their brand line) ----
    if (a === "contacts" && !id && m === "GET") {
      const { results } = await db.prepare("SELECT * FROM contacts ORDER BY lower(CASE WHEN business != '' THEN business ELSE name END)").all();
      return J(results);
    }
    if (a === "contacts" && !id && m === "POST") {
      const f = cFields(await readJson(r), catsOf(await getSite(db)));
      if (!f[0]) return J({ error: "A name is needed." }, 400);
      await db.prepare("INSERT INTO contacts (name, business, category, phone, email, social, notes) VALUES (?,?,?,?,?,?,?)").bind(...f).run();
      return J({ ok: true }, 201);
    }
    if (a === "contacts" && id && m === "PUT") {
      const f = cFields(await readJson(r), catsOf(await getSite(db)));
      if (!f[0]) return J({ error: "A name is needed." }, 400);
      const changed=await db.prepare("UPDATE contacts SET name=?, business=?, category=?, phone=?, email=?, social=?, notes=? WHERE id=?").bind(...f, id).run();
      if(!changed.meta.changes) return J({error:"Contact not found."},404);
      return J({ ok: true });
    }
    if (a === "contacts" && id && m === "DELETE") {
      const removed=await db.prepare("DELETE FROM contacts WHERE id = ?").bind(id).run();
      if(!removed.meta.changes) return J({error:"Contact not found."},404);
      return J({ ok: true });
    }

    if (a === "subscribers" && !id && m === "GET") {
      const { results } = await db.prepare("SELECT * FROM subscribers ORDER BY id DESC").all();
      return J(results);
    }
    if (a === "subscribers" && id && m === "DELETE") {
      const removed=await db.prepare("DELETE FROM subscribers WHERE id = ?").bind(id).run();
      if(!removed.meta.changes) return J({error:"Subscriber not found."},404);
      return J({ ok: true });
    }

    // One file with everything, to keep somewhere safe. Photos stay in R2 and aren't included.
    if (a === "backup" && m === "GET") {
      const all = async (t) => (await db.prepare(`SELECT * FROM ${t}`).all()).results;
      const out = { saved_at: new Date().toISOString(), events: await all("events"), bookings: await all("bookings"), contacts: await all("contacts"), subscribers: await all("subscribers"), settings: await all("settings") };
      return new Response(JSON.stringify(out, null, 1), { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", "content-type": "application/json", "content-disposition": `attachment; filename="backyardeventssg-backup-${out.saved_at.slice(0, 10)}.json"` } });
    }

    if (a === "settings" && m === "GET") return J(await getSite(db));
    if (a === "settings" && m === "PUT") {
      const site = cleanSite(await readJson(r));
      const before = await getSite(db);
      const oldT = before.terms || {};
      site.terms.ver = site.terms.text ? (oldT.text === site.terms.text && oldT.ver ? oldT.ver : new Date().toISOString()) : "";
      await db.prepare("INSERT INTO settings (key, value) VALUES ('site', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(JSON.stringify(site)).run();
      return J(site);
    }

    return J({ error: "Not found." }, 404);
  } catch (err) {
    if (err && err.inputStatus) return J({ error: err.message }, err.inputStatus);
    if (err && err.expose) return J({ error: err.message }, 502);
    return J({ error: "Something went wrong on our side." }, 500);
  }
}



