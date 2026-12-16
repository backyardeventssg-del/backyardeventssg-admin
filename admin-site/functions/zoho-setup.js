// Admin-only one-time Self Client exchange. Tokens are never stored or logged here.
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function page(body,status=200){return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Zoho Invoice</title><style>body{font:17px/1.6 system-ui;max-width:680px;margin:48px auto;padding:20px;color:#222}label{display:block;margin:20px 0}input,textarea,button{font:inherit;box-sizing:border-box;width:100%;padding:12px}button{background:#6633a5;color:white;border:0;border-radius:8px}textarea{height:140px}small{display:block}</style><h1>Connect Zoho Invoice</h1>${body}</html>`,{status,headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'same-origin','x-content-type-options':'nosniff','x-frame-options':'DENY','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});}
export async function onRequest({request,env}){
 if(!env.ZOHO_CLIENT_ID||!env.ZOHO_CLIENT_SECRET||!env.ZOHO_ORGANIZATION_ID||!env.ADMIN_PASSWORD)return page('<p>Save the Zoho Client ID, Client Secret and Organization ID in this admin project, then redeploy it.</p>',503);
 if(request.method==='GET' && env.ZOHO_REFRESH_TOKEN)return page(`<p>Your refresh token is saved. Check that it can access the correct Zoho organisation. This check does not create invoices, send emails or collect payment.</p><form method="post" autocomplete="off"><label>Admin password<input name="password" type="password" required autocomplete="off"></label><button name="action" value="verify">Check Zoho connection</button><p><button name="action" value="invoices">View invoice results</button></p></form>`);
 if(request.method==='GET')return page(`<p>Use your Zoho Self Client to generate a temporary code. Paste it here privately. This exchanges the code for a refresh token; it does not create or email any invoices.</p><form method="post" autocomplete="off"><label>Admin password<input name="password" type="password" required autocomplete="off"></label><label>Zoho temporary code<input name="code" type="password" required maxlength="1024" autocomplete="off"></label><button>Connect securely</button></form><p>Organization: ${esc(env.ZOHO_ORGANIZATION_ID)}. Keep this page and all tokens private.</p>`);
 if(request.method!=='POST')return page('<p>Method not allowed.</p>',405);
 if(request.headers.get('origin')!==new URL(request.url).origin)return page('<p>This form has expired. Open a fresh connection page and try again.</p><p><a href=/zoho-setup>Open connection page</a></p>',403);
 const raw=await request.text();if(raw.length>8192)return page('<p>Request too large.</p>',413);
 const data=new URLSearchParams(raw);
 if(data.get('password')!==env.ADMIN_PASSWORD)return page('<p>Incorrect admin password. Go back and try again.</p>',401);
 if(data.get('action')==='invoices'){
  try {
  const {results}=await env.DB.prepare("SELECT value FROM settings WHERE key GLOB 'zoho_invoice_BYE_*'").all();
  const rows=results.map(r=>{try{return JSON.parse(r.value)}catch{return null}}).filter(r=>r && typeof r==='object' && !Array.isArray(r) && r.booking_id).sort((a,b)=>String(b.at||'').localeCompare(String(a.at||''))).slice(0,100);
  return page('<h2>Invoice results</h2><p>Sent means Zoho accepted the invoice email. Review or processing entries may have an uncertain result: check Zoho before manually retrying. Existing paid bookings are not automatically backfilled.</p>'+ (rows.length?rows.map(r=>'<p><b>Booking '+esc(r.booking_id)+'</b>: '+esc(r.status)+'<br>Stage: '+esc(r.stage)+(r.invoice_number?'<br>Invoice number: '+esc(r.invoice_number):'')+(r.invoice_id?'<br>Zoho invoice ID: '+esc(r.invoice_id):'')+(r.error?'<br>Check: '+esc(r.error):'')+'</p>').join(''):'<p>No automatic invoice attempts yet. The next newly confirmed live payment will appear here.</p>'));
  }catch{return page('<h2>Invoice results unavailable</h2><p>We could not load the invoice history. Please check invoices in Zoho before retrying any invoice or email.</p><p><a href="/zoho-setup">Back to connection page</a></p>',503);}
 }
 if(data.get('action')==='verify'){
  if(!env.ZOHO_REFRESH_TOKEN)return page('<p>Save ZOHO_REFRESH_TOKEN and redeploy before checking.</p>',503);
  try{
   const r=await fetch('https://accounts.zoho.com/oauth/v2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:env.ZOHO_CLIENT_ID,client_secret:env.ZOHO_CLIENT_SECRET,refresh_token:env.ZOHO_REFRESH_TOKEN}),signal:AbortSignal.timeout(15000)});
   const token=await r.json();
   if(!r.ok||!token.access_token)return page('<p>Zoho could not refresh access. Check that the refresh token belongs to the saved Client ID and Client Secret.</p>',400);
   const response=await fetch('https://www.zohoapis.com/invoice/v3/organizations',{headers:{Authorization:'Zoho-oauthtoken '+token.access_token},signal:AbortSignal.timeout(15000)});
   const result=await response.json();
   if(!response.ok||result.code!==0)return page('<p>Zoho access was refreshed, but organisation access failed. Check the settings.READ permission and organisation access.</p>',400);
   const org=(result.organizations||[]).find(o=>String(o.organization_id)===String(env.ZOHO_ORGANIZATION_ID));
   if(!org)return page('<p>The saved organisation ID is not accessible with this token. Check ZOHO_ORGANIZATION_ID and the organisation selected when generating the code.</p>',409);
   if(org.currency_code!=='SGD'||org.is_org_active===false)return page(`<p>Organisation found, but please check its currency and active status before enabling invoices.</p><p>Currency: ${esc(org.currency_code)}</p>`,409);
   return page(`<h2>Zoho connection verified</h2><p>Organisation: ${esc(org.name)}</p><p>Organisation ID: ${esc(org.organization_id)}<br>Currency: SGD</p><p>This connection check did not create or send invoices. Use View invoice results to check automatic invoice attempts.</p>`);
  }catch{return page('<p>The connection check could not finish. Please try again.</p>',502);}
 }
 const code=(data.get('code')||'').trim();
 if(!code||code.length>1024)return page('<p>Enter the temporary code.</p>',400);
 try{
  const response=await fetch('https://accounts.zoho.com/oauth/v2/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',client_id:env.ZOHO_CLIENT_ID,client_secret:env.ZOHO_CLIENT_SECRET,code})});
  const token=await response.json();
  if(!response.ok||!token.refresh_token||!token.access_token)return page('<p>Zoho could not exchange this code. Check that the Self Client matches your saved credentials and generate a fresh code.</p><a href="/zoho-setup">Try again</a>',400);
  return page(`<h2>Refresh token generated</h2><p>Copy the entire value below into a new Cloudflare secret named <b>ZOHO_REFRESH_TOKEN</b> in project <b>1128 → Production</b>. Do not send it in chat or screenshots.</p><textarea readonly aria-label="Zoho refresh token" spellcheck="false">${esc(token.refresh_token)}</textarea><p>After saving it, close this page. Do not refresh or resubmit this form. Automatic invoices are not enabled yet.</p>`);
 }catch{return page('<p>Zoho is unavailable or the request could not finish. Generate a fresh code and try again.</p>',502);}
}
