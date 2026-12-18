import {beforeEach,expect,it,vi} from 'vitest';
import {demoUsers} from '../db/seed';
const mocks=vi.hoisted(()=>({from:vi.fn(),rpc:vi.fn()}));
vi.mock('../lib/supabase',()=>({supabase:mocks}));
import {CloudRepository} from '../db/cloudRepository';
beforeEach(()=>{vi.clearAllMocks();mocks.rpc.mockResolvedValue({data:{},error:null});mocks.from.mockReturnValue({select:()=>({limit:async()=>({error:null}),order:async()=>({data:[{id:'request-1',bookings:[]}],error:null})})});});
it('sends external confirmation through the admin RPC without inventory IDs',async()=>{
 const d={bookingReferencePnr:'ABC123',ticketNumber:'079-123',airline:'PAL',flightNumber:'PR123',tmcTravelConsultant:'Agency',departureTimestamp:'2040-01-01T08:00:00+08:00',arrivalTimestamp:'2040-01-01T09:00:00+08:00',baseFare:2400,taxesAndFees:100,baggageFee:0};await new CloudRepository().recordExternal('request-1',demoUsers.find(u=>u.role==='ADMIN')!,d);
 expect(mocks.rpc).toHaveBeenCalledWith('record_external_ticket',{p_request_id:'request-1',d});
});