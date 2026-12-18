type Trip = {ref:string;count:string|number;cabin:string;legs:{origin:string;destination:string;date:string}[]};

const escapeHtml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const encode=(s:string)=>btoa(String.fromCharCode(...new TextEncoder().encode(s))).match(/.{1,76}/g)!.join('\r\n');

export function bookingEmail(to:string,url:string,expires:string,trip:Trip){
 const ref=trip.ref.replace(/[^a-z0-9-]/gi,'');
 const expiry=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Manila',dateStyle:'long',timeStyle:'short'}).format(new Date(expires))+' PHT';
 const rows=[
   ['Request ID',ref],
   ...trip.legs.map(({origin,destination,date},i)=>[trip.legs.length===1?'Itinerary':'Flight '+(i+1),
     origin+' to '+destination+' | '+new Date(date+'T00:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'short',year:'numeric'})]),
   ['Travelers',String(trip.count)],['Cabin class',trip.cabin]
 ];
 const intro='Please submit the confirmed flight details for the approved travel request below. Include the e-ticket and invoice as separate PDF files.';
 const notice='This private link permits one submission and expires on '+expiry+'. Please do not forward this email.';
 const footer='Unilever Philippines | Corporate Travel';
 const plain=[footer,'Booking confirmation request','Dear Travel Partner,',intro,rows.map(row=>row.join(': ')).join('\n'),'Submit booking details: '+url,notice,'Kind regards,\nCorporate Travel Team\nUnilever Philippines'].join('\n\n');
 const html=`<!doctype html><html lang="en"><body style="margin:0;background:#f0f4fa;color:#14213d;font:15px/1.6 Arial,sans-serif">
 <div style="max-width:580px;margin:24px auto;background:white;border:1px solid #dce4ef;border-radius:12px;overflow:hidden">
 <div style="background:#14213d;color:white;padding:20px 24px;font-weight:bold"><img src="https://unilever-travel-ph.vercel.app/apple-touch-icon.png" width="36" height="36" alt="" style="vertical-align:middle;margin-right:10px">${footer}</div>
 <div style="padding:24px"><h1 style="font-size:23px;line-height:1.3;margin:0 0 22px">Booking confirmation request</h1>
 <p>Dear Travel Partner,</p><p>${intro}</p>
 <table style="width:100%;background:#f3f7fc;border-collapse:collapse;font-size:14px">
 ${rows.map(([k,v])=>'<tr><th align="left" scope="row" style="padding:9px 12px;color:#425573">'+k+'</th><td style="padding:9px 12px">'+escapeHtml(v)+'</td></tr>').join('')}
 </table>
 <p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#1746cc;color:white;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:7px">Submit booking details</a></p>
 <p style="color:#425573;font-size:13px">${notice}</p>
 <p style="border-top:1px solid #dce4ef;padding-top:18px;margin-bottom:0">Kind regards,<br><strong>Corporate Travel Team</strong><br>Unilever Philippines</p>
 </div></div></body></html>`;
 const boundary='agency_'+crypto.randomUUID();
 const part=(type:string,body:string)=>['--'+boundary,'Content-Type: text/'+type+'; charset=UTF-8','Content-Transfer-Encoding: base64','',encode(body)];
 return ['To: '+to,'Subject: [Unilever Travel] Booking Confirmation Request - '+ref,'MIME-Version: 1.0',
   'Content-Type: multipart/alternative; boundary="'+boundary+'"','',...part('plain',plain),...part('html',html),'--'+boundary+'--',''].join('\r\n');
}
