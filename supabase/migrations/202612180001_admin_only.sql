-- Keep historical actor IDs. Retired roles have no workspace or data access.
begin;
alter table public.travel_requests alter column approving_manager_id drop not null;
create or replace function travel_private.current_role() returns text
language sql stable security definer set search_path='' as $$
 select role from public.profiles where id=auth.uid() and role in ('ADMIN','REQUESTOR')
$$;
alter policy profiles_read on public.profiles using (travel_private.current_role()='ADMIN' or (id=auth.uid() and travel_private.current_role()='REQUESTOR'));
alter policy requests_read on public.travel_requests using (travel_private.current_role()='ADMIN' or (requestor_id=auth.uid() and travel_private.current_role()='REQUESTOR'));
alter policy requests_submit on public.travel_requests with check
(requestor_id=auth.uid() and travel_private.current_role()='REQUESTOR' and status='PENDING_ADMIN' and approving_manager_id is null and approved_by is null and admin_review is null and not excess_baggage_authorized);
revoke execute on function public.admin_review_travel_request(uuid,boolean,text), public.submit_tmc_quote(uuid,uuid[],jsonb),public.issue_travel_ticket(uuid,uuid[],jsonb),public.issue_travel_ticket(uuid,uuid[]) from public,authenticated,anon;
update public.travel_requests set status='PENDING_ADMIN' where status='PENDING_APPROVAL';
create or replace function travel_private.validate_submission() returns trigger language plpgsql security definer set search_path='' as $$
declare p public.profiles; leg jsonb; previous_date date; d date; count_legs integer;
begin
 select * into strict p from public.profiles where id=new.requestor_id;
 new.approving_manager_id:=null;
 if length(trim(new.business_justification))<10 or length(trim(new.requested_by_signature))=0 then raise exception 'Justification and signature required';end if;
 if coalesce(new.requestor->>'costCenterProjectCode','') !~ '^[A-Za-z0-9][A-Za-z0-9 _/-]{1,49}$' then raise exception 'Invalid cost center';end if;
 if coalesce(new.requestor->>'contactNumber','') !~ '^\+?[0-9 ().-]+$' or length(regexp_replace(new.requestor->>'contactNumber','[^0-9]','','g')) not between 7 and 15 then raise exception 'Contact number requires 7-15 digits';end if;
 new.requestor := (new.requestor-'approvingManagerId'-'approvingManagerName') || jsonb_build_object('employeeName',p.employee_name,'employeeId',p.employee_id,'emailAddress',p.email_address,'approvingManagerId','','approvingManagerName','');
 if coalesce(length(trim(new.requestor->>'departmentFunction')),0)=0 or coalesce(length(trim(new.requestor->>'position')),0)=0 then raise exception 'Department and position required';end if;
 if coalesce(trim(new.trip_details->>'destinationCountryCity'),'')='' or coalesce(new.trip_details->>'preferredDepartureTime','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Destination and departure time required';end if;
 if (new.trip_details->>'purposeOfTravel')='Other' and coalesce(trim(new.trip_details->>'purposeOtherText'),'')='' then raise exception 'Other travel purpose required';end if;
 count_legs=jsonb_array_length(new.trip_details->'itineraryLegs');
 if (new.trip_details->>'tripType')='One-Way' and count_legs<>1 or (new.trip_details->>'tripType')='Round Trip' and count_legs<>2 or (new.trip_details->>'tripType')='Multi-City' and count_legs<2 then raise exception 'Itinerary length does not match trip type';end if;
 for leg in select * from jsonb_array_elements(new.trip_details->'itineraryLegs') loop
   if coalesce(leg->>'origin','') !~ '^[A-Z]{3}$' or coalesce(leg->>'destination','') !~ '^[A-Z]{3}$' or leg->>'origin'=leg->>'destination' then raise exception 'Invalid itinerary airports';end if;
   d=(leg->>'date')::date;if d is null or d<(now() at time zone 'Asia/Manila')::date or (previous_date is not null and d<previous_date) then raise exception 'Invalid itinerary dates';end if;previous_date=d;
 end loop;
 if ((new.trip_details->'itineraryLegs')->0->>'date')::date is distinct from (new.trip_details->>'departureDate')::date then raise exception 'Departure date mismatch';end if;
 if new.trip_details->>'tripType'='Round Trip' then
   if coalesce(new.trip_details->>'preferredReturnTime','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or ((new.trip_details->'itineraryLegs')->1->>'date')::date is distinct from (new.trip_details->>'returnDate')::date then raise exception 'Return date and time required';end if;
   if (new.trip_details->'itineraryLegs')->0->>'origin' is distinct from (new.trip_details->'itineraryLegs')->1->>'destination' or (new.trip_details->'itineraryLegs')->0->>'destination' is distinct from (new.trip_details->'itineraryLegs')->1->>'origin' then raise exception 'Round trip must return to the origin';end if;
 end if;
 if new.flight_requirements->>'baggageRequirement'='Additional Baggage' and (new.flight_requirements->>'excessBaggageKg')::numeric<=0 then raise exception 'Additional baggage quantity required';end if;
 return new;
end $$;

create or replace function public.approve_travel_request(p_request_id uuid,p_approved boolean,p_signature text,p_remarks text,p_authorize_baggage boolean,p_budget numeric)
returns public.travel_requests language plpgsql security definer set search_path='' as $$
declare r public.travel_requests;
begin
 if travel_private.current_role() is distinct from 'ADMIN' then raise exception 'Admin role required';end if;
 select * into r from public.travel_requests where id=p_request_id for update;
 if not found then raise exception 'Request not found';end if;
 if r.requestor_id=auth.uid() then raise exception 'Self approval prohibited';end if;
 if r.status<>'PENDING_ADMIN' then raise exception 'Request is no longer pending';end if;
 if p_approved is null or p_authorize_baggage is null or coalesce(length(trim(p_signature)),0)=0 then raise exception 'Decision and signature required';end if;
 if not p_approved and coalesce(length(trim(p_remarks)),0)=0 then raise exception 'Rejection requires remarks';end if;
 if p_approved and (p_budget is null or p_budget::text in ('NaN','Infinity','-Infinity') or p_budget<0 or p_budget>9999999999.99 or p_budget<>round(p_budget,2)) then raise exception 'Enter a non-negative approved total booking budget in PHP';end if;
 if p_approved and r.tmc_quote is not null and p_budget<(r.tmc_quote->>'total')::numeric then raise exception 'Approved budget must cover the submitted TMC quote';end if;
 insert into public.request_revisions(request_id,actor_id,kind,snapshot,note) values(r.id,auth.uid(),'ADMIN_REVIEW',to_jsonb(r),coalesce(p_remarks,''));
 update public.travel_requests set admin_review=jsonb_build_object('reviewer',trim(p_signature),'approved',p_approved,'date',current_date,'remarks',coalesce(p_remarks,'')),status=case when p_approved then 'APPROVED_FOR_TMC' else 'REJECTED' end,approved_budget=case when p_approved then p_budget else null end,approved_by=auth.uid(),approved_by_signature=trim(p_signature),approved_date=(now() at time zone 'Asia/Manila')::date,excess_baggage_authorized=p_approved and p_authorize_baggage,manager_remarks=p_remarks,updated_at=now() where id=r.id returning * into r;
 insert into public.travel_events(request_id,actor_id,message) values(r.id,auth.uid(),'Admin decision: '||r.status||case when p_approved then ' · approved total PHP '||p_budget else '' end);
 return r;
end $$;

create or replace function public.return_travel_request(p_request_id uuid,p_note text) returns public.travel_requests language plpgsql security definer set search_path='' as $$
declare r public.travel_requests;who text:=travel_private.current_role();
begin
 select * into r from public.travel_requests where id=p_request_id for update;
 if not found then raise exception 'Request not found';end if;
 if who is distinct from 'ADMIN' or r.status not in ('PENDING_ADMIN','REBOOKING_REQUESTED','APPROVED_FOR_TMC') then raise exception 'This request cannot be returned by your role';end if;
 if coalesce(length(trim(p_note)),0)<3 then raise exception 'Describe the corrections required';end if;
 insert into public.request_revisions(request_id,actor_id,kind,snapshot,note) values(r.id,auth.uid(),'RETURNED_FOR_CORRECTION',to_jsonb(r),trim(p_note));
 update public.travel_requests set status='CHANGES_REQUESTED',admin_review=null,excess_baggage_authorized=false,manager_remarks=null,is_rebooking=is_rebooking or status='REBOOKING_REQUESTED',correction_note=trim(p_note),approved_budget=null,approved_by=null,approved_by_signature=null,approved_date=null,tmc_quote=null,updated_at=now() where id=r.id returning * into r;
 insert into public.travel_events(request_id,actor_id,message) values(r.id,auth.uid(),'Returned for correction: '||trim(p_note));return r;
end $$;

create or replace function public.settle_travel_booking(p_booking_id uuid) returns public.bookings language plpgsql security definer set search_path='' as $$
declare b public.bookings;
begin
 if travel_private.current_role() is distinct from 'ADMIN' then raise exception 'ADMIN role required';end if;
 select * into b from public.bookings where id=p_booking_id for update;
 if not found or b.payment_status<>'UNBILLED' then raise exception 'Booking missing or already settled';end if;
 insert into public.billing_adjustments(booking_id,actor_id,company_php,employee_php) values(b.id,auth.uid(),b.company_billable_total-b.settled_company_php,b.employee_payable_excess_fee-b.settled_employee_php);
 update public.bookings set settled_company_php=company_billable_total,settled_employee_php=employee_payable_excess_fee,payment_status=case when employee_payable_excess_fee>0 then 'SPLIT_SETTLED' else 'COST_CENTER_CHARGED' end,settled_at=now(),settled_by=auth.uid() where id=b.id returning * into b;
 insert into public.travel_events(request_id,actor_id,message) values(b.request_id,auth.uid(),'Billing balance/credit reconciled: '||b.payment_status);return b;
end $$;

create or replace function public.record_external_ticket(p_request_id uuid,d jsonb)
returns public.bookings language plpgsql security definer set search_path='' as $$
declare r public.travel_requests;b public.bookings;old public.bookings;q jsonb;held public.booking_legs;fare numeric;tax numeric;bag numeric;employee numeric;
begin
 if travel_private.current_role() is distinct from 'ADMIN' then raise exception 'Admin role required';end if;
 select * into r from public.travel_requests where id=p_request_id for update;
 if not found or r.status<>'APPROVED_FOR_TMC' or r.approved_by is null then raise exception 'Admin approval required';end if;
 if r.approved_budget is null then raise exception 'Admin must approve a total booking budget before ticketing';end if;
 select * into old from public.bookings where request_id=r.id for update;
 if old.id is not null and not r.is_rebooking then raise exception 'Ticket already issued';end if;
 if old.id is not null then
  for held in select * from public.booking_legs where booking_id=old.id loop
   update public.flight_cabins set available_seats=available_seats+held.travelers where flight_id=held.flight_id and cabin_class=held.cabin_class;
  end loop;
 end if;
 if r.requestor_id=auth.uid() or d is null or
   exists(select 1 from unnest(array['tmcTravelConsultant','bookingReferencePnr','ticketNumber','airline','flightNumber','departureTimestamp','arrivalTimestamp','baseFare','taxesAndFees','baggageFee']) k where nullif(trim(d->>k),'') is null)
   or d->>'ticketNumber' !~ '^[A-Za-z0-9-]{1,50}$' or d->>'bookingReferencePnr' !~ '^[A-Z0-9]{6}$'
   or (d->>'departureTimestamp')::timestamptz >= (d->>'arrivalTimestamp')::timestamptz
   then raise exception 'Enter valid external ticket details'; end if;
 fare:=(d->>'baseFare')::numeric;tax:=(d->>'taxesAndFees')::numeric;bag:=(d->>'baggageFee')::numeric;
 if least(fare,tax,bag)<0 or fare<>round(fare,2) or tax<>round(tax,2) or bag<>round(bag,2)
   or (bag>0 and coalesce((r.flight_requirements->>'excessBaggageKg')::numeric,0)<=0)
   or fare+tax+bag>r.approved_budget then raise exception 'Invalid amounts or fare exceeds approved budget';end if;
 employee:=case when r.excess_baggage_authorized then 0 else bag end;
 q:=jsonb_build_object('pnr',d->>'bookingReferencePnr','ticket',d->>'ticketNumber','consultant',d->>'tmcTravelConsultant','carrier',d->>'airline','numbers',d->>'flightNumber','departure',d->>'departureTimestamp','arrival',d->>'arrivalTimestamp','base',fare,'taxes',tax,'baggage',bag,'company',fare+tax+bag-employee,'employee',employee);
 if old.id is not null then
  insert into public.booking_revisions(request_id,booking_id,actor_id,snapshot) values(r.id,old.id,auth.uid(),to_jsonb(old)||jsonb_build_object('legs',(select jsonb_agg(to_jsonb(l)) from public.booking_legs l where booking_id=old.id)));
  delete from public.booking_legs where booking_id=old.id;
 end if;
 insert into public.bookings(request_id,tmc_consultant_id,tmc_travel_consultant,booking_reference_pnr,airline,flight_number,departure_timestamp,arrival_timestamp,ticket_number,base_fare,taxes_and_fees,baggage_fee,excess_baggage_authorized)
 values(r.id,auth.uid(),q->>'consultant',q->>'pnr',q->>'carrier',q->>'numbers',(q->>'departure')::timestamptz,(q->>'arrival')::timestamptz,q->>'ticket',(q->>'base')::numeric,(q->>'taxes')::numeric,(q->>'baggage')::numeric,r.excess_baggage_authorized)
 on conflict(request_id) do update set tmc_consultant_id=excluded.tmc_consultant_id,tmc_travel_consultant=excluded.tmc_travel_consultant,booking_reference_pnr=excluded.booking_reference_pnr,airline=excluded.airline,flight_number=excluded.flight_number,departure_timestamp=excluded.departure_timestamp,arrival_timestamp=excluded.arrival_timestamp,ticket_number=excluded.ticket_number,base_fare=excluded.base_fare,taxes_and_fees=excluded.taxes_and_fees,baggage_fee=excluded.baggage_fee,excess_baggage_authorized=excluded.excess_baggage_authorized,booking_date=(now() at time zone 'Asia/Manila')::date,payment_status=case when old.payment_status<>'UNBILLED' and (q->>'company')::numeric=old.settled_company_php and (q->>'employee')::numeric=old.settled_employee_php then old.payment_status else 'UNBILLED' end
 returning * into b;
 update public.travel_requests set status='TICKETED',is_rebooking=false,tmc_quote=null,correction_note=null,updated_at=now() where id=r.id;
 insert into public.travel_events(request_id,actor_id,message) values(r.id,auth.uid(),case when old.id is null then 'Ticket issued: ' else 'Replacement ticket recorded: ' end||b.booking_reference_pnr);
 return b;
exception when unique_violation then raise exception 'PNR or ticket number already exists';
end $$;

revoke all on function public.record_external_ticket(uuid,jsonb) from public,anon;
grant execute on function public.record_external_ticket(uuid,jsonb) to authenticated;
commit;
