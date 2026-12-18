import {expect,it} from 'vitest';
import {bookingEmail} from '../../supabase/functions/gmail-agency/email';

it('includes the private link, itinerary and Manila expiry in both email formats',()=>{
 const link='https://example.org/external/booking#'+'a'.repeat(64);
 const mail=bookingEmail('agency@example.org',link,'2026-12-20T19:27:10Z',{
   ref:'TR-123',count:4,cabin:'Economy <test>',legs:[{origin:'MNL',destination:'CEB',date:'2026-12-26'}]
 });
 expect(mail).toContain('Subject: [Unilever Travel] Booking Confirmation Request - TR-123');
 const parts=mail.split('Content-Transfer-Encoding: base64\r\n\r\n').slice(1).map(s=>atob(s.split('\r\n--')[0]));
 expect(parts).toHaveLength(2);
 for(const body of parts){
   expect(body).toContain('MNL to CEB | 26 Dec 2026');
   expect(body).toContain('December 21, 2026 at 3:27 AM PHT');
   expect(body).toContain(link);
 }
 expect(parts[1]).toContain('href="'+link+'"');
 expect(parts[1]).toContain('Economy &lt;test&gt;');
});
