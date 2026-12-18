import {problem, paymentMatches} from './booking-policy.js';
export function validateAddons(value = []) {
  if (!Array.isArray(value) || value.length > 20) throw problem('Use up to 20 add-ons per booth option.');
  const names = new Set();
  return value.map(a => {
    if (!a || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 80 || names.has(a.name.trim().toLowerCase())) throw problem('Each add-on needs a unique name (up to 80 characters).');
    names.add(a.name.trim().toLowerCase());
    if (!['number','string'].includes(typeof a.price) || !/^\d+(\.\d{1,2})?$/.test(String(a.price)) || Number(a.price) > 1000000) throw problem('Enter a valid add-on price with up to two decimal places.');
    if (!Number.isSafeInteger(a.max) || a.max < 1 || a.max > 100) throw problem('Add-on maximum must be a whole number from 1 to 100 per booth.');
    return {name:a.name.trim(),price:Number(a.price),max:a.max};
  });
}
export function quoteAddons(catalog, selections, booths=1) {
  catalog=validateAddons(catalog);
  if (!Array.isArray(selections) || selections.length > 20 || !Number.isSafeInteger(booths) || booths < 1 || booths > 20) throw problem('Please check your add-on quantities.');
  const seen=new Set();let cents=0;
  const items=selections.map(s=>{
    const a=catalog.find(a=>a.name===s?.name);
    if (!a || seen.has(s.name) || !Number.isSafeInteger(s.quantity) || s.quantity<1 || s.quantity>a.max*booths) throw problem('An add-on is unavailable or exceeds the maximum quantity.');
    seen.add(s.name);const line=Math.round(a.price*100)*s.quantity;cents+=line;
    return {name:a.name,quantity:s.quantity,price:a.price,total:line/100};
  });
  return {items,total:cents/100};
}
export function addonItems(b) {try {const v=JSON.parse(b.addons||'[]');return Array.isArray(v)?v:[];} catch{return [];}}
export function addonText(b) {return addonItems(b).map(a=>`${a.quantity} x ${a.name} - S$${Number(a.total).toFixed(2)}`).join('; ');}
// One final selection per provider request. A persistent claim blocks ambiguous retries.
// The booking total is saved before the provider update, so a stale lower payment cannot confirm it.
export async function finalizeAddons(env,b,catalog,selections,catalogJson) {
  const db=env.DB,key='checkout_addons:'+b.id+':'+b.pay_id;
  const existing=await db.prepare('SELECT value FROM settings WHERE key=?').bind(key).first();
  if(existing){if(JSON.parse(existing.value).status==='ready')return;throw problem('Your payment update needs checking. Please contact the organiser before paying.',409);}
  const quote=quoteAddons(catalog,selections,Number(b.qty));
  const base=Math.round(Number(b.total)*100),total=(base+Math.round(quote.total*100))/100;
  if(!Number.isFinite(total)||total<=0||total>=999999999.99)throw problem('This total exceeds the payment limit. Please contact the organiser.');
  const call=async(method,body)=>{
    const root=(env.HITPAY_BASE||'https://api.sandbox.hit-pay.com/v1').replace(/\/$/,'');
    const response=await fetch(root+'/payment-requests/'+encodeURIComponent(b.pay_id),{method,headers:{'X-BUSINESS-API-KEY':env.HITPAY_API_KEY,'X-Requested-With':'XMLHttpRequest','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
    if(!response.ok)throw problem('Payment update could not be confirmed. Please contact the organiser.',409);
    return method==='GET'?response.json():null;
  };
  const payment=await call('GET');
  if(payment.status!=='pending'||!paymentMatches(b,payment))throw problem('This payment is no longer available for add-ons. Please contact the organiser.',409);
  const claim=JSON.stringify({status:'processing',at:new Date().toISOString(),base:b.total,total,items:quote.items});
  const locked=await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING').bind(key,claim).run();
  if(!locked.meta.changes)throw problem('Another checkout is already processing. Reopen your payment link.',409);
  const saved=await db.prepare("UPDATE bookings SET total=?,addons=? WHERE id=? AND pay_id=? AND total=? AND status IN ('New','Approved','Contacted') AND EXISTS (SELECT 1 FROM events WHERE id=bookings.event_id AND booths=?)")
    .bind(total,JSON.stringify(quote.items),b.id,b.pay_id,b.total,catalogJson).run();
  if(!saved.meta.changes)throw problem('The booking changed. Please contact the organiser before paying.',409);
  if(quote.total>0)await call('PUT',{amount:total,currency:'SGD'});
  const checked=await call('GET');
  if(checked.status!=='pending'||!paymentMatches({...b,total},checked))throw problem('Payment update needs review. Please contact the organiser before paying.',409);
  await db.prepare('UPDATE settings SET value=? WHERE key=? AND value=?').bind(JSON.stringify({...JSON.parse(claim),status:'ready'}),key,claim).run();
}

