begin;
create table travel_private.gmail_connections (
 admin_id uuid primary key references public.profiles(id) on delete cascade,
 encrypted_token text not null, last_attempt timestamptz
);
alter table travel_private.gmail_connections enable row level security;
revoke all on travel_private.gmail_connections from public,anon,authenticated;
create function public.agency_mail_backend(actor uuid,op text,payload text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare saved text; ref text; expiry timestamptz;
begin
 if not exists(select from public.profiles where id=actor and role='ADMIN') then raise exception 'Admin required';end if;
 if op='connect' then
   insert into travel_private.gmail_connections(admin_id,encrypted_token) values(actor,payload)
   on conflict(admin_id) do update set encrypted_token=excluded.encrypted_token;
   return 'true';
 elsif op='disconnect' then
   delete from travel_private.gmail_connections where admin_id=actor;return 'true';
 end if;
 select encrypted_token into saved from travel_private.gmail_connections where admin_id=actor for update;
 if op='status' then return jsonb_build_object('connected',saved is not null);end if;
 if op='send' and saved is not null then
   select r.reference,a.expires into ref,expiry from travel_private.agency_files a join public.travel_requests r on r.id=a.request_id and a.revision=r.revision
    where a.digest=sha256(convert_to(payload,'UTF8')) and a.submitted is null and a.expires>clock_timestamp()
    and r.status='APPROVED_FOR_TMC' and r.requestor_id<>actor;
   if not found then raise exception 'Inactive link';end if;
   update travel_private.gmail_connections set last_attempt=now() where admin_id=actor and (last_attempt is null or last_attempt<now()-interval '30 seconds');
   if not found then raise exception 'Please wait 30 seconds';end if;
   return jsonb_build_object('encrypted',saved,'reference',ref,'expires',expiry);
 end if;
 raise exception 'Connect Gmail first';
end $$;
revoke all on function public.agency_mail_backend(uuid,text,text) from public,anon,authenticated;
grant execute on function public.agency_mail_backend(uuid,text,text) to service_role;
commit;
