import {previewFetch} from "./test-provider.js";
import {sendPaidInvoice} from "./zoho-invoice.js";
import { paymentEmail } from "./payment-email.js";
import {isDaily, quoteDaily, fitsSql, availability} from "./daily-booking.js";
import {paymentReview} from "./payment-review.js";
import { RELEASED_SQL, problem as inputError, readBytes, readJson, getSite, confirmPayment, paymentMatches, logNotice, safeWebUrl } from "./booking-policy.js";
// Public site backend. Serves only what visitors need: events, images, booking requests.
// It has no admin features and no password. Needs D1 binding "DB" and R2 binding "BUCKET".
// Optional secret HITPAY_SALT lets HitPay tell us a booking was paid (signature is checked).
const J = (d, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "content-security-policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    "referrer-policy": "no-referrer",
  } });
const parse = (s, d) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
const textField = (body, name, limit) => {
  const value = body[name] ?? "";
  if (typeof value !== "string") throw inputError("Please check the " + name + " field.");
  return value.trim().slice(0, limit);
};

const CATS = ["Food & beverage", "Jewellery & accessories", "Fashion & apparel", "Art & prints", "Home & living", "Beauty & wellness", "Plants & florals", "Kids & toys", "Stationery & crafts", "Zero-waste & sustainable", "Other"];
const catsOf = (site) => (Array.isArray(site.cats) && site.cats.length ? site.cats : CATS);
const NOT_HELD = RELEASED_SQL; // statuses that don't use up a booth
const evOut = (r, vend = []) => {
  const o = { ...r, booths: parse(r.booths, []), images: parse(r.images, []), apply: r.apply ? 1 : 0 };
  delete o.pack; delete o.pack_token; // the vendor info pack is only given out through its private link
  const seen = new Set();
  o.vendors = vend.filter((v) => v.event_id === r.id && !seen.has(v.business.toLowerCase()) && seen.add(v.business.toLowerCase()))
    .map((v) => ({ business: v.business, category: v.category, social: v.social }));
  return o;
};

// Mail failures are visible to the organiser without undoing a saved booking or payment.
async function sendMail(env, to, subject, text, extras = {}) {
  const recipients=Array.isArray(to)?to:to?[to]:[];
  let result;
  if (!env.RESEND_API_KEY || !env.MAIL_FROM || !recipients.length) result="Email NOT sent: mail settings or recipient missing.";
  else {
    try {
      const response=await previewFetch(env,"https://api.resend.com/emails", {
        method:"POST",headers:{authorization:"Bearer "+env.RESEND_API_KEY,"content-type":"application/json"},
        body:JSON.stringify({from:env.MAIL_FROM,to:recipients,subject,text,...extras})
      });
      result=response.ok?"Email accepted by provider.":"Email FAILED ("+response.status+").";
    } catch { result="Email FAILED: provider unavailable."; }
  }
  try { await logNotice(env.DB,{kind:"email",result,body:"Public-site notification"}); } catch { /* retain the saved booking */ }
}
const owners = (env) => String(env.NOTIFY_EMAIL || env.NOTIFY_MAIL || "").split(",").map((x) => x.trim()).filter(Boolean);
// Sends the "payment received" email to you and the confirmation to the vendor. Call only right after a booking changed to Paid.
async function notifyPaid(env, db, bid) {
  const b = await db.prepare("SELECT b.*, e.title AS t, e.start_date AS sd, e.end_date AS ed, e.venue AS v FROM bookings b LEFT JOIN events e ON e.id = b.event_id WHERE b.id = ?").bind(bid).first();
  if (!b) return;
  await sendMail(env, owners(env), `Payment received: ${b.business || b.name}`, `${b.business || b.name} paid $${b.total} for ${b.t}. The booking is now marked Paid.`);
    const email = paymentEmail(b);
    await sendMail(env, b.email, `Payment received: your booth at ${b.t}`, email.text, {html:email.html,attachments:email.attachments});
}
async function applyPayment(env, db, booking, payment) {
  const result=await confirmPayment(db,booking,payment);
  if (result.changed) {
    await notifyPaid(env,db,booking.id);
    await sendPaidInvoice(env,db,booking.id);
  }
  return result;
}

const hpGet = async (env, path) => {
  const base = (env.HITPAY_BASE || "https://api.sandbox.hit-pay.com/v1").replace(/\/$/, "");
  const res = await previewFetch(env,base + path, { headers: { "X-BUSINESS-API-KEY": env.HITPAY_API_KEY || "", "X-Requested-With":"XMLHttpRequest" } });
  const j = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, j };
};
const page = (title, msg) => new Response(
  `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>` +
  `<body style="font:18px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.2rem;color:#181818"><h1 style="font-size:1.6rem">${title}</h1><p>${msg}</p><p><a href="/" style="color:#7a3ff0">Back to Backyard Events SG</a></p></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

async function signedBy(raw, sig, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...mac].map((x) => x.toString(16).padStart(2, "0")).join("");
  return sig.length === hex.length && [...hex].reduce((n, c, i) => n | (c.charCodeAt(0) ^ sig.charCodeAt(i)), 0) === 0;
}

export async function onRequest({ request: r, env, params }) {
  const [a, id] = params.path || [];
  const m = r.method;
  const db = env.DB;

  try {
    if (a === "checkout" && env.PAYMENT_REVIEW_ENABLED === "true") return await paymentReview(r,env,id);
    if (a === "events" && m === "GET") {
      const { results } = await db
        .prepare(
          `SELECT e.*, COALESCE((SELECT SUM(qty) FROM bookings b
             WHERE b.event_id = e.id AND b.status NOT IN ${NOT_HELD}), 0) AS booked
           FROM events e ORDER BY start_date`
        ).all();
      let vend = [];
      try {
        vend = (await db.prepare("SELECT event_id, business, category, social FROM bookings WHERE show_public = 1 AND business != '' AND status IN ('Approved','Paid') ORDER BY lower(business)").all()).results;
      } catch { /* upgrade.sql not run yet */ }
      const alerts=env.WAITLIST_ALERTS_ENABLED==="true" && !!env.RESEND_API_KEY && !!env.MAIL_FROM && !!safeWebUrl(env.PUBLIC_URL);
      return J(await Promise.all(results.map(async (r) => ({...evOut(r,vend),availability:await availability(db,r),waitlist_email_alerts:alerts}))));
    }

    // Private vendor info pack: only works with the secret link the admin copies for each event.
    if (a === "pack" && id && m === "GET") {
      const row = await db.prepare("SELECT title, pack, pack_token FROM events WHERE id = ?").bind(id).first();
      const t = new URL(r.url).searchParams.get("t") || "";
      if (!row || !row.pack || !row.pack_token || t !== row.pack_token) return J({ error: "This link isn't valid." }, 404);
      return J({ title: row.title, pack: row.pack });
    }

    // Shoppers joining the WhatsApp list.
    if (a === "subscribe" && m === "POST") {
      const b = await readJson(r);
      if (b.website) return J({ ok: true });
      const name = textField(b, "name", 80);
      const phone = textField(b, "phone", 30);
      if (!/^[+()\d .-]+$/.test(phone)) return J({ error: "Please enter a valid WhatsApp number." }, 400);
      let n = phone.replace(/\D/g, "");
      if (n.length === 8) n = "65" + n;
      if (!name || n.length < 9 || n.length > 15) return J({ error: "Please add your name and a valid WhatsApp number." }, 400);
      if (b.consent !== true) return J({ error: "Please tick the box so we know you're happy to hear from us." }, 400);
      await db.prepare("INSERT INTO subscribers (name, phone) VALUES (?, ?) ON CONFLICT(phone) DO NOTHING").bind(name, n).run();
      return J({ ok: true }, 201);
    }

    if (a === "settings" && m === "GET") {
      const site = await getSite(db);
      return new Response(JSON.stringify(site), { headers: { "content-type": "application/json", "cache-control": "public, max-age=30" } });
    }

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

    if (a === "book" && m === "POST") {
      const b = await readJson(r);
      if (b.website) return J({ ok: true }); // spam trap: real people leave this empty
      const name = textField(b, "name", 100);
      const phone = textField(b, "phone", 30);
      const eventId = Number(b.event_id);
      if (!name || !["string","number"].includes(typeof b.event_id) || !Number.isSafeInteger(eventId) || eventId < 1)
        return J({ error: "Name, phone and a valid event are needed." }, 400);
      if (!/^[+()\d .-]+$/.test(phone) || !/^\d{8,15}$/.test(phone.replace(/\D/g, "")))
        return J({ error: "Please enter a valid WhatsApp number." }, 400);
      const ev = await db.prepare("SELECT * FROM events WHERE id = ?").bind(eventId).first();
      if (!ev) return J({ error: "That event no longer exists." }, 404);
      const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
      if (ev.end_date < today) return J({ error: "Bookings for this event have closed." }, 400);
      const email = textField(b, "email", 120);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return J({ error: "A valid email address is needed." }, 400);
      const site = await getSite(db);
      const terms = site.terms && site.terms.text ? site.terms : null;
      if (terms && b.terms !== true) return J({ error: "Please accept the terms to continue." }, 400);
      const cats = catsOf(site);
      const category = cats.includes(b.category) ? b.category : (cats.includes("Other") ? "Other" : cats[cats.length - 1]);
      let duration = b.duration;
      const qty = Number(b.qty ?? 1);
      if ((b.qty!==undefined && !["string","number"].includes(typeof b.qty)) || !Number.isSafeInteger(qty) || qty < 1 || qty > 20)
        return J({ error: "Please choose a whole number of booths from 1 to 20." }, 400);
      const social = textField(b, "social", 200);
      const note = textField(b, "note", 500);
      if (ev.apply && (!social || !note)) return J({ error: "This market is by application. Please add a link to your products and tell us what you sell." }, 400);
      const booths = parse(ev.booths, []);
      const booth = Array.isArray(booths) && booths.find((x) => x && x.name === b.booth_type);
      if (!booth) return J({ error: "Please choose one of this event's booth types." }, 400);
      let price, total;
      if(isDaily(booth)){({duration,price,total}=quoteDaily(ev,booth,b.dates,qty,today));}
      else {
        if(!["Weekend","Full week"].includes(duration)) return J({error:"Please choose an available booking length."},400);
        if(b.dates!==undefined) return J({error:"This option uses its saved weekend or full-week package."},400);
        price=Number(duration === "Full week" ? booth.week : booth.weekend);
        total=Math.round(price*qty*100)/100;
      }
      if (!Number.isFinite(price) || price <= 0)
        return J({ error: "That booking length is not available for this booth." }, 400);

      const business = textField(b, "business", 100);
      const when = new Date().toISOString();
      let saved;
      try {
        // The capacity check and insertion are one statement, so simultaneous requests cannot both take the last booth.
        saved = await db.prepare(
          "INSERT INTO bookings (event_id, booth_type, duration, total, name, business, phone, email, social, category, qty, note, status, terms_at, terms_ver) " +
          "SELECT e.id,?,?,?,?,?,?,?,?,?,?,?, CASE WHEN NOT " + fitsSql("e","requested") + " " +
          "THEN 'Waitlist' WHEN e.apply=1 THEN 'Applied' ELSE 'New' END,?,? FROM events e CROSS JOIN (SELECT NULL AS id, ? AS duration, ? AS qty) requested WHERE e.id=? AND e.end_date>=? AND e.booths=? AND e.apply=? AND e.start_date=? AND e.end_date=? RETURNING status"
        ).bind(booth.name, duration, total, name, business, phone, email, social, category, qty, note,
          terms ? when : "", terms ? String(terms.ver || "") : "",duration,qty,ev.id,today,ev.booths,ev.apply,ev.start_date,ev.end_date).first();
      } catch (err) {
        if (/no (?:such )?(?:column|table)|has no column/i.test(String(err.message)))
          return J({ error: "Online booking is temporarily unavailable. Please contact us to reserve a booth." }, 503);
        throw err;
      }
      if (!saved) return J({error:"This event changed. Refresh its details before booking."},409);
      const status = saved.status;
      // Unverified submissions can add a contact, but only the admin can edit an existing contact.
      try {
        let digits=phone.replace(/\D/g,"");
        if(digits.length===8) digits="65"+digits;
        const cleaned="replace(replace(replace(replace(replace(replace(phone,' ',''),'+',''),'-',''),'(',''),')',''),'.','')";
        const normalized="CASE WHEN length("+cleaned+")=8 THEN '65'||"+cleaned+" ELSE "+cleaned+" END";
        await db.prepare("INSERT INTO contacts (name,business,category,phone,email,social) SELECT ?,?,?,?,?,? WHERE NOT EXISTS ("+
          "SELECT 1 FROM contacts WHERE lower(trim(email))=lower(?) OR "+normalized+"=?)")
          .bind(name,business,category,phone,email,social,email,digits).run();
      } catch (e) { /* a contacts problem must never lose a booking */ }

      // Emails (only if Resend is set up): a heads-up to you, and a receipt for the vendor.
      const wa = (site.contact && site.contact.wa) || env.WA_NUMBER || "6590267588";
      const what = `${ev.title}: ${qty} x ${b.booth_type || "booth"}, ${duration}` + (price ? `, total $${price * qty}` : "");
      await sendMail(env, owners(env), `New ${status === "New" ? "booking" : status.toLowerCase()}: ${business || name}`,
        `${status === "New" ? "New booking request" : "New " + status.toLowerCase() + " entry"}\n\n${what}\n\nName: ${name}\nBrand: ${business}\nCategory: ${category}\nWhatsApp: ${phone}\nEmail: ${email}\nLink: ${social}\nNote: ${note}\n\nOpen your admin site to reply.`);
      const next = status === "Applied" ? "We'll look through your application and reply on WhatsApp."
        : status === "Waitlist" ? "Your request is on the waitlist. Joining does not reserve a booth or take payment. If space becomes available, the organiser can contact you about this request."
        : `To confirm, please message us on WhatsApp: https://wa.me/${wa}\nOnce confirmed, we'll send you a PayNow link for the exact amount.`;
      await sendMail(env, email, `We got your request: ${ev.title}`,
        `Hi ${name},\n\nThanks for your interest in ${ev.title}.\n\n${what}\n\n${next}\n\nBackyard Events SG`);
      return J({ ok: true, total, duration, status }, 201);
    }

    // A redirect is only a prompt to check with the provider, never proof of payment.
    if (a === "paid" && m === "GET") {
      const q=new URL(r.url).searchParams;
      const rid=q.get("reference") || q.get("payment_request_id") || q.get("id") || "";
      const b=rid?await db.prepare("SELECT * FROM bookings WHERE pay_id=?").bind(rid).first():null;
      if (!b || !env.HITPAY_API_KEY) return page("We're checking your payment","Please contact us if your payment has completed but you have not received a confirmation.");
      try {
        const response=await hpGet(env,"/payment-requests/"+encodeURIComponent(rid));
        if (!response.ok) throw new Error("Provider unavailable");
        const result=await applyPayment(env,db,b,response.j);
        if (result.confirmed) {
          let invoiceStatus='';
          try { const row=await db.prepare("SELECT value FROM settings WHERE key=?").bind('zoho_invoice_BYE_'+b.id).first(); invoiceStatus=JSON.parse(row?.value||'{}').status||''; } catch { /* confirmation remains available if invoice history is unavailable */ }
          const invoiceMessage=invoiceStatus==='sent'?'Your paid invoice has been emailed to the address used for your booking. Please check your inbox and spam folder.':invoiceStatus==='review'?'Your booking is confirmed. Your invoice email needs a check by our team; please contact us if it has not arrived.':'Your booking confirmation and paid invoice are sent by email separately. If they have not arrived, please check your spam folder or contact us.';
          return page("Payment received","Thank you! Your booth booking is confirmed.</p><p>"+invoiceMessage+"</p><p>Our team will contact you via WhatsApp with load-in instructions and event arrangements closer to the event date.</p><p>If any booking details look incorrect, please reply to your WhatsApp conversation with our team.");
        }
        if (result.review) return page("Payment received — review needed","Your payment was received. Please contact us to check availability; your booth is not yet confirmed.");
      } catch {
        try { await logNotice(db,{kind:"return",result:"Payment check needs attention.",body:"Booking "+b.id}); } catch { /* do not reveal private details */ }
      }
      return page("We're checking your payment","We could not confirm your booking yet. Please contact us if your bank shows a completed payment.");
    }

    // Verify a signed event and reconcile its stored request, reference, amount and currency.
    if (a === "hitpay" && m === "POST") {
      const raw=new TextDecoder().decode(await readBytes(r));
      const sig=(r.headers.get("hitpay-signature") || "").toLowerCase();
      let payload, ref, rid;
      if (sig) {
        const salt=env.HITPAY_WEBHOOK_SALT || env.HITPAY_SALT;
        if (!salt || !(await signedBy(raw,sig,salt))) return J({error:"Invalid signature."},401);
        if (r.headers.get("hitpay-event-object")!=="payment_request" || r.headers.get("hitpay-event-type")!=="completed")
          return J({ok:true,ignored:true});
        try { payload=JSON.parse(raw); } catch { return J({error:"Invalid JSON."},400); }
        if (!payload || typeof payload!=="object" || Array.isArray(payload)) return J({error:"Invalid payment event."},400);
        ref=payload.reference_number; rid=payload.id;
      } else {
        const f=new URLSearchParams(raw);
        if (new Set(f.keys()).size!==[...f.keys()].length) return J({error:"Repeated fields are not allowed."},400);
        const hm=(f.get("hmac") || "").toLowerCase();
        const body=[...f.keys()].filter(k=>k!=="hmac").sort().map(k=>k+f.get(k)).join("");
        if (!env.HITPAY_SALT || !hm || !(await signedBy(body,hm,env.HITPAY_SALT))) return J({error:"Invalid signature."},401);
        if (f.get("status")!=="completed") return J({ok:true,ignored:true});
        ref=f.get("reference_number"); rid=f.get("payment_request_id");
      }
      const bid=typeof ref==="string" && /^(?:BOOK|BYE)-([1-9]\d*)$/.exec(ref)?.[1];
      if (!bid || typeof rid!=="string" || !rid) return J({error:"Missing payment identity."},400);
      const b=await db.prepare("SELECT * FROM bookings WHERE id=?").bind(bid).first();
      if (!b || b.pay_id!==rid) return J({error:"Payment request does not match the booking."},409);
      if (payload && !paymentMatches(b,payload)) return J({error:"Payment details do not match the booking."},409);
      if (!env.HITPAY_API_KEY) return J({error:"Payment verification is unavailable."},503);
      const response=await hpGet(env,"/payment-requests/"+encodeURIComponent(rid));
      if (!response.ok) return J({error:"Payment provider unavailable. Please retry."},502);
      const result=await applyPayment(env,db,b,response.j);
      if (!result.paid) return J({error:"Payment is not complete. Please retry."},409);
      await logNotice(db,{kind:"payment",ref,result:result.confirmed?"Payment confirmed.":"Payment received; manual review needed.",body:"Booking "+bid});
      return J({ok:true,confirmed:result.confirmed,review:!!result.review});
    }

    return J({ error: "Not found." }, 404);
  } catch (err) {
    if (err && err.inputStatus) return J({ error: err.message }, err.inputStatus);
    return J({ error: "Something went wrong on our side." }, 500);
  }
}
