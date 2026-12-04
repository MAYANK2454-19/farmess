-- Shared transport: several farmers send produce on the same vehicle on the
-- same day and split what the trip costs (src/features/logistics/shared-trip.ts).
--
-- A farmer may read only their own service requests, so to decide whether to
-- join a trip they need to be told how full it already is. This function
-- answers exactly that and nothing more: for each transport listing and date,
-- how many farmers have an open request and how much weight in total. No name,
-- contact, place or single farmer's quantity leaves the table.

create or replace function public.transport_trip_loads(p_listing_ids uuid[])
returns table (
  listing_id uuid,
  trip_date date,
  farmers integer,
  accepted_farmers integer,
  requested_kg numeric,
  accepted_kg numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.listing_id,
         r.requested_date,
         count(distinct r.requester_id)::integer,
         (count(distinct r.requester_id) filter (where r.status = 'accepted'))::integer,
         coalesce(sum(r.kg), 0),
         coalesce(sum(r.kg) filter (where r.status = 'accepted'), 0)
    from (
      select sr.listing_id,
             sr.requested_date,
             sr.requester_id,
             sr.status,
             sr.requested_quantity *
               case sr.unit when 'kg' then 1 when 'quintal' then 100 when 'tonne' then 1000 end as kg
        from public.service_requests sr
       where sr.listing_id = any (p_listing_ids)
         and sr.status in ('pending', 'accepted')
         and sr.requested_date is not null
         and sr.requested_date >= (now() at time zone 'Asia/Kolkata')::date
    ) r
    join public.service_listings l on l.id = r.listing_id
   where (select auth.uid()) is not null
     and l.service_type = 'transport'
     and l.status = 'active'
     and coalesce(cardinality(p_listing_ids), 0) <= 200
   group by r.listing_id, r.requested_date;
$$;

revoke all on function public.transport_trip_loads(uuid[]) from public, anon;
grant execute on function public.transport_trip_loads(uuid[]) to authenticated;

comment on function public.transport_trip_loads(uuid[]) is
  'Open load per transport listing and date (farmers and kg only), for signed-in users deciding whether to share a trip.';
