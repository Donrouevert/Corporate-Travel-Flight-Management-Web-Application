begin;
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
   then raise exception 'Enter valid external ticket details'; end if;
 if not isfinite((d->>'departureTimestamp')::timestamptz) or not isfinite((d->>'arrivalTimestamp')::timestamptz) then raise exception 'Invalid flight dates';end if;
 if ((d->>'departureTimestamp')::timestamptz at time zone 'Asia/Manila')::date < (now() at time zone 'Asia/Manila')::date then raise exception 'Departure cannot be before today in Manila.';end if;
 if (d->>'arrivalTimestamp')::timestamptz <= (d->>'departureTimestamp')::timestamptz then raise exception 'Arrival must be later than departure.';end if;
 fare:=(d->>'baseFare')::numeric;tax:=(d->>'taxesAndFees')::numeric;bag:=(d->>'baggageFee')::numeric;
 if least(fare,tax,bag)<0 or fare<>round(fare,2) or tax<>round(tax,2) or bag<>round(bag,2)
   then raise exception 'Enter non-negative PHP amounts with at most two decimals.';end if;
 if bag>0 and coalesce((r.flight_requirements->>'excessBaggageKg')::numeric,0)<=0 then raise exception 'No excess baggage was requested. Enter zero or return for revision.';end if;
 if fare+tax+bag>r.approved_budget then raise exception 'Over budget by PHP %',fare+tax+bag-r.approved_budget;end if;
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
