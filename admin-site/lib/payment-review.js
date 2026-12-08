import {readBytes, RELEASED_SQL} from './booking-policy.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const headers={'content-type':'text/html; charset=utf-8','cache-control':'private, no-store','referrer-policy':'no-referrer','x-robots-tag':'noindex, nofollow','x-content-type-options':'nosniff','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://checkout.hit-pay.com https://securecheckout.hit-pay.com https://checkout.sandbox.hit-pay.com https://securecheckout.sandbox.hit-pay.com"};
function page(title,body,status=200,nonce=null){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | Backyard Events SG</title><style>body{font:17px/1.6 system-ui,sans-serif;color:#202024;background:#faf9f6;margin:0}main{max-width:720px;margin:40px auto;padding:24px}h1{line-height:1.2}.card{padding:24px;background:white;border:1px solid #ddd;border-radius:12px;margin:20px 0}.terms{white-space:pre-wrap;overflow-wrap:anywhere;max-height:50vh;overflow-y:auto;padding:16px;border:1px solid #ddd}.terms:focus{outline:2px solid #663399}button:disabled{opacity:.45;cursor:not-allowed}button{font:inherit;font-weight:700;background:#202024;color:white;border:0;border-radius:6px;padding:14px 22px;margin-top:20px;cursor:pointer}label{display:flex;gap:12px;align-items:start}input[type=checkbox]{margin-top:8px;width:20px;height:20px;flex-shrink:0}a{color:#663399}.hint{color:#555}</style><main><p>BACKYARD EVENTS SG</p><h1>${esc(title)}</h1>${body}<p><a href="/">Back to website</a></p></main></html>`,{status,headers:nonce?{...headers,'content-security-policy':headers['content-security-policy']+"; script-src 'nonce-"+nonce+"'"}:headers});}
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
 const eligibleSql="SELECT 1 FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.id=? AND b.pay_id=? AND b.total=? AND b.status IN ('New','Approved','Contacted') AND e.end_date>=? AND (e.slots=0 OR (SELECT COALESCE(SUM(qty),0) FROM bookings WHERE event_id=e.id AND status NOT IN "+RELEASED_SQL+")<=e.slots)";
 if(!(b.total>0)||!await db.prepare(eligibleSql).bind(b.id,id,b.total,today).first())return unavailable();
 const target=destination(env,b.pay_url);if(!target)return unavailable();
 const siteRow=await db.prepare("SELECT value FROM settings WHERE key='site'").first();
 let site;try{site=JSON.parse(siteRow?.value||'{}')}catch{return unavailable()}
 const terms=site.terms?.text,version=site.terms?.ver||'';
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
 return page('Review your booking',`<section class="card"><h2>${esc(b.title)}</h2><p>${esc(b.start_date)} to ${esc(b.end_date)}</p><p>${esc(b.qty)} x ${esc(b.booth_type)} - ${esc(b.duration)}</p><h2>Total: S$${Number(b.total).toFixed(2)}</h2></section><section class="card"><h2>Booking terms</h2><p id="read-status" role="status">Read the agreement and scroll to the bottom to continue.</p><div class="terms" id="terms" tabindex="0" role="region" aria-label="Booking agreement">${esc(terms)}</div></section><form method="post"><input type="hidden" name="terms_hash" value="${hash}"><label><input type="checkbox" name="agree" id="agree" value="yes" required disabled><span>I have read and agree to these booking terms.</span></label><button id="continue" type="submit" disabled>Agree and continue to payment</button></form><noscript><p>Please enable JavaScript to review and accept the agreement, or contact the organiser.</p></noscript><script nonce="${nonce}">
const terms=document.getElementById('terms'),agree=document.getElementById('agree'),next=document.getElementById('continue'),status=document.getElementById('read-status');
function checkEnd(){if(terms.scrollHeight-terms.clientHeight-terms.scrollTop<=4){agree.disabled=false;status.textContent='You have reached the end. Tick the agreement box to continue.';}}
terms.addEventListener('scroll',checkEnd);window.addEventListener('resize',checkEnd);checkEnd();
agree.addEventListener('change',()=>{next.disabled=agree.disabled||!agree.checked;});
</script><p class="hint">${env.previewConfirmed?'Sandbox test only. No money is collected.':'Payment is handled securely by HitPay.'}</p>`,200,nonce);
}
