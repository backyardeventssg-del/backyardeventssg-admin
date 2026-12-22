import {addonText} from './booking-addons.js';
// Shared by webhook and admin reconciliation. No external requests or customer data in URLs.
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? new Intl.DateTimeFormat('en-SG', {day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(value+'T00:00:00Z')) : String(value || 'To be confirmed');
export function bookingDates(b) {
  if (String(b.duration).startsWith('Dates: ')) return b.duration.slice(7).split(', Package: ')[0].split(', ').map(date).join(', ');
  return b.sd === b.ed ? date(b.sd) : `${date(b.sd)} - ${date(b.ed)}`;
}
// A compact payment acknowledgement, not a tax invoice or a second payment request.
// Only generated numeric/reference fields enter this PDF; international booking details remain in the email.
export function receiptPdf(b) {
  if (!Number.isSafeInteger(Number(b.id)) || Number(b.id)<1 || !Number.isFinite(Number(b.total)) || Number(b.total)<0) throw new Error('Invalid receipt details');
  const lines = ['Backyard Events SG','PAYMENT RECEIPT',`Receipt / booking reference: BOOK-${b.id}`,`Amount paid: SGD ${Number(b.total).toFixed(2)}`,'Status: Paid','Balance due: SGD 0.00','Please retain this receipt with your booking confirmation email.','The accompanying email contains your event and booth details.','Thank you for booking with Backyard Events SG.'];
  const stream = 'BT /F1 12 Tf 50 780 Td 24 TL\n' + lines.map((line,i)=>(i?'T* ':'')+'('+line.replace(/[\\()]/g,'\\$&')+') Tj').join('\n')+'\nET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let pdf='%PDF-1.4\n', offsets=[0];
  objects.forEach((o,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const start=pdf.length;
  pdf+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n`+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return {filename:`Backyard-Events-Receipt-BOOK-${b.id}.pdf`,content:btoa(pdf),content_type:'application/pdf'};
}
export function paymentEmail(b) {
  const amount=Number(b.total).toFixed(2);
  const duration=(String(b.duration||'').split(', Package: ')[1]||String(b.duration||'')).replace(/^Full week$/i,'Full Week');
  const details=`Market: ${b.t}\nDate: ${bookingDates(b)}\nVenue: ${b.v || 'To be confirmed'}\nBooth: ${b.qty || 1} x ${b.booth_type} (${duration})`+(addonText(b)?`\nAdd-ons: ${addonText(b)}`:'');
  const paragraphs=[`Hi ${b.name},`,`Thank you! We've successfully received your payment of $${amount}. Your booth booking is now confirmed.`,'Booking Details',details,"What's Next?",'Our team will contact you via WhatsApp with the load-in instructions and event arrangements closer to the event date.','If you notice any discrepancies in your booking details, please let us know by replying to our WhatsApp conversation.','We look forward to having you with us!','Best regards,\nBackyard Events SG'];
  const html='<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.6;color:#242424;max-width:640px">'+paragraphs.map((p,i)=>[2,4].includes(i)?`<h2 style="font-size:18px;margin:24px 0 8px">${escapeHtml(p)}</h2>`:`<p>${escapeHtml(p).replace(/\n/g,'<br>')}</p>`).join('')+'</div>';
  return {text:paragraphs.join('\n\n'),html,attachments:[]};
}



