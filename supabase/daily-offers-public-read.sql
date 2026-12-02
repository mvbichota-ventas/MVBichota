-- MV Bichota: permitir lectura pública SOLO de Ofertas del Día y Hero visual.
-- Ejecutar una sola vez en Supabase > SQL Editor.
-- No expone otros ajustes de la tienda y conserva el acceso administrativo.

grant usage on schema public to anon;
grant select (setting_key, setting_value) on table public.store_settings to anon;

alter table public.store_settings enable row level security;

drop policy if exists "Public can read daily offers" on public.store_settings;
create policy "Public can read daily offers"
on public.store_settings
for select
to anon
using (setting_key in ('daily_offers', 'hero_visual'));

-- Mantener el acceso administrativo completo para cuentas autorizadas.
drop policy if exists "Admins can manage store settings" on public.store_settings;
create policy "Admins can manage store settings"
on public.store_settings
for all
to authenticated
using (public.is_admin())
with check (public.is_admin());
