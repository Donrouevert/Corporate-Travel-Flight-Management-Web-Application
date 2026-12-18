import { beforeEach,afterEach,it,expect } from 'vitest';
import { TravelDatabase } from '../db/dexie';
import { TravelRepository } from '../db/repositories';
import { demoUsers,makeDraft,createSeedFlights } from '../db/seed';
import { normalizeFlightNumber } from '../lib/aviation';
import { validateRequest } from '../lib/policy';
let db:TravelDatabase,repo:TravelRepository;const employee=demoUsers[0],manager=demoUsers[1],tmc=demoUsers[2],admin=demoUsers.find(u=>u.role==='ADMIN')!;
beforeEach(async()=>{db=new TravelDatabase('admin-'+crypto.randomUUID());repo=new TravelRepository(db);await db.flights.bulkAdd(createSeedFlights());});afterEach(async()=>{await db.delete();});
it('blocks every other role and premature ticket recording',async()=>{
 const draft=makeDraft();draft.approval.businessJustification='Regional customer business review';const r=await repo.submit(draft,employee);
 for(const actor of [manager,tmc,employee])await expect(repo.approve(r.id,actor,true,'Name','',false,10000)).rejects.toThrow('admin');
 await expect(repo.recordExternal(r.id,admin,{bookingReferencePnr:'ABC123',ticketNumber:'079-123',airline:'PAL',flightNumber:'PR123',tmcTravelConsultant:'Agency',departureTimestamp:'2040-01-01T08:00:00+08:00',arrivalTimestamp:'2040-01-01T09:00:00+08:00',baseFare:2400,taxesAndFees:100,baggageFee:0})).rejects.toThrow('approval');
});
it('retains rejection audit and prevents admin reapproval',async()=>{const d=makeDraft();d.approval.businessJustification='Regional customer business review';const r=await repo.submit(d,employee);await expect(repo.approve(r.id,admin,false,'Admin','  ',false)).rejects.toThrow('reason');const rejected=await repo.approve(r.id,admin,false,'Admin','Cost center is not valid',false);expect(rejected.adminReview?.reviewer).toBe(admin.employeeName);expect(rejected.status).toBe('REJECTED');await expect(repo.approve(r.id,admin,true,'Admin','Checked',false,3000)).rejects.toThrow('pending');});
it('normalizes IATA flight numbers without accepting arbitrary provider parameters',()=>{expect(normalizeFlightNumber(' pr 2845 ')).toBe('PR2845');expect(normalizeFlightNumber('5j563')).toBe('5J563');expect(()=>normalizeFlightNumber('PR2845&access_key=oops')).toThrow();expect(()=>normalizeFlightNumber('')).toThrow();});
it('rejects malformed contact and cost center before submitting',()=>{const d=makeDraft();d.requestor.contactNumber='hello';d.requestor.costCenterProjectCode='<script>';expect(validateRequest(d)).toContain('Enter a valid contact number with 7–15 digits.');expect(validateRequest(d)).toContain('Cost center must contain 2–50 letters, digits, spaces, hyphens, slashes or underscores.');});
