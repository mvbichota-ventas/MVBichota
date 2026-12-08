# MV Bichota Inventario

Módulo web independiente dentro del repositorio de MV Bichota, preparado para PWA y futura envoltura Android con Capacitor.

## Conexión
- Reutiliza `../js/supabase-config.js` y el cliente compartido.
- Autenticación con Supabase Auth.
- Acceso limitado a perfiles con `profiles.is_admin = true`, igual que el panel administrativo actual.
- Lee el catálogo existente desde `public.products`; no crea un catálogo duplicado.
- No contiene claves secretas ni realiza escrituras de inventario en esta etapa.

## Primera entrega
- Inicio/cierre de sesión.
- Verificación de permisos.
- Resumen de existencias y alertas básicas.
- Consulta y búsqueda del catálogo compartido.
- Manifest y service worker para instalación PWA. Las respuestas de Supabase/Auth no se almacenan en caché.

## Próximas etapas
1. Auditoría de esquema, RLS, pedidos y estados de entrega.
2. Diseño y aprobación de tablas/RPC transaccionales de inventario.
3. Movimientos, compras, proveedores y POS.
4. Pruebas e integración con el flujo de pedidos web.
5. Empaquetado Android con Capacitor.

No ejecutar migraciones ni habilitar operaciones de escritura sin revisión y aprobación.
