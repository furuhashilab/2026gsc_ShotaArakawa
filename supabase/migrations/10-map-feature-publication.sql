-- Run once in the Supabase SQL Editor. No existing spot/photo tables are modified.
begin;

-- Validate coordinate structure without depending on a PostGIS extension.
create function public.gyoda_coordinate_count(c jsonb, kind text)
returns integer language plpgsql immutable set search_path = '' as $$
declare child jsonb; child_kind text; minimum integer; total integer := 0; n integer;
begin
  if jsonb_typeof(c) is distinct from 'array' then raise exception 'Invalid coordinates'; end if;
  n := jsonb_array_length(c);
  if kind = 'Point' then
    if n not in (2,3) then raise exception 'Invalid position'; end if;
    for child in select value from jsonb_array_elements(c) loop
      if jsonb_typeof(child) is distinct from 'number' then raise exception 'Non-numeric position'; end if;
    end loop;
    if abs((c->>0)::numeric) > 180 or abs((c->>1)::numeric) > 90 then raise exception 'Coordinates outside WGS84'; end if;
    return 1;
  end if;
  case kind
    when 'MultiPoint' then child_kind := 'Point'; minimum := 1;
    when 'LineString' then child_kind := 'Point'; minimum := 2;
    when 'Ring' then child_kind := 'Point'; minimum := 4;
    when 'Polygon' then child_kind := 'Ring'; minimum := 1;
    when 'MultiLineString' then child_kind := 'LineString'; minimum := 1;
    when 'MultiPolygon' then child_kind := 'Polygon'; minimum := 1;
    else raise exception 'Unsupported geometry';
  end case;
  if n < minimum then raise exception 'Not enough coordinates'; end if;
  if kind = 'Ring' and c->0 is distinct from c->(n-1) then raise exception 'Unclosed ring'; end if;
  for child in select value from jsonb_array_elements(c) loop
    total := total + public.gyoda_coordinate_count(child, child_kind);
    if total > 100000 then raise exception 'Too many coordinates'; end if;
  end loop;
  return total;
end $$;

create function public.gyoda_check_feature(f jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare m jsonb := f->'gyoda'; g jsonb := f->'geometry';
begin
  if jsonb_typeof(f) is distinct from 'object' or octet_length(f::text) > 250000
    or f->>'type' is distinct from 'Feature'
    or coalesce(f->>'id','') !~ '^geo-[a-zA-Z0-9-]{1,80}$'
    or f->'properties' is distinct from '{}'::jsonb
    or (f - array['type','id','properties','geometry','gyoda']) <> '{}'::jsonb
    or jsonb_typeof(m) is distinct from 'object'
    or jsonb_typeof(g) is distinct from 'object' then return false; end if;
  if (m - array['name','description','category','color']) <> '{}'::jsonb
    or (g - array['type','coordinates']) <> '{}'::jsonb
    or jsonb_typeof(m->'name') is distinct from 'string'
    or length(btrim(m->>'name')) not between 1 and 100
    or jsonb_typeof(m->'description') is distinct from 'string'
    or length(m->>'description') > 3000
    or coalesce(m->>'category','') not in ('sightseeing','food','station','onsen','souvenir','route','area','other')
    or coalesce(m->>'color','') !~ '^#[0-9a-fA-F]{6}$'
    or coalesce(g->>'type','') not in ('Point','MultiPoint','LineString','MultiLineString','Polygon','MultiPolygon') then return false; end if;
  perform public.gyoda_coordinate_count(g->'coordinates', g->>'type');
  return true;
exception when others then return false;
end $$;

create table public.map_feature_drafts (
  id text primary key,
  feature jsonb not null check (public.gyoda_check_feature(feature)),
  revision bigint not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  check (id = feature->>'id')
);
create table public.map_features_published (
  id text primary key references public.map_feature_drafts(id),
  feature jsonb not null check (public.gyoda_check_feature(feature)),
  published_at timestamptz not null default now(),
  check (id = feature->>'id')
);
alter table public.map_feature_drafts enable row level security;
alter table public.map_feature_drafts force row level security;
alter table public.map_features_published enable row level security;
alter table public.map_features_published force row level security;
revoke all on public.map_feature_drafts, public.map_features_published from public, anon, authenticated;
grant select on public.map_feature_drafts to authenticated;
grant select on public.map_features_published to anon, authenticated;
create policy map_feature_admin_read on public.map_feature_drafts for select to authenticated
  using ((select auth.uid()) = 'affc8719-3bac-49ce-b251-24106f2929f4'::uuid);
create policy map_feature_public_read on public.map_features_published for select to anon, authenticated using (true);

create function public.save_map_feature(p_feature jsonb, p_revision bigint)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare row_data public.map_feature_drafts; feature_id text := p_feature->>'id';
begin
  if auth.uid() is distinct from 'affc8719-3bac-49ce-b251-24106f2929f4'::uuid then raise exception 'Unauthorized'; end if;
  if not public.gyoda_check_feature(p_feature) then raise exception 'Invalid feature'; end if;
  -- Serialize edits and capacity checks, including simultaneous first inserts.
  perform pg_advisory_xact_lock(20261201, 10);
  select * into row_data from public.map_feature_drafts where id = feature_id for update;
  if found then
    if p_revision is distinct from row_data.revision then raise exception 'Draft changed: reload it first'; end if;
    update public.map_feature_drafts set feature = p_feature, revision = revision + 1, updated_at = now()
      where id = feature_id returning * into row_data;
  else
    if p_revision is distinct from 0::bigint then raise exception 'Draft missing'; end if;
    insert into public.map_feature_drafts (id,feature) values (feature_id,p_feature) returning * into row_data;
  end if;
  if (select count(*) from public.map_feature_drafts) > 1000
    or (select coalesce(sum(octet_length(feature::text)),0) from public.map_feature_drafts) > 4000000
    or (select coalesce(sum(public.gyoda_coordinate_count(feature#>'{geometry,coordinates}',feature#>>'{geometry,type}')),0) from public.map_feature_drafts) > 100000
    then raise exception 'Capacity exceeded'; end if;
  return to_jsonb(row_data);
end $$;

create function public.publish_map_feature(p_id text, p_revision bigint, p_publish boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare row_data public.map_feature_drafts;
begin
  if auth.uid() is distinct from 'affc8719-3bac-49ce-b251-24106f2929f4'::uuid then raise exception 'Unauthorized'; end if;
  if p_publish is null then raise exception 'Publish flag required'; end if;
  perform pg_advisory_xact_lock(20261201, 10);
  select * into row_data from public.map_feature_drafts where id = p_id for update;
  if not found or p_revision is distinct from row_data.revision then raise exception 'Draft changed: reload and review again'; end if;
  if p_publish then
    insert into public.map_features_published (id,feature) values (p_id,row_data.feature)
      on conflict (id) do update set feature = excluded.feature, published_at = now();
    if (select coalesce(sum(octet_length(feature::text)),0) from public.map_features_published) > 4000000
      or (select coalesce(sum(public.gyoda_coordinate_count(feature#>'{geometry,coordinates}',feature#>>'{geometry,type}')),0) from public.map_features_published) > 100000
      then raise exception 'Published capacity exceeded'; end if;
  else
    delete from public.map_features_published where id = p_id;
  end if;
  update public.map_feature_drafts set revision = revision + 1, updated_at = now() where id = p_id returning * into row_data;
  return to_jsonb(row_data);
end $$;
revoke all on function public.gyoda_coordinate_count(jsonb,text), public.gyoda_check_feature(jsonb),
  public.save_map_feature(jsonb,bigint), public.publish_map_feature(text,bigint,boolean) from public, anon, authenticated;
grant execute on function public.save_map_feature(jsonb,bigint), public.publish_map_feature(text,bigint,boolean) to authenticated;
commit;
