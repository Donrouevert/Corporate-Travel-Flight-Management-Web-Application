begin;
create table travel_private.agency_files(
 id uuid primary key default gen_random_uuid(),request_id uuid not null references public.travel_requests(id),
 revision integer not null, created_by uuid not null references public.profiles(id), created_at timestamptz not null default now(),
 expires timestamptz not null default now()+interval '48 hours', digest bytea unique,
 details jsonb,ticket bytea,invoice bytea,submitted timestamptz,verified timestamptz,verified_by uuid references public.profiles(id),
 unique(request_id,revision)
);
alter table travel_private.agency_files enable row level security;
revoke all on travel_private.agency_files from public,anon,authenticated;

create function public.agency_manage(rid uuid,action text,expected uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare r public.travel_requests; a travel_private.agency_files; secret text;
begin
 if travel_private.current_role() is distinct from 'ADMIN' then raise exception 'Admin required';end if;
 select * into r from public.travel_requests where id=rid for update;
 if not found or r.status<>'APPROVED_FOR_TMC' or r.requestor_id=auth.uid() or r.approved_budget is null then raise exception 'Approved request required';end if;
 select * into a from travel_private.agency_files where request_id=rid and revision=r.revision for update;
 if action='status' then return jsonb_build_object('id',a.id,'expires',a.expires,'details',a.details,'submitted',a.submitted);end if;
 if expected is distinct from a.id then raise exception 'Refresh the request before continuing.';end if;
 if action='confirm' and a.submitted is not null and a.verified is null then
  perform public.record_external_ticket(rid,a.details);
  update travel_private.agency_files set verified=now(),verified_by=auth.uid() where id=a.id;
 elsif action='revoke' and a.id is not null and a.verified is null and a.submitted is null then
  delete from travel_private.agency_files where id=a.id;
 elsif action='replace' and a.id is not null and a.submitted is not null and a.verified is null then
  delete from travel_private.agency_files where id=a.id;
 elsif action='invite' and (a.id is null or (a.expires<=now() and a.submitted is null)) then
  delete from travel_private.agency_files where id=a.id;
  secret:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  insert into travel_private.agency_files(request_id,revision,created_by,digest) values(rid,r.revision,auth.uid(),sha256(convert_to(secret,'UTF8'))) returning * into a;
 else raise exception 'Refresh the request to check its current state.';end if;
 insert into public.travel_events(request_id,actor_id,message) values(rid,auth.uid(),'Agency handoff: '||action);
 return jsonb_build_object('token',secret,'expires',a.expires);
end $$;

create function public.agency_portal(secret text,details_in jsonb default null,ticket_pdf text default null,invoice_pdf text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a travel_private.agency_files;r public.travel_requests; t bytea;i bytea;d jsonb:=details_in;kg numeric;cost numeric;
begin
 select * into a from travel_private.agency_files where digest=sha256(convert_to(secret,'UTF8')) and expires>clock_timestamp();
 if not found then raise exception 'Link expired, invalid or already used.';end if;
 select * into r from public.travel_requests where id=a.request_id and revision=a.revision and status='APPROVED_FOR_TMC' for update;
 if not found then raise exception 'This request is no longer available.';end if;
 kg:=coalesce((r.flight_requirements->>'excessBaggageKg')::numeric,0);
 if d is null then
  return jsonb_build_object('ref',r.reference,'kg',kg,'cabin',r.flight_requirements->>'cabinClass','count',r.trip_details->>'numberOfTravelers',
    'legs',(select jsonb_agg(jsonb_build_object('origin',l->>'origin','destination',l->>'destination','date',l->>'date')) from jsonb_array_elements(r.trip_details->'itineraryLegs') l));
 end if;
 if jsonb_typeof(d)<>'object' or length(d::text)>4000 or exists(
 select 1 from unnest(array['tmcTravelConsultant','bookingReferencePnr','ticketNumber','airline','flightNumber','departureTimestamp','arrivalTimestamp']) k
 where jsonb_typeof(d->k) is distinct from 'string' or length(trim(d->>k)) not between 1 and 150)
 or d->>'bookingReferencePnr' !~ '^[A-Z0-9]{6}$' or d->>'ticketNumber' !~ '^[A-Za-z0-9-]{1,50}$' then raise exception 'Invalid booking details.'; end if;
 if exists(select 1 from unnest(array['baseFare','taxesAndFees','baggageFee']) k where jsonb_typeof(d->k) is distinct from 'number' or d->>k !~ '^[0-9]{1,10}([.][0-9]{1,2})?$') or (kg<=0 and (d->>'baggageFee')::numeric>0) then raise exception 'Invalid fare or baggage charge.';end if;
 cost:=(d->>'baseFare')::numeric+(d->>'taxesAndFees')::numeric+(d->>'baggageFee')::numeric;
 if cost>r.approved_budget then raise exception 'Quote exceeds the approved limit. Contact travel administration.';end if;
 if exists(select 1 from unnest(array['departureTimestamp','arrivalTimestamp']) k where d->>k !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00[+]08:00$')
 or (d->>'departureTimestamp')::timestamptz >= (d->>'arrivalTimestamp')::timestamptz
 or ((d->>'departureTimestamp')::timestamptz at time zone 'Asia/Manila')::date < (now() at time zone 'Asia/Manila')::date then raise exception 'Check departure and arrival dates.';end if;
 if ticket_pdf is null or invoice_pdf is null or greatest(length(ticket_pdf),length(invoice_pdf))>2796204 then raise exception 'Two PDFs up to 2 MB each are required.';end if;
 t:=decode(ticket_pdf,'base64');i:=decode(invoice_pdf,'base64');
 if greatest(length(t),length(i))>2097152 or exists(select 1 from unnest(array[t,i]) doc where substring(doc from 1 for 5)<>convert_to('%PDF-','UTF8') or position(convert_to('%%EOF','UTF8') in doc)=0) then raise exception 'Invalid ticket or invoice PDF.';end if;
 update travel_private.agency_files set details=d,ticket=t,invoice=i,submitted=now(),digest=null where id=a.id and digest=a.digest and expires>clock_timestamp();
 if not found then raise exception 'Link expired, revoked or already used.';end if;
 return jsonb_build_object('ok',true);
end $$;

create function public.agency_document(file_id uuid,kind text) returns text
language sql security definer set search_path='' as $$
 select encode(case when kind='ticket' then a.ticket when kind='invoice' then a.invoice end,'base64')
 from travel_private.agency_files a join public.travel_requests r on r.id=a.request_id
 where a.id=file_id and (travel_private.current_role()='ADMIN' or
 (travel_private.current_role()='REQUESTOR' and auth.uid()=r.requestor_id and kind='ticket' and a.verified is not null))
$$;
create function public.agency_verified(rid uuid) returns uuid
language sql stable security definer set search_path='' as $$
 select a.id from travel_private.agency_files a join public.travel_requests r on r.id=a.request_id
 where r.id=rid and a.verified is not null and (travel_private.current_role()='ADMIN' or (travel_private.current_role()='REQUESTOR' and auth.uid()=r.requestor_id))
 order by a.revision desc limit 1
$$;
revoke execute on function public.record_external_ticket(uuid,jsonb),public.agency_manage(uuid,text,uuid),public.agency_document(uuid,text),public.agency_verified(uuid),public.agency_portal(text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.agency_manage(uuid,text,uuid),public.agency_document(uuid,text),public.agency_verified(uuid) to authenticated;
grant execute on function public.agency_portal(text,jsonb,text,text) to authenticated,anon;
commit;
