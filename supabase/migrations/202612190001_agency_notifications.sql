begin;
-- Publish only a reference through the existing workspace activity feed.
create function travel_private.notify_agency_submission() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.travel_events(request_id,message)
 select id,'Agency submission ready for review · '||reference
 from public.travel_requests where id=new.request_id;
 return new;
end $$;
revoke all on function travel_private.notify_agency_submission() from public,anon,authenticated;
create trigger agency_submission_received after update of submitted on travel_private.agency_files
 for each row when (old.submitted is null and new.submitted is not null)
 execute function travel_private.notify_agency_submission();
create policy agency_alert_admin_only on public.travel_events as restrictive for select to authenticated
 using (message not like 'Agency submission ready for review · %' or travel_private.current_role()='ADMIN');
commit;
