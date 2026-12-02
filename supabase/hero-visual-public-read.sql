-- MV Bichota: permitir que visitantes anónimos lean únicamente la imagen de Hero configurada.
-- Ejecutar una sola vez en Supabase > SQL Editor.
-- No concede acceso público al resto de store_settings y no cambia las políticas administrativas.

grant usage on schema public to anon;
grant select (setting_key, setting_value) on table public.store_settings to anon;

alter table public.store_settings enable row level security;

drop policy if exists "Public can read hero visual" on public.store_settings;
create policy "Public can read hero visual"
on public.store_settings
for select
to anon
using (setting_key = 'hero_visual');
