import {fitsSql, futureSql} from "./daily-booking.js";
import {readBytes, RELEASED_SQL} from './booking-policy.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://checkout.hit-pay.com https://securecheckout.hit-pay.com https://checkout.sandbox.hit-pay.com https://securecheckout.sandbox.hit-pay.com"};
export function checkoutTerms(text){
 if(typeof text!=='string'||text.length>1000||!text.includes('https://linkjar.cc/6691e306/')||!/CLICK ON THE LINK/i.test(text))return text;
 return `KEY BOOKING TERMS
These key points summarise the Backyard Events vendor terms. Read the full document linked below before agreeing. The full terms contain additional requirements and apply to your participation.

1. APPLICATION & CONFIRMATION
- Submitting an application does not guarantee a booth. Applications are subject to suitability, availability and the organiser's approval.
- Your booking is confirmed only after full payment and confirmation from Backyard Events.
- Booth allocation is decided by the organiser. Do not transfer, sublet or share a booth without prior written approval.

2. PAYMENT DEADLINE
- Complete payment within 24 hours of receiving the invoice or payment instructions, unless the organiser specifies otherwise.
- Unpaid reservations may lapse and the space may be released to another applicant without further notice.

3. CANCELLATIONS & REFUNDS
- Confirmed booth payments are non-refundable and non-transferable, subject to applicable laws.
- Vendor cancellations, no-shows, late arrivals and early departures do not qualify for refunds or credits under the stated policy. Notify the organiser as soon as possible if you cannot attend.
- Where the organiser offers event credits, they are generally valid for 12 months unless otherwise stated in writing. Future bookings remain subject to approval and availability.
- Organiser cancellations or significant event changes are reviewed case by case under the full terms and applicable laws.

4. OPERATING HOURS & SETUP
- Operate throughout your confirmed dates and the official event hours. Obtain approval before closing or packing up early.
- Bring your own products, display materials and supplies unless they are included in your booth package.
- Keep displays within your allocated space and keep walkways, exits and neighbouring booths clear.
- Leave your space clean and follow the organiser's and venue's instructions. Additional cleaning or reinstatement costs may be charged where applicable.

5. WEATHER & EVENT CHANGES
- Outdoor events may be affected by rain and other weather conditions. Protect your products and equipment.
- Weather disruption or reduced visitor traffic does not automatically qualify for a refund or compensation, subject to applicable laws.
- Activities may be delayed, modified or suspended for safety. Review the full weather and event-change policies below.

6. CONDUCT & EVENT GUIDELINES
- Treat staff, fellow vendors and visitors respectfully. Abusive, disruptive or unsafe behaviour may result in removal under the full terms.
- Review the event-specific booth inclusions, operating hours, setup times and loading instructions supplied by the organiser.
- The full document also covers product restrictions, brand representation, photography and other participation requirements.

7. READ THE FULL TERMS
https://linkjar.cc/6691e306/

By ticking the agreement box, you confirm that you have read, understood and agree to the full Backyard Events vendor terms and conditions, including the key points above.`;
}
function formatTerms(text){
 const lines=String(text).replace(/\r/g,'').split('\n'),out=[];let list=false;
 const close=()=>{if(list){out.push('</ul>');list=false;}};
 for(const raw of lines){const line=raw.trim();if(!line){close();continue;}
  if(/^https:\/\/[^\s<>"']+$/.test(line)){close();out.push('<p><a href="'+esc(line)+'" target="_blank" rel="noopener noreferrer">'+(line==='https://linkjar.cc/6691e306/'?'Read the full vendor terms &amp; conditions':esc(line))+'</a></p>');}
  else if(/^(?:[A-Z]|\d+)[.)]\s+[A-Z][A-Z &,/’'()–-]+$/.test(line)){close();out.push('<h3>'+esc(line)+'</h3>');}
  else if(/^[•*-]\s+/.test(line)){if(!list){out.push('<ul>');list=true;}out.push('<li>'+esc(line.replace(/^[•*-]\s+/,''))+'</li>');}
  else{close();out.push('<p>'+esc(line)+'</p>');}
 }close();return out.join('');
}
function page(title,body,status=200,nonce=null,step='terms'){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Backyard Events SG</title><style>
*{box-sizing:border-box}body{font:17px/1.75 system-ui,sans-serif;color:#29272e;background:#fff;margin:0}a{color:#7040bd}header{border-bottom:1px solid #e9e5ef}.top{max-width:1240px;margin:auto;padding:26px 28px;display:flex;align-items:center;gap:50px}.brand{font-size:18px;font-weight:850;line-height:1.2;letter-spacing:.05em;text-decoration:none;color:#25212c}.steps{display:flex;gap:30px;list-style:none;padding:0;margin:0;font-size:16px;color:#737078}.steps a{color:inherit;text-decoration:none}.steps a:hover{text-decoration:underline}.next-link{display:inline-block;background:#7040bd;color:#fff;text-decoration:none;padding:14px 24px;border-radius:7px;font-weight:750;margin-top:20px}.booking-review{max-width:700px}.booking-review .summary{position:static}.steps li{padding:9px 0;border-bottom:3px solid transparent}.steps [aria-current]{color:#7040bd;border-color:#7040bd;font-weight:750}.back{margin-left:auto;font-size:14px;text-decoration:none;white-space:nowrap}main{max-width:1240px;margin:58px auto;padding:0 28px 70px}h1{font-size:clamp(32px,4vw,46px);line-height:1.15;letter-spacing:-.035em;margin:0 0 30px;color:#7040bd}h2{font-size:29px;line-height:1.3;letter-spacing:-.02em}h3{font-size:25px;line-height:1.35;margin:36px 0 16px}.layout{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(300px,1fr);gap:54px;align-items:start}.summary{grid-column:2;grid-row:1;position:sticky;top:24px;border:1px solid #ded9e5;border-radius:12px;padding:30px}.summary h2{font-size:25px;color:#7040bd;margin:8px 0 18px}.eyebrow{font-size:12px;text-transform:uppercase;letter-spacing:.12em;font-weight:750;color:#716a7b}.summary dl{margin:26px 0}.summary dl div{display:flex;justify-content:space-between;gap:20px;margin:14px 0}.summary dt{color:#706a75}.summary dd{margin:0;text-align:right}.total{border-top:1px solid #ded9e5;padding-top:24px;display:flex;justify-content:space-between;gap:20px;font-weight:800;font-size:23px}.reading{grid-column:1;grid-row:1;min-width:0}.intro{padding:20px 24px;background:#f7f3fc;border-left:4px solid #7040bd;border-radius:0 8px 8px 0;margin-bottom:32px}.intro p{margin:0}.terms{overflow-wrap:anywhere}.terms p{margin:0 0 18px;white-space:pre-line}.terms ul{padding-left:24px;margin:0 0 24px}.terms li{padding-left:5px;margin:10px 0}.terms:focus{outline:2px solid #7040bd;outline-offset:8px}.agreement{border-top:1px solid #ded9e5;margin-top:36px;padding-top:26px}button{font:inherit;font-weight:750;background:#7040bd;color:white;border:0;border-radius:7px;padding:16px 24px;margin-top:24px;cursor:pointer;width:100%}button:hover{background:#5b2d9f}button:disabled{background:#e2dce9;color:#706778;cursor:not-allowed}label{display:flex;gap:14px;align-items:start}input[type=checkbox]{accent-color:#7040bd;margin-top:7px;width:21px;height:21px;flex-shrink:0}.hint{font-size:14px;color:#706a75}.foot{margin-top:40px;font-size:14px}a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #ffbc5b;outline-offset:4px}@media(max-width:800px){.top{flex-wrap:wrap;gap:16px;padding:20px}.steps{order:3;width:100%;gap:20px;font-size:13px}.back{font-size:12px}.layout{display:flex;flex-direction:column;gap:28px}.summary{position:static;width:100%;padding:22px}.reading{width:100%}main{margin:30px auto;padding:0 20px 50px}h3{font-size:23px}.summary h2{font-size:22px}}@media(prefers-reduced-motion:no-preference){button{transition:background .15s}}
</style><header><div class="top"><a class="brand" href="/">BACKYARD<br>EVENTS SG</a>${nonce?'<ol class="steps" aria-label="Booking progress"><li'+(step==='booking'?' aria-current="step"':'')+'><a href="?step=booking">1. Booking</a></li><li'+(step==='terms'?' aria-current="step"':'')+'><a href="?step=terms">2. Things to Note</a></li><li>3. Payment</li></ol>':''}<a class="back" href="/#/events">Back to events &larr;</a></div></header><main>${nonce?'':'<h1>'+esc(title)+'</h1>'}${body}<p class="foot"><a href="/">Back to website</a></p></main></html>`,{status,headers:nonce?{...headers,'content-security-policy':headers['content-security-policy']+"; script-src 'nonce-"+nonce+"'"}:headers});}

const unavailable=()=>page('Payment link unavailable','<p>Please contact the organiser to check this booking.</p>',409);
function destination(env,value){try{const u=new URL(value);if(u.protocol==='https:'&&['checkout.hit-pay.com','securecheckout.hit-pay.com','checkout.sandbox.hit-pay.com','securecheckout.sandbox.hit-pay.com'].includes(u.hostname))return u.href;if(env.previewConfirmed&&u.origin===env.PUBLIC_URL&&u.pathname.startsWith('/_test/checkout/'))return u.href;}catch{}return null;}
async function digest(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');}

export async function paymentReview(request,env,id){
 if(!['GET','POST'].includes(request.method))return new Response('Method not allowed',{status:405,headers:{allow:'GET, POST'}});
 if(!id||id.length>200||!/^[a-zA-Z0-9-]+$/.test(id))return unavailable();
 const db=env.DB,b=await db.prepare('SELECT b.*,e.title,e.start_date,e.end_date FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.pay_id=?').bind(id).first();
 if(!b)return unavailable();
 if(b.status==='Paid')return page('Payment already received','<p>Your booth is confirmed. No further payment is needed.</p>');
 const today=new Date(Date.now()+8*3600e3).toISOString().slice(0,10);
 const eligibleSql="SELECT 1 FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.id=? AND b.pay_id=? AND b.total=? AND b.status IN ('New','Approved','Contacted') AND e.end_date>=? AND "+fitsSql("e","b")+" AND "+futureSql("b","date('now','+8 hours')");
 if(!(b.total>0)||!await db.prepare(eligibleSql).bind(b.id,id,b.total,today).first())return unavailable();
 const target=destination(env,b.pay_url);if(!target)return unavailable();
 const siteRow=await db.prepare("SELECT value FROM settings WHERE key='site'").first();
 let site;try{site=JSON.parse(siteRow?.value||'{}')}catch{return unavailable()}
 const terms=checkoutTerms(site.terms?.text),version=site.terms?.ver||'';
 if(typeof terms!=='string'||!terms.trim())return page('Booking terms are being updated','<p>Please contact the organiser before making payment.</p>',503);
 const hash=await digest(version+'\n'+terms);
 if(request.method==='POST'){
  const origin=request.headers.get('origin'),sameSite=request.headers.get('sec-fetch-site');
  if(origin!==new URL(request.url).origin&&!((origin===null||origin==='null')&&sameSite==='same-origin'))return page('Please reopen your payment link','<p>Open the link supplied by the organiser and try again.</p>',403);
  const form=new URLSearchParams(new TextDecoder().decode(await readBytes(request,4096)));
  if(form.getAll('agree').length!==1||form.get('agree')!=='yes')return page('Please agree before payment','<p>Return to your payment link, read the terms and tick the agreement box.</p>',400);
  if(form.get('terms_hash')!==hash)return page('The booking terms have changed','<p>Please reopen your payment link and review the updated terms.</p>',409);
  const record={booking_id:b.id,payment_request_id:id,amount:b.total,terms_version:version,terms_hash:hash,terms_text:terms,accepted_at:new Date().toISOString()};
  const key='payment_terms:'+b.id+':'+id+':'+hash;
  const saved=await db.prepare("INSERT INTO settings(key,value) SELECT ?,? WHERE EXISTS ("+eligibleSql+") AND EXISTS (SELECT 1 FROM settings WHERE key='site' AND value=?) ON CONFLICT(key) DO UPDATE SET value=settings.value")
   .bind(key,JSON.stringify(record),b.id,id,b.total,today,siteRow.value).run();
  if(!saved.meta?.changes)return unavailable();
  return new Response(null,{status:303,headers:{location:target,'cache-control':'no-store','referrer-policy':'no-referrer'}});
 }
 const nonce=crypto.randomUUID().replaceAll('-','');
 const bookingSummary=`<aside class="summary" aria-label="Booking summary"><span class="eyebrow">Your booking</span><h2>${esc(b.title)}</h2><p>${esc(b.start_date)} to ${esc(b.end_date)}</p><dl><div><dt>Booth option</dt><dd>${esc(b.booth_type)}</dd></div><div><dt>Duration</dt><dd>${esc(b.duration)}</dd></div><div><dt>Quantity</dt><dd>${esc(b.qty)}</dd></div></dl><div class="total"><span>Total payable</span><span>S$${Number(b.total).toFixed(2)}</span></div><p class="hint">${env.previewConfirmed?'Sandbox test only. No money is collected.':'Payment is handled securely by HitPay.'}</p></aside>`;
 if(new URL(request.url).searchParams.get('step')==='booking')return page('Your booking',`<section class="booking-review"><h1>Your booking</h1><p>Review your selected booth and dates, then continue to Things to Note.</p>${bookingSummary}<p class="hint">To change this saved booking, please contact the organiser before paying.</p><a class="next-link" href="?step=terms">Continue to Things to Note &rarr;</a></section>`,200,nonce,'booking');
 return page('Things to Note',`<div class="layout">${bookingSummary}<div class="reading"><h1>Things to Note</h1><div class="intro"><p>Please review your booking and read the vendor terms below before continuing to payment.</p></div><h2>Vendor terms &amp; conditions</h2><div class="terms" id="terms" tabindex="0" role="region" aria-label="Booking agreement">${formatTerms(terms)}</div><form method="post" class="agreement"><p class="hint" id="read-status" role="status">Scroll through the terms to enable the agreement below.</p><input type="hidden" name="terms_hash" value="${hash}"><label><input type="checkbox" name="agree" id="agree" value="yes" required disabled><span>I have read and agree to these booking terms.</span></label><button id="continue" type="submit" disabled>Continue to payment &rarr;</button></form><noscript><p>Please enable JavaScript to review and accept the agreement, or contact the organiser.</p></noscript></div></div><script nonce="${nonce}">
const terms=document.getElementById('terms'),agree=document.getElementById('agree'),next=document.getElementById('continue'),status=document.getElementById('read-status');
function checkEnd(){if(terms.getBoundingClientRect().bottom<=window.innerHeight+4){agree.disabled=false;status.textContent='Please tick the agreement box to continue.';}}
window.addEventListener('scroll',checkEnd);window.addEventListener('resize',checkEnd);checkEnd();
agree.addEventListener('change',()=>{next.disabled=agree.disabled||!agree.checked;});
</script>`,200,nonce);
}
