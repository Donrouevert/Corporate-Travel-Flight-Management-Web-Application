import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { TravelDatabase } from '../db/dexie';
import { TravelRepository } from '../db/repositories';
import { createSeedFlights, demoUsers, makeDraft, seedDatabase } from '../db/seed';
let database:TravelDatabase,repo:TravelRepository;
const employee=demoUsers[0],manager=demoUsers[1],admin=demoUsers.find(u=>u.role==='ADMIN')!;
beforeEach(async()=>{database=new TravelDatabase(`test-${crypto.randomUUID()}`);repo=new TravelRepository(database);await database.flights.bulkAdd(createSeedFlights());await database.users.bulkAdd(demoUsers);});
afterEach(async()=>{await database.delete();});
const ticket={bookingReferencePnr:'ABC123',ticketNumber:'079-123',airline:'PAL',flightNumber:'PR123',tmcTravelConsultant:'Agency',departureTimestamp:'2040-01-01T08:00:00+08:00',arrivalTimestamp:'2040-01-01T09:00:00+08:00',baseFare:2400,taxesAndFees:100,baggageFee:0};
async function submit(){
 const draft=makeDraft(employee);draft.approval.businessJustification='Quarterly customer business planning';
 draft.requestor.approvingManagerId='';
 return repo.submit(draft,employee);
}
async function approve(){
 const r=await submit();
 return repo.approve(r.id,admin,true,admin.employeeName,'Approved',false,3000);
}
it('uses a single admin decision and rejects a repeated or concurrent ticket entry',async()=>{
 const r=await approve();expect(r.status).toBe('APPROVED_FOR_TMC');
 const outcomes=await Promise.allSettled([repo.recordExternal(r.id,admin,ticket),repo.recordExternal(r.id,admin,ticket)]);
 expect(outcomes.filter(o=>o.status==='fulfilled')).toHaveLength(1);
 expect((await database.requests.get(r.id))?.tmcFulfillment?.flightIds).toEqual([]);
});
it('requires an external PNR, real ticket number and chronological timestamps',async()=>{
 const r=await approve();
 for(const change of [{bookingReferencePnr:''},{ticketNumber:''},{arrivalTimestamp:ticket.departureTimestamp},{baggageFee:10}]){
 await expect(repo.recordExternal(r.id,admin,{...ticket,...change})).rejects.toThrow();
 }
});
it('rejects duplicate references across requests',async()=>{
 const a=await approve(),b=await approve();await repo.recordExternal(a.id,admin,ticket);
 await expect(repo.recordExternal(b.id,admin,ticket)).rejects.toThrow('Duplicate');
});
it('requires admin for recording and settling, and the owner for rebooking',async()=>{
 const r=await approve();
 for(const actor of [employee,manager,demoUsers[2]]){
 await expect(repo.recordExternal(r.id,actor,ticket)).rejects.toThrow('admin');
 await expect(repo.settle(r.id,actor)).rejects.toThrow('admin');
 }
 await repo.recordExternal(r.id,admin,ticket);
 await expect(repo.requestRebooking(r.id,demoUsers[3])).rejects.toThrow('own');
 expect((await repo.requestRebooking(r.id,employee)).status).toBe('REBOOKING_REQUESTED');
});
it('blocks self approval and submitting as someone else',async()=>{
 const r=await submit();
 await expect(repo.approve(r.id,{...admin,employeeId:employee.employeeId},true,'Admin','',false,4000)).rejects.toThrow('Self');
 await expect(repo.submit(makeDraft(employee),demoUsers[3])).rejects.toThrow('own');
});
describe('First visit seed data',()=>{
  it('is idempotent and includes all lifecycle states and realistic schedules',async()=>{await database.users.clear();await database.flights.clear();await seedDatabase(database);await seedDatabase(database);expect(await database.flights.count()).toBeGreaterThanOrEqual(12);expect(await database.requests.count()).toBe(9);expect(new Set((await database.requests.toArray()).map(r=>r.status)).size).toBe(5);});
});
