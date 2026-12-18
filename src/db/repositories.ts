import {checkConfirmation,type Confirmation} from '../lib/ticketing';
import { maximumPhp, validateTicketOverrides, type TicketOverrides } from '../lib/ticketing';
import { cloudMode } from '../lib/supabase';
import { CloudRepository } from './cloudRepository';
import { db, type TravelDatabase } from './dexie';
import type { FlightSchedule, TravelRequest, User, TmcFulfillment } from '../types/travel';
import { calculateCosts, validateRequest } from '../lib/policy';
import { cabinMultiplier, manilaDateTime } from '../lib/flights';
import { today } from '../lib/format';
const roleRequired = (user: User, role: User['role']) => { if (user.role !== role) throw new Error(`This action requires the ${role.toLowerCase()} role.`); };
export class TravelRepository {
  constructor(public database: TravelDatabase = db) {}
  async listRequests() { return this.database.requests.orderBy('createdAt').reverse().toArray(); }
  async listFlights() { return this.database.flights.toArray(); }
  async listUsers() { return this.database.users.toArray(); }
  async listEvents() { return this.database.events.orderBy('timestamp').reverse().limit(20).toArray(); }
  async event(message: string, requestId?: string) { await this.database.events.add({ id: crypto.randomUUID(), message, requestId, timestamp: new Date().toISOString() }); }
  async submit(request: TravelRequest, user: User) {
    roleRequired(user, 'REQUESTOR');
    if (request.requestor.employeeId !== user.employeeId) throw new Error('You may only submit your own requests.');
    const errors = validateRequest(request); if (errors.length) throw new Error(errors[0]);
    if (request.tripDetails.departureDate < today()) throw new Error('Departure date cannot be in the past.');
    const next: TravelRequest = { ...request, reference: `TR-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`, status: 'PENDING_ADMIN',approvedBudgetPhp:undefined,isRebooking:false,tmcQuote:undefined,correctionNote:undefined,revision:1,historyRecords:undefined,settledCompanyPhp:0,settledEmployeePhp:0, adminReview: undefined, tmcFulfillment: undefined, approval: { businessJustification: request.approval.businessJustification, requestedBySignature: request.approval.requestedBySignature, requestedDate: today(), excessBaggageAuthorized: false }, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await this.database.transaction('rw', this.database.requests, this.database.events, async () => { await this.database.requests.add(next); await this.event(`${next.reference} submitted for approval`, next.id); }); return next;
  }
  async approve(id: string, user: User, approved: boolean, signature: string, remarks: string, authorized: boolean,budget?:number) {
    roleRequired(user, 'ADMIN'); if (!signature.trim()) throw new Error('An admin signature is required.');
    if (!approved && !remarks.trim()) throw new Error('Please provide a reason for rejection.');
    return this.database.transaction('rw', this.database.requests, this.database.events, async () => {
      const request = await this.database.requests.get(id); if (!request) throw new Error('Request not found.');
      if (!['PENDING_ADMIN','PENDING_APPROVAL'].includes(request.status)) throw new Error('Only pending requests may be approved or rejected.');
      if (request.requestor.employeeId === user.employeeId) throw new Error('Self approval is prohibited.');
      if(approved&&(budget===undefined||!Number.isFinite(budget)||budget<0||budget>maximumPhp||Math.abs(budget*100-Math.round(budget*100))>0.0001))throw new Error('Enter an approved total booking budget in PHP.');
      if(approved&&request.tmcQuote&&budget!<request.tmcQuote.total)throw new Error('Approved budget must cover the submitted TMC quote.');
      const next: TravelRequest = { ...request, adminReview:{approved,reviewer:user.employeeName,date:today(),remarks}, historyRecords:this.record(request,user,'ADMIN_REVIEW',remarks),approvedBudgetPhp:approved?budget:undefined, status: approved ? 'APPROVED_FOR_TMC' : 'REJECTED', approval: { ...request.approval, approvedBySignature: signature.trim(), approvedDate: today(), excessBaggageAuthorized: approved && authorized, managerRemarks: remarks.trim() }, updatedAt: new Date().toISOString() };
      await this.database.requests.put(next); await this.event(`${request.reference} ${approved ? 'approved for TMC' : 'rejected'}`, id); return next;
    });
  }
  async returnForCorrection(id:string,user:User,note:string){
    if(note.trim().length<3)throw new Error('Describe the corrections required.');
    return this.database.transaction('rw',this.database.requests,this.database.events,async()=>{const r=await this.database.requests.get(id);if(!r||!(user.role==='ADMIN'&&['PENDING_ADMIN','PENDING_APPROVAL','REBOOKING_REQUESTED','APPROVED_FOR_TMC'].includes(r.status)))throw new Error('This request cannot be returned by your role.');
      const next:TravelRequest={...r,status:'CHANGES_REQUESTED',adminReview:undefined,isRebooking:r.isRebooking||r.status==='REBOOKING_REQUESTED',correctionNote:note.trim(),approvedBudgetPhp:undefined,tmcQuote:undefined,historyRecords:this.record(r,user,'RETURNED_FOR_CORRECTION',note),approval:{...r.approval,excessBaggageAuthorized:false,managerRemarks:undefined,approvedBySignature:undefined,approvedDate:undefined},updatedAt:new Date().toISOString()};await this.database.requests.put(next);await this.event('Returned for correction: '+note,id);return next;});
  }
  private record(r:TravelRequest,user:User,kind:string,note=''){
    const {historyRecords:_,...snapshot}=r;return [...(r.historyRecords??[]),{id:crypto.randomUUID(),kind,note,created_at:new Date().toISOString(),snapshot:structuredClone(snapshot),actor:user.employeeId}];
  }
  async resubmit(id:string,input:TravelRequest,user:User,mode:'correction'|'rebook'){
    roleRequired(user,'REQUESTOR');const errors=validateRequest(input);if(errors.length)throw new Error(errors[0]);if(input.tripDetails.itineraryLegs.some(l=>l.date<today()))throw new Error('Choose future itinerary dates.');
    return this.database.transaction('rw',this.database.requests,this.database.events,async()=>{const r=await this.database.requests.get(id);if(!r||r.requestor.employeeId!==user.employeeId)throw new Error('Only the request owner can revise this journey.');if((input.revision??1)!==(r.revision??1))throw new Error('This request changed. Refresh before submitting your revision.');if(!(mode==='correction'&&r.status==='CHANGES_REQUESTED'||mode==='rebook'&&['TICKETED','REBOOKING_REQUESTED'].includes(r.status)))throw new Error('Request is not available for this revision.');
      const next:TravelRequest={...r,requestor:{...input.requestor,employeeId:user.employeeId,employeeName:user.employeeName,emailAddress:user.emailAddress,approvingManagerId:user.approvingManagerId,approvingManagerName:user.approvingManagerName},tripDetails:structuredClone(input.tripDetails),flightRequirements:structuredClone(input.flightRequirements),specialRequirements:structuredClone(input.specialRequirements),approval:{businessJustification:input.approval.businessJustification,requestedBySignature:input.approval.requestedBySignature,requestedDate:today(),excessBaggageAuthorized:false},status:'PENDING_ADMIN',adminReview:undefined,approvedBudgetPhp:undefined,correctionNote:undefined,tmcQuote:undefined,revision:(r.revision??1)+1,settledCompanyPhp:r.settledCompanyPhp??(r.tmcFulfillment?.paymentStatus!=='UNBILLED'?r.tmcFulfillment?.costsPhp.companyBillableTotal??0:0),settledEmployeePhp:r.settledEmployeePhp??(r.tmcFulfillment?.paymentStatus!=='UNBILLED'?r.tmcFulfillment?.costsPhp.employeePayableExcessFee??0:0),isRebooking:!!r.tmcFulfillment,historyRecords:this.record(r,user,mode==='rebook'?'REBOOKING_STARTED':'CORRECTION_RESUBMITTED'),updatedAt:new Date().toISOString()};await this.database.requests.put(next);await this.event('Revised request submitted for admin review',id);return next;});
  }
  async cancelRebooking(id:string,user:User){roleRequired(user,'REQUESTOR');return this.database.transaction('rw',this.database.requests,this.database.events,async()=>{
    const r=await this.database.requests.get(id);if(!r||r.requestor.employeeId!==user.employeeId||!r.tmcFulfillment||!(r.isRebooking||r.status==='REBOOKING_REQUESTED')||r.status==='TICKETED')throw new Error('Only the owner can withdraw pending rebooking changes.');
    const snapshot=[...(r.historyRecords??[])].reverse().find(h=>h.kind==='REBOOKING_STARTED')?.snapshot as TravelRequest|undefined;
    const next:TravelRequest={...(snapshot??r),id:r.id,reference:r.reference,status:'TICKETED',isRebooking:false,correctionNote:undefined,tmcQuote:undefined,tmcFulfillment:r.tmcFulfillment,settledCompanyPhp:r.settledCompanyPhp,settledEmployeePhp:r.settledEmployeePhp,historyRecords:this.record(r,user,'REBOOKING_WITHDRAWN'),updatedAt:new Date().toISOString()};await this.database.requests.put(next);await this.event('Rebooking changes withdrawn; original ticket retained',id);return next;
  });}
  async history(id:string){const r=await this.database.requests.get(id);return {requests:[...(r?.historyRecords??[])].reverse(),bookings:(r?.historyRecords??[]).filter(h=>h.kind==='TICKET_REPLACED').map(h=>({...h,snapshot:h.snapshot.tmcFulfillment??{}}))};}
  async recordExternal(id:string,user:User,d:Confirmation){
    roleRequired(user,'ADMIN');
    return this.database.transaction('rw',this.database.requests,this.database.events,async()=>{
      const r=await this.database.requests.get(id);
      if(!r||r.status!=='APPROVED_FOR_TMC'||!r.approval.approvedBySignature||r.approvedBudgetPhp==null||r.requestor.employeeId===user.employeeId||r.tmcFulfillment&&!r.isRebooking)throw new Error('Admin approval required.');
      checkConfirmation(d,r.flightRequirements.excessBaggageKg);
      const costsPhp=calculateCosts(d.baseFare,d.taxesAndFees,d.baggageFee,r.flightRequirements.excessBaggageKg,r.approval.excessBaggageAuthorized);
      if(costsPhp.totalCost>r.approvedBudgetPhp)throw new Error('Fare exceeds approved budget.');
      if((await this.database.requests.toArray()).some(x=>x.id!==id&&(x.tmcFulfillment?.bookingReferencePnr===d.bookingReferencePnr||x.tmcFulfillment?.ticketNumber===d.ticketNumber)))throw new Error('Duplicate PNR or ticket.');
      const paid=r.tmcFulfillment&&r.settledCompanyPhp===costsPhp.companyBillableTotal&&r.settledEmployeePhp===costsPhp.employeePayableExcessFee;
      const next:TravelRequest={...r,status:'TICKETED',tmcQuote:undefined,isRebooking:false,historyRecords:r.tmcFulfillment?this.record(r,user,'TICKET_REPLACED'):r.historyRecords,tmcFulfillment:{...d,flightIds:[],bookingDate:today(),costsPhp,paymentStatus:paid?r.tmcFulfillment!.paymentStatus:'UNBILLED'}};
      await this.database.requests.put(next);await this.event('External ticket recorded',id);return next;
    });
  }
  async requestRebooking(id: string, user: User) {
    roleRequired(user, 'REQUESTOR'); return this.database.transaction('rw', this.database.requests, this.database.events, async () => {
      const r = await this.database.requests.get(id); if (!r || r.status !== 'TICKETED' || r.requestor.employeeId !== user.employeeId) throw new Error('Only your own ticketed requests can be sent for rebooking.');
      const next: TravelRequest = { ...r, status: 'REBOOKING_REQUESTED', specialRequirements: { ...r.specialRequirements, flightChangeRebookingAssistance: true }, updatedAt: new Date().toISOString() };
      await this.database.requests.put(next); await this.event(`${r.reference} requires rebooking assistance`, id); return next;
    });
  }
  async settle(id: string, user: User) {
    roleRequired(user, 'ADMIN'); return this.database.transaction('rw', this.database.requests, this.database.events, async () => {
      const r = await this.database.requests.get(id); if (!r?.tmcFulfillment || r.tmcFulfillment.paymentStatus !== 'UNBILLED') throw new Error('This booking cannot be settled.');
      r.settledCompanyPhp=r.tmcFulfillment.costsPhp.companyBillableTotal;r.settledEmployeePhp=r.tmcFulfillment.costsPhp.employeePayableExcessFee;
      r.tmcFulfillment.paymentStatus = r.tmcFulfillment.costsPhp.employeePayableExcessFee > 0 ? 'SPLIT_SETTLED' : 'COST_CENTER_CHARGED'; r.updatedAt = new Date().toISOString();
      await this.database.requests.put(r); await this.event(`${r.reference} payment reconciled`, id); return r;
    });
  }
  async saveFlight(flight: FlightSchedule, user: User) {
    roleRequired(user, 'ADMIN');
    if (!flight.airline || !flight.flightNumber.trim() || flight.origin === flight.destination || !Number.isFinite(Date.parse(flight.departureTimestamp)) || !Number.isFinite(Date.parse(flight.arrivalTimestamp)) || Date.parse(flight.arrivalTimestamp) <= Date.parse(flight.departureTimestamp)) throw new Error('Check route, flight number and chronological flight times.');
    for (const key of ['baseFare','taxesAndFees','baggageAllowanceKg','baggageRatePerKg','co2Kg'] as const) if (!Number.isFinite(flight[key]) || flight[key] < 0) throw new Error('Fares and allowances must be non-negative.');
    for (const cabin of ['Economy','Premium Economy','Business'] as const) if (!Number.isInteger(flight.seats[cabin]) || flight.seats[cabin] < 0 || !Number.isInteger(flight.capacity[cabin]) || flight.capacity[cabin] < flight.seats[cabin]) throw new Error('Seat availability must be within cabin capacity.');
    await this.database.transaction('rw', this.database.flights, this.database.requests, this.database.events, async () => {
      const previous = await this.database.flights.get(flight.id);
      const used = (await this.database.requests.toArray()).some(r => r.tmcFulfillment?.flightIds.includes(flight.id));
      if (used && previous && ['origin','destination','departureTimestamp','arrivalTimestamp','airline','flightNumber'].some(k => previous[k as keyof FlightSchedule] !== flight[k as keyof FlightSchedule])) throw new Error('Ticketed schedule identity and times cannot be changed. Create a replacement schedule.');
      if (used && previous) for (const c of ['Economy','Premium Economy','Business'] as const) if (flight.capacity[c] - flight.seats[c] < previous.capacity[c] - previous.seats[c]) throw new Error('Seat changes cannot erase existing reservations.');
      await this.database.flights.put(flight); await this.event(`Schedule ${flight.flightNumber} updated`);
    }); return flight;
  }
  async deleteFlight(id: string, user: User) {
    roleRequired(user, 'ADMIN'); await this.database.transaction('rw', this.database.flights, this.database.requests, this.database.events, async () => {
      const used = (await this.database.requests.toArray()).some(r => r.tmcFulfillment?.flightIds.includes(id)); if (used) throw new Error('A ticketed flight cannot be deleted. Change its status instead.');
      await this.database.flights.delete(id); await this.event('An unused flight schedule was removed');
    });
  }
}
export const repository = cloudMode ? new CloudRepository() : new TravelRepository();
