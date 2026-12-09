-- Ejecutar una sola vez en Supabase > SQL Editor
create table perfiles(id uuid primary key references auth.users on delete cascade, nombre text not null,
  rol text not null check (rol in ('admin','recepcion','tecnico','validador')));
create table pacientes(id bigint generated always as identity primary key, dni text unique not null check (dni ~ '^[0-9]{8}$'),
  nombre text not null, nacimiento date, sexo text check (sexo in ('F','M')));
create table examenes(id int generated always as identity primary key, nombre text not null, unidad text, ref_min numeric, ref_max numeric);
create table ordenes(id bigint generated always as identity primary key,
  codigo text unique not null default 'ORD-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  clave text not null default upper(substr(replace(gen_random_uuid()::text,'-',''),1,10)),
  paciente_id bigint not null references pacientes, medico text not null,
  estado text not null default 'registrada' check (estado in ('registrada','muestra_tomada','en_proceso','por_validar','validada','entregada')),
  muestra text, creado timestamptz not null default now());
create table resultados(id bigint generated always as identity primary key, orden_id bigint not null references ordenes on delete cascade,
  examen_id int not null references examenes, valor numeric, unique(orden_id,examen_id));
create table historial(id bigint generated always as identity primary key, orden_id bigint not null references ordenes on delete cascade,
  accion text not null, usuario uuid, fecha timestamptz not null default now());

-- Rangos de ejemplo: deben ser revisados por el laboratorio
insert into examenes(nombre,unidad,ref_min,ref_max) values
('Glucosa en ayunas','mg/dL',70,100),('Colesterol total','mg/dL',0,200),('Triglicéridos','mg/dL',0,150),
('Hemoglobina','g/dL',12,17.5),('Leucocitos','/µL',4500,11000),('Creatinina','mg/dL',0.6,1.3);

create function mi_rol() returns text language sql stable security definer set search_path=public as
$$ select coalesce((select rol from perfiles where id=auth.uid()),'') $$;

-- RLS: el personal solo lee; toda escritura pasa por las funciones
do $$ declare t text; begin
  foreach t in array array['perfiles','pacientes','examenes','ordenes','resultados','historial'] loop
    execute format('alter table %I enable row level security',t);
    execute format('create policy personal_lee on %I for select to authenticated using (mi_rol()<>'''')',t);
  end loop;
end $$;

create function crear_orden(p_dni text,p_nombre text,p_nacimiento date,p_sexo text,p_medico text,p_examenes int[])
returns text language plpgsql security definer set search_path=public as $$
declare pid bigint; o ordenes;
begin
  if mi_rol() not in ('admin','recepcion') then raise exception 'Sin permiso'; end if;
  if coalesce(cardinality(p_examenes),0)=0 then raise exception 'Elige al menos un examen'; end if;
  insert into pacientes(dni,nombre,nacimiento,sexo) values(p_dni,p_nombre,p_nacimiento,p_sexo)
    on conflict(dni) do nothing;
  select id into pid from pacientes where dni=p_dni;
  insert into ordenes(paciente_id,medico) values(pid,p_medico) returning * into o;
  insert into resultados(orden_id,examen_id) select o.id, unnest(p_examenes);
  insert into historial(orden_id,accion,usuario) values(o.id,'registrada',auth.uid());
  return o.codigo;
end $$;

create function avanzar_orden(p_orden bigint,p_accion text,p_datos jsonb default '{}')
returns void language plpgsql security definer set search_path=public as $$
declare actual text; nuevo text; r text := mi_rol();
begin
  select estado into actual from ordenes where id=p_orden for update;
  if p_accion='muestra' and actual='registrada' and r in ('admin','recepcion','tecnico') then
    nuevo:='muestra_tomada'; update ordenes set muestra=p_datos->>'tipo' where id=p_orden;
  elsif p_accion='procesar' and actual='muestra_tomada' and r in ('admin','tecnico') then nuevo:='en_proceso';
  elsif p_accion='resultados' and actual='en_proceso' and r in ('admin','tecnico') then
    nuevo:='por_validar';
    update resultados set valor=(p_datos->>examen_id::text)::numeric where orden_id=p_orden;
    if exists(select 1 from resultados where orden_id=p_orden and valor is null) then raise exception 'Faltan resultados'; end if;
  elsif p_accion='validar' and actual='por_validar' and r in ('admin','validador') then nuevo:='validada';
  elsif p_accion='observar' and actual='por_validar' and r in ('admin','validador') then nuevo:='en_proceso';
  else raise exception 'Acción no permitida para tu rol o el estado de la orden';
  end if;
  update ordenes set estado=nuevo where id=p_orden;
  insert into historial(orden_id,accion,usuario) values(p_orden,p_accion,auth.uid());
end $$;

-- Portal del paciente: exige código, DNI y clave; solo resultados validados
create function consultar_resultado(p_codigo text,p_dni text,p_clave text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare o ordenes; p pacientes;
begin
  select * into o from ordenes where codigo=upper(trim(p_codigo)) and clave=upper(trim(p_clave))
    and estado in ('validada','entregada');
  if not found then return null; end if;
  select * into p from pacientes where id=o.paciente_id and dni=trim(p_dni);
  if not found then return null; end if;
  update ordenes set estado='entregada' where id=o.id;
  insert into historial(orden_id,accion) values(o.id,'consulta_paciente');
  return jsonb_build_object('codigo',o.codigo,'paciente',p.nombre,'medico',o.medico,'items',
    (select jsonb_agg(jsonb_build_object('nombre',e.nombre,'valor',x.valor,'unidad',e.unidad,'ref_min',e.ref_min,'ref_max',e.ref_max))
     from resultados x join examenes e on e.id=x.examen_id where x.orden_id=o.id));
end $$;

revoke execute on function crear_orden, avanzar_orden from public, anon;
grant execute on function crear_orden, avanzar_orden to authenticated;
grant execute on function consultar_resultado to anon, authenticated;
