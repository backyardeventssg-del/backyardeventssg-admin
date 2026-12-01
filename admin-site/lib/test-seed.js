export const marker = "backyard-shared-test-v1";
export const extraSchema = `
CREATE TABLE IF NOT EXISTS test_environment (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS test_mail (id TEXT PRIMARY KEY, notice_key TEXT UNIQUE, payload TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS test_payments (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS test_access_attempts (id TEXT PRIMARY KEY, started INTEGER NOT NULL, attempts INTEGER NOT NULL);
`;

export function sampleStatements(publicUrl, now = Date.now()) {
  const rows = [], add = (sql, ...params) => rows.push({sql, params});
  for (const table of ["bookings", "events", "contacts", "subscribers", "settings", "test_mail", "test_payments"])
    add("DELETE FROM " + table);
  add("DELETE FROM sqlite_sequence WHERE name IN ('bookings','events','contacts','subscribers')");
  const date = days => new Date(now + days * 86400000).toISOString().slice(0, 10);
  const standard = [{name:"Standard",size:"2 m x 2 m",weekend:100,week:250}];
  const options = [{name:"Half table",size:"0.9 m x 0.6 m",weekend:50,week:125},
    {name:"Full table",size:"1.8 m x 0.6 m",weekend:100,week:250},
    {name:"Empty space",size:"2 m x 2 m",weekend:70,week:175}];
  for (const [id,title,days,slots,apply,booths] of [
    [1,"Test Market - Last Booth",14,1,0,standard],
    [2,"Test Market - Open Bookings",21,10,0,standard],
    [3,"Test Market - Applications",28,5,1,standard],
    [4,"Test Market - Booth Options",35,6,0,options]])
    add("INSERT INTO events(id,title,kind,start_date,end_date,venue,slots,description,booths,apply) VALUES(?,?,'Craft fair',?,?,'Sample venue',?,'Sample data for testing only.',?,?)",
      id,title,date(days),date(days+2),slots,JSON.stringify(booths),apply);
  for (const [id,event,name,business,phone,status,payId] of [
    [1,1,"Reserved Vendor","Reserved Test Booth","91234567","New",""],
    [2,1,"Waitlisted Vendor","Waitlisted Test Booth","92345678","Waitlist",""],
    [3,2,"Payment Vendor","Payment Test Booth","93456789","New","sample-pending"],
    [4,2,"Paid Vendor","Paid Test Booth","94567890","Paid","sample-paid"]]) {
    const payUrl = payId ? publicUrl + "/_test/checkout/" + payId : "";
    add("INSERT INTO bookings(id,event_id,booth_type,duration,total,name,business,phone,email,qty,status,pay_id,pay_url,terms_at,terms_ver) VALUES(?,?,'Standard','Weekend',100,?,?,?,'vendor@example.invalid',1,?,?,?,?,'test-v1')",
      id,event,name,business,phone,status,payId,payUrl,new Date(now).toISOString());
    if (payId) add("INSERT INTO test_payments(id,payload) VALUES(?,?)",payId,JSON.stringify({
      id:payId,reference_number:"BYE-"+id,amount:"100.00",currency:"SGD",status:status==="Paid"?"completed":"pending",
      url:payUrl,payments:status==="Paid"?[{status:"succeeded"}]:[]}));
  }
  add("INSERT INTO settings(key,value) VALUES('site',?)",JSON.stringify({
    hero:{title:"Backyard Events",text:"Test website. Sample markets only."},
    contact:{email:"hello@example.invalid",wa:"6500000000",ig:"",fb:""},siteUrl:publicUrl,
    terms:{text:"These are test booking terms. No real reservation or payment is made.",ver:"test-v1"}
  }));
  add("INSERT INTO contacts(name,business,category,phone,email) VALUES('Original Vendor','Original Test Brand','Other','91234567','existing@example.invalid')");
  return rows;
}
