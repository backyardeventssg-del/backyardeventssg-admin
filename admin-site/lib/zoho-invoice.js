import {addonItems,addonText} from './booking-addons.js';
import {bookingDates,paymentEmail} from './payment-email.js';
import {logNotice} from './booking-policy.js';
const config=['ZOHO_CLIENT_ID','ZOHO_CLIENT_SECRET','ZOHO_ORGANIZATION_ID','ZOHO_REFRESH_TOKEN'];
const cents=n=>Math.round(Number(n)*100);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeId=id=>{if(!/^\d+$/.test(String(id)))throw Error('invalid_provider_id');return String(id)};
// At-most-once job claim shared by the public webhook and admin reconciliation.
// Uncertain provider writes require manual review; never blindly retry an invoice or email.
export async function sendPaidInvoice(env,db,bid){
 if(env.previewConfirmed||env.TEST_DB||env.ZOHO_INVOICES_ENABLED==='false'||env.HITPAY_BASE!=='https://api.hit-pay.com/v1'||!config.every(k=>env[k]))return {status:'disabled'};
 const key='zoho_invoice_BYE_'+bid;
 const state={booking_id:bid,status:'processing',stage:'starting',at:new Date().toISOString()};
 let claimed=false;
 const save=async()=>{state.updated_at=new Date().toISOString();await db.prepare('UPDATE settings SET value=? WHERE key=?').bind(JSON.stringify(state),key).run();};
 try{
  const b=await db.prepare('SELECT b.*,e.title AS t,e.start_date AS sd,e.end_date AS ed,e.venue AS v FROM bookings b LEFT JOIN events e ON e.id=b.event_id WHERE b.id=?').bind(bid).first();
  if(!b||b.status!=='Paid'||!b.pay_id||!b.email||!Number.isFinite(Number(b.total))||Number(b.total)<=0)return {status:'ineligible'};
  const claim=await db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').bind(key,JSON.stringify(state)).run();
  if(!claim.meta?.changes)return {status:'already_processed_or_needs_review'};
  claimed=true;
  const stage=async(name)=>{state.stage=name;await save();};
  await stage('authentication');
  const auth=await fetch('https://accounts.zoho.com/oauth/v2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:env.ZOHO_CLIENT_ID,client_secret:env.ZOHO_CLIENT_SECRET,refresh_token:env.ZOHO_REFRESH_TOKEN}),signal:AbortSignal.timeout(12000)});
  const token=await auth.json();if(!auth.ok||!token.access_token)throw Error('authentication_failed');
  const api=async(path,method='GET',body)=>{
   const r=await fetch('https://www.zohoapis.com/invoice/v3'+path,{method,headers:{Authorization:'Zoho-oauthtoken '+token.access_token,'X-com-zoho-invoice-organizationid':env.ZOHO_ORGANIZATION_ID,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(12000)});
   const j=await r.json();if(!r.ok||j.code!==0)throw Error('provider_http_'+r.status+'_code_'+(Number.isFinite(j.code)?j.code:'unknown'));return j;
  };
  const orgs=await api('/organizations');
  const org=(orgs.organizations||[]).find(o=>String(o.organization_id)===String(env.ZOHO_ORGANIZATION_ID));
  if(!org||org.currency_code!=='SGD'||org.is_org_active===false)throw Error('organisation_or_currency_mismatch');
  const ref='INV-'+String(bid).padStart(5,'0'),amount=Number(Number(b.total).toFixed(2));
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  await stage('creating_contact');
  const customer=await api('/contacts','POST',{contact_name:`${String(b.business||b.name).slice(0,100)} (${ref})`,contact_type:'customer',contact_persons:[{first_name:String(b.name).slice(0,100),email:b.email,is_primary_contact:true}]});
  state.customer_id=safeId(customer.contact?.contact_id);await save();
  await stage('creating_invoice');
  const description=`Market: ${b.t}\nDate: ${bookingDates(b)}\nVenue: ${b.v||'To be confirmed'}\nBooth: ${b.qty||1} x ${b.booth_type} (${b.duration})`+(addonText(b)?`\nAdd-ons: ${addonText(b)}`:'');
  const created=await api('/invoices?send=false&ignore_auto_number_generation=true','POST',{customer_id:state.customer_id,invoice_number:ref,reference_number:ref,date,line_items:[{name:'Event booth booking',description,rate:(Math.round(amount*100)-addonItems(b).reduce((n,a)=>n+Math.round(a.total*100),0))/100,quantity:1},...addonItems(b).map(a=>({name:a.name,rate:a.price,quantity:a.quantity}))],notes:'Payment already received through HitPay. No further payment is required.'});
  const invoice=created.invoice;state.invoice_id=safeId(invoice?.invoice_id);state.invoice_number=ref;await save();
  if(invoice.currency_code!=='SGD'||cents(invoice.total)!==cents(amount)||invoice.invoice_number!==ref)throw Error('invoice_total_or_currency_mismatch');
  await stage('recording_payment');
  if(invoice.status==='draft')await api('/invoices/'+state.invoice_id+'/status/sent','POST');
  const paid=await api('/customerpayments','POST',{customer_id:state.customer_id,payment_mode:'banktransfer',amount,date,reference_number:String(b.pay_id).slice(0,100),description:'HitPay payment for '+ref,invoices:[{invoice_id:state.invoice_id,amount_applied:amount}]});
  state.payment_id=safeId(paid.payment?.payment_id);await save();
  const verified=(await api('/invoices/'+state.invoice_id)).invoice;
  if(verified?.status!=='paid'||verified.currency_code!=='SGD'||cents(verified.total)!==cents(amount)||Number(verified.balance)!==0)throw Error('invoice_payment_needs_review');
  await stage('sending_email');
  await api('/invoices/'+state.invoice_id+'/email','POST',{send_from_org_email_id:false,to_mail_ids:[b.email],subject:'Paid invoice - Backyard Events SG',body:paymentEmail(b).html+'<p>Your paid invoice is attached for your records. No further payment is required.</p>'});
  state.status='sent';state.stage='complete';await save();
  await logNotice(db,{kind:'invoice',ref,result:'Zoho paid invoice emailed.',body:'Booking '+bid});
  return {status:'sent',invoice_number:ref};
 }catch(e){
  if(claimed){state.status='review';state.error=/^(provider_http_|authentication_failed|organisation_or_currency_mismatch|invoice_total_or_currency_mismatch|invoice_payment_needs_review|invalid_provider_id)/.test(String(e.message))?e.message:'request_failed_or_result_unknown';try{await save();await logNotice(db,{kind:'invoice',ref:'INV-'+String(bid).padStart(5,'0'),result:'Zoho invoice needs review at '+state.stage+'. No automatic repeat.',body:'Check Zoho before retrying this booking.'});}catch{}}
  return {status:'review'};
 }
}


