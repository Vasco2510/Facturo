-- Pruebas de 0020 (apariencia: columnas nuevas de settings, versiones, logo por ruta e íconos). Corre después de 17.
-- Usuarios de 16: la dueña (d0), el admin 'a' (todos menos descuentos, con «configuración»), Beto vendedor (d3).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ── Antes: cambios de 04 (pie del ticket) ya dejaron versiones; se empieza de cero ──
select t.eq((select count(*) >= 2 from appearance_versions), true, 'un update directo de antes dejó versiones');
delete from appearance_versions;
create temp table before_settings as select * from settings;

-- ── Valores por defecto: datos de antes = claro, colores oscuros y estilo de fábrica ──
select t.eq((select color_mode || ':' || theme_dark::text || ':' || style::text || ':' || texts::text from settings),
            'claro:{}:{}:{}', 'columnas nuevas con lo de fábrica');

-- ── Validación con las opciones de la app ──
select t.fails($$update settings set color_mode = 'noche'$$, 'settings_color_mode_check');
select t.fails($$update settings set theme = '{"primary": "#12"}'$$, 'settings_theme_check');
select t.fails($$update settings set theme = '{"brillo": "#123456"}'$$, 'settings_theme_check');
select t.fails($$update settings set theme_dark = '{"text": 5}'$$, 'settings_theme_dark_check');
select t.fails($$update settings set typography = '{"headingWeight": "gorda"}'$$, 'settings_typography_check');
select t.fails($$update settings set typography = '{"color": "rojo"}'$$, 'settings_typography_check');
select t.fails($$update settings set style = '{"corners": "picudas"}'$$, 'settings_style_check');
select t.fails($$update settings set texts = jsonb_build_object('headerName', repeat('a', 41))$$, 'settings_texts_check');
select t.fails($$update settings set logo_url = '../otro/logo.png'$$, 'settings_logo_path_check');
select t.fails($$update settings set logo_url = 'https://x.test/logo.png'$$, 'settings_logo_path_check');
select t.fails($$update settings set ticket_footer = repeat('a', 201)$$, 'settings_ticket_footer_check');
select t.eq(pos_theme_problem('{"primary": "#0f766e", "header": "#FFFFFF"}', 'Colores'), null::text, 'colores válidos (mayúsculas también)');
select t.eq(pos_theme_problem('{"primary": "#abc"}', 'Colores'), 'Colores: color inválido en primary', 'solo #rrggbb');
select t.eq(pos_typography_problem('{"font": "serif", "size": "large", "headingFont": "mono", "headingWeight": "black", "totalSize": "enorme"}'),
            null::text, 'todas las opciones de letras');
select t.eq(pos_typography_problem('{"totalSize": "gigante"}'), 'Letras: opción desconocida en totalSize', 'tamaño del total desconocido');
select t.eq(pos_style_problem('{"corners": "rectas", "density": "amplia", "cashButtons": "enorme"}'), null::text, 'todas las opciones de estilo');
select t.eq(pos_style_problem('{"sombra": "si"}'), 'Estilo: campo desconocido sombra', 'campo de estilo desconocido');
-- Textos: largos sin espacios de más y nombres de módulos sin repetir (textsProblem).
select t.eq(pos_texts_problem(jsonb_build_object('headerName', '  ' || repeat('a', 40) || '  ')), null::text, 'se cuenta sin espacios');
select t.eq(pos_texts_problem(jsonb_build_object('ticketNote', repeat('a', 121))), 'Pie del ticket: hasta 120 caracteres', 'largo del pie');
select t.eq(pos_texts_problem(jsonb_build_object('ticketSocial', repeat('a', 61))), 'Redes o WhatsApp en el ticket: hasta 60 caracteres', 'largo de redes');
select t.eq(pos_texts_problem('{"moduleNames": {"vitrina": " caja "}}'), 'Los módulos Caja y Vitrina no pueden llamarse igual', 'repetido con el de fábrica');
select t.eq(pos_texts_problem('{"moduleNames": {"cuentas": "EQUIPO"}}'), 'Los módulos Cuentas y Equipo no pueden llamarse igual', 'sin importar mayúsculas');
select t.eq(pos_texts_problem(jsonb_build_object('moduleNames', jsonb_build_object('caja', repeat('c', 17)))),
            'Nombre del módulo Caja: hasta 16 caracteres', 'largo del nombre de módulo');
select t.eq(pos_texts_problem('{"moduleNames": {"bodega": "X"}}'), 'Módulo desconocido: bodega', 'módulo desconocido');
select t.eq(pos_texts_problem('{"moduleNames": {"caja": "  "}}'), null::text, 'vacío = nombre de fábrica');
select t.eq(pos_logo_path_ok('logo-20261216-1030.png'), true, 'ruta plana del logo');
select t.eq(pos_logo_path_ok('logo.svg'), false, 'sin SVG');
select t.eq(pos_logo_path_ok('a/b.png'), false, 'sin carpetas');
select t.eq((select count(*) from appearance_versions), 0::bigint, 'lo rechazado no deja versiones');

-- ── Sin «configuración» no se cambia la apariencia ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.fails($$select save_appearance('{"colorMode": "oscuro"}')$$, 'No tienes permiso para cambiar la apariencia');
update settings set color_mode = 'oscuro'; -- RLS: 0 filas
select t.fails($$select restore_appearance_version(gen_random_uuid())$$, 'No tienes permiso');
reset role;
select t.eq((select color_mode from settings), 'claro', 'el vendedor no cambia el modo');

-- ── El admin guarda (deja «inicial» y «guardado») ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
select t.fails($$select save_appearance('{"logo": "data:image/png;base64,xx"}')$$, 'Campo desconocido: logo');
select t.fails($$select save_appearance('{"colorMode": "noche"}')$$, 'Modo desconocido');
select t.fails($$select save_appearance('{"logoPath": "../x.png"}')$$, 'Logo: ruta inválida');
select t.fails($$select save_appearance('{"texts": {"moduleNames": {"vitrina": "Caja"}}}')$$, 'Los módulos Caja y Vitrina no pueden llamarse igual');
select t.fails($$select save_appearance('{"colorMode": "oscuro"}', 'inicial')$$, 'Motivo desconocido');
create temp table saved as select save_appearance($j${
  "logoPath": "logo-1.png",
  "theme": {"primary": "#1d4ed8", "accent": "#0ea5e9"},
  "themeDark": {"primary": "#60a5fa"},
  "colorMode": "auto",
  "typography": {"font": "serif", "headingFont": "rounded", "headingWeight": "black", "totalSize": "grande"},
  "style": {"corners": "redondas", "cashButtons": "grande"},
  "texts": {"headerName": "Rosita", "moduleNames": {"vitrina": "Productos"}}
}$j$::jsonb) as a;
select t.eq((select a ->> 'colorMode' from saved), 'auto', 'devuelve la apariencia guardada');
select t.eq((select color_mode || ':' || logo_url || ':' || (texts ->> 'headerName') || ':' || (style ->> 'corners') from settings),
            'auto:logo-1.png:Rosita:redondas', 'quedó guardada');
select t.eq((select string_agg(reason || ':' || created_by_name, ',' order by seq) from appearance_versions),
            'inicial:Admin,guardado:Admin', 'versión inicial y guardada, con quién');
select t.eq((select appearance ->> 'colorMode' || ':' || coalesce(appearance ->> 'logoPath', '-') from appearance_versions where reason = 'inicial'),
            'claro:-', 'la inicial es cómo estaba antes');
select t.eq((select appearance -> 'logoPath' from appearance_versions where reason = 'guardado'), '"logo-1.png"'::jsonb,
            'la versión guarda la ruta del logo, no el dato');
-- Guardar lo mismo no deja versión ni bitácora.
select save_appearance('{"colorMode": "auto", "ticketFooter": "  Vuelva pronto  "}');
select t.eq((select count(*) from appearance_versions), 2::bigint, 'sin cambios no hay versión');
reset role;
select t.eq((select count(*) from activity_log where kind = 'configuracion'
             and detail = 'Cambió: textos, colores, colores oscuros, modo claro u oscuro, tipografía, estilo, logo'), 1::bigint,
            'la bitácora nombra las partes nuevas');

-- ── Importar y volver a una versión ──
set role authenticated;
select save_appearance('{"colorMode": "oscuro"}', 'importada');
create temp table initial_v as select id, created_at from appearance_versions where reason = 'inicial';
select restore_appearance_version((select id from initial_v));
select t.fails($$select restore_appearance_version(gen_random_uuid())$$, 'Esa versión ya no está en el historial (se guardan las últimas 15)');
reset role;
select t.eq((select string_agg(reason, ',' order by seq) from appearance_versions), 'inicial,guardado,importada,restaurada', 'motivos en orden');
select t.eq((select restored_from = (select created_at from initial_v) from appearance_versions where reason = 'restaurada'), true,
            'la restaurada recuerda a qué versión volvió');
select t.eq((select pos_appearance_of(s) = (select appearance from appearance_versions where reason = 'inicial') from settings s), true,
            'volvió a cómo estaba antes');
select t.eq((select count(*) from activity_log where detail = 'Apariencia: importada de un archivo .json · Cambió: modo claro u oscuro'), 1::bigint,
            'la importación queda en la bitácora');
select t.eq((select count(*) from activity_log where detail = 'Apariencia: volvió a la versión del '
               || to_char((select created_at from initial_v) at time zone 'America/Lima', 'DD/MM/YY, HH24:MI')
               || ' · Cambió: textos, colores, colores oscuros, modo claro u oscuro, tipografía, estilo, logo'), 1::bigint,
            'la vuelta queda en la bitácora con la fecha');

-- ── El vendedor no ve el historial ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select count(*) from appearance_versions), 0::bigint, 'el vendedor no ve versiones');
select t.eq((select color_mode from settings), 'claro', 'pero sí lee la configuración');
reset role;

-- ── Logo en Storage: nombre válido y no se borra mientras una versión lo usa ──
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
insert into storage.objects (bucket_id, name) values ('branding', 'logo-1.png');
select t.fails($$insert into storage.objects (bucket_id, name) values ('branding', 'carpeta/logo.png')$$, 'row-level security');
select t.fails($$insert into storage.objects (bucket_id, name) values ('branding', 'logo.svg')$$, 'row-level security');
delete from storage.objects where bucket_id = 'branding' and name = 'logo-1.png'; -- en uso por versiones: 0 filas
reset role;
select t.eq((select count(*) from storage.objects where bucket_id = 'branding' and name = 'logo-1.png'), 1::bigint,
            'un logo que usa una versión no se borra');

-- ── Últimas 15 versiones (un update directo con la política de 0018 también deja versión) ──
set role authenticated;
update settings set style = '{"density": "compacta"}';
do $$ begin
  for i in 1 .. 20 loop perform save_appearance(jsonb_build_object('ticketFooter', 'Gracias ' || i)); end loop;
end $$;
reset role;
select t.eq((select count(*) from appearance_versions), 15::bigint, 'se guardan solo las últimas 15');
select t.eq((select appearance ->> 'ticketFooter' from appearance_versions order by seq desc limit 1), 'Gracias 20', 'la más nueva primero');
select t.eq((select count(*) from appearance_versions where reason = 'inicial'), 0::bigint, 'las más viejas se van');
select t.eq((select count(*) from activity_log where detail = 'Cambió: estilo'), 1::bigint, 'el update directo queda en la bitácora');
set role authenticated;
select t.fails($$select restore_appearance_version((select id from initial_v))$$, 'ya no está en el historial');
delete from storage.objects where bucket_id = 'branding' and name = 'logo-1.png'; -- ya nadie lo usa
reset role;
select t.eq((select count(*) from storage.objects where bucket_id = 'branding' and name = 'logo-1.png'), 0::bigint,
            'sin versiones que lo usen, se borra');

-- ── Íconos de la app (bucket público app-icons) ──
select t.eq((select public::text || ':' || file_size_limit || ':' || array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'app-icons'),
            'true:262144:image/png', 'bucket público, solo PNG');
set role authenticated;
insert into storage.objects (bucket_id, name) values ('app-icons', 'icon-192.png'), ('app-icons', 'icon-512.png');
select t.fails($$insert into storage.objects (bucket_id, name) values ('app-icons', 'icon-64.png')$$, 'row-level security');
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d3', false);
set role authenticated;
select t.eq((select count(*) from storage.objects where bucket_id = 'app-icons'), 2::bigint, 'el personal ve los íconos');
select t.fails($$insert into storage.objects (bucket_id, name) values ('app-icons', 'icon-192.png')$$, 'row-level security');
delete from storage.objects where bucket_id = 'app-icons'; -- RLS: 0 filas
reset role;
select t.eq((select count(*) from storage.objects where bucket_id = 'app-icons'), 2::bigint, 'el vendedor no borra íconos');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
set role authenticated;
delete from storage.objects where bucket_id = 'app-icons';
reset role;
select t.eq((select count(*) from storage.objects where bucket_id = 'app-icons'), 0::bigint, 'configuración borra íconos');

-- ── Se deja la configuración como estaba para lo que venga después ──
update settings st set theme = b.theme, theme_dark = b.theme_dark, color_mode = b.color_mode, typography = b.typography,
  style = b.style, texts = b.texts, logo_url = b.logo_url, ticket_footer = b.ticket_footer from before_settings b;

\echo 'TODAS LAS PRUEBAS SQL PASARON'
