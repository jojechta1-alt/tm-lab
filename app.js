const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
let rol = '', ordenes = [];

function aviso(texto, tipo = 'danger') {
  $('aviso').className = `alert alert-${tipo}`;
  $('aviso').textContent = texto;
}
function ver(id) {
  ['portal', 'login', 'panel'].forEach(s => $(s).classList.toggle('d-none', s !== id));
  $('aviso').className = 'alert d-none';
}
async function pedir(consulta) {
  const { data, error } = await consulta;
  if (error) { aviso(error.message); throw error; }
  return data;
}
const fuera = i => i.valor !== null && (i.valor < i.ref_min || i.valor > i.ref_max);

async function entrar() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) return;
  const p = await pedir(db.from('perfiles').select('*').eq('id', session.user.id).maybeSingle());
  if (!p) return aviso('Tu usuario aún no tiene un rol asignado.');
  rol = p.rol;
  ver('panel');
  $('salir').classList.remove('d-none');
  $('quien').textContent = `${p.nombre} (${rol})`;
  $('nueva').classList.toggle('d-none', !['admin', 'recepcion'].includes(rol));
  const ex = await pedir(db.from('examenes').select('*').order('nombre'));
  $('listaExamenes').innerHTML = ex.map(e => `<label class="form-check form-check-inline">
    <input class="form-check-input" type="checkbox" name="ex" value="${e.id}"> ${esc(e.nombre)}</label>`).join('');
  await cargar();
}

async function cargar() {
  ordenes = await pedir(db.from('ordenes')
    .select('*, pacientes(dni,nombre), resultados(examen_id,valor,examenes(*)), historial(accion,fecha)')
    .order('creado', { ascending: false }).limit(100));
  pintar();
}

function acciones(o) {
  const puede = (...r) => rol === 'admin' || r.includes(rol);
  const btn = (a, t, c = 'primary') => `<button class="btn btn-${c} btn-sm me-1" data-accion="${a}" data-id="${o.id}">${t}</button>`;
  if (o.estado === 'registrada' && puede('recepcion', 'tecnico'))
    return `<select id="tipo${o.id}" class="form-select form-select-sm d-inline-block w-auto me-1" aria-label="Tipo de muestra"><option>Sangre</option><option>Suero</option><option>Orina</option></select>` + btn('muestra', 'Registrar muestra');
  if (o.estado === 'muestra_tomada' && puede('tecnico')) return btn('procesar', 'Iniciar análisis');
  if (o.estado === 'en_proceso' && puede('tecnico')) return btn('resultados', 'Enviar a validación');
  if (o.estado === 'por_validar' && puede('validador')) return btn('validar', 'Validar resultados', 'success') + btn('observar', 'Devolver a análisis', 'warning');
  return '';
}

function pintar() {
  const q = $('buscar').value.toLowerCase(), f = $('filtro').value;
  const lista = ordenes.filter(o => (!f || o.estado === f) &&
    `${o.codigo} ${o.pacientes.dni} ${o.pacientes.nombre}`.toLowerCase().includes(q));
  $('ordenes').innerHTML = lista.map(o => {
    const editar = o.estado === 'en_proceso' && ['admin', 'tecnico'].includes(rol);
    const filas = o.resultados.map(r => {
      const e = r.examenes, alerta = fuera({ ...e, valor: r.valor });
      return `<tr class="${alerta ? 'table-warning' : ''}"><td>${esc(e.nombre)}</td><td>${editar
        ? `<input type="number" step="any" class="form-control form-control-sm" data-o="${o.id}" data-ex="${r.examen_id}" value="${r.valor ?? ''}" aria-label="${esc(e.nombre)}">`
        : esc(r.valor ?? 'Pendiente')} ${alerta ? '(fuera de rango)' : ''}</td><td>${e.ref_min} a ${e.ref_max} ${esc(e.unidad)}</td></tr>`;
    }).join('');
    const pasos = [...o.historial].sort((a, b) => a.fecha.localeCompare(b.fecha))
      .map(h => `${esc(h.accion)}: ${new Date(h.fecha).toLocaleString('es-PE')}`).join('<br>');
    return `<article class="bg-white border rounded p-3 mb-2 tubo ${esc(o.muestra)}">
      <div class="d-flex justify-content-between flex-wrap"><strong>${esc(o.codigo)}, ${esc(o.pacientes.nombre)}</strong>
      <span class="badge text-bg-secondary">${o.estado.replace('_', ' ')}</span></div>
      <div class="small text-secondary mb-2">DNI ${esc(o.pacientes.dni)}. Médico: ${esc(o.medico)}. Muestra: ${esc(o.muestra || 'sin tomar')}.
      ${['admin', 'recepcion'].includes(rol) ? `Clave del paciente: <b>${esc(o.clave)}</b>` : ''}</div>
      <div class="table-responsive"><table class="table table-sm"><tbody>${filas}</tbody></table></div>
      ${acciones(o)}<details class="small mt-2"><summary>Trazabilidad</summary>${pasos}</details></article>`;
  }).join('') || '<p>No hay órdenes que mostrar.</p>';
}

document.querySelectorAll('[data-ver]').forEach(b => b.onclick = () => {
  if (b.dataset.ver === 'login' && rol) return ver('panel');
  ver(b.dataset.ver);
});
$('buscar').oninput = $('filtro').onchange = pintar;
$('salir').onclick = async () => { await db.auth.signOut(); location.reload(); };

$('fLogin').onsubmit = async e => {
  e.preventDefault();
  await pedir(db.auth.signInWithPassword(Object.fromEntries(new FormData(e.target))));
  e.target.reset();
  await entrar();
};

$('fOrden').onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  const codigo = await pedir(db.rpc('crear_orden', {
    p_dni: f.get('dni'), p_nombre: f.get('nombre'), p_nacimiento: f.get('nacimiento'),
    p_sexo: f.get('sexo'), p_medico: f.get('medico'), p_examenes: f.getAll('ex').map(Number)
  }));
  e.target.reset();
  await cargar();
  aviso(`Orden ${codigo} registrada. Entrega al paciente su código y clave.`, 'success');
};

$('ordenes').onclick = async e => {
  const { accion, id } = e.target.dataset;
  if (!accion) return;
  if (accion === 'validar' && !confirm('¿Validar y liberar estos resultados?')) return;
  let datos = {};
  if (accion === 'muestra') datos = { tipo: $('tipo' + id).value };
  if (accion === 'resultados')
    document.querySelectorAll(`input[data-o="${id}"]`).forEach(i => datos[i.dataset.ex] = i.value || null);
  e.target.disabled = true;
  try {
    await pedir(db.rpc('avanzar_orden', { p_orden: Number(id), p_accion: accion, p_datos: datos }));
    await cargar();
  } finally { e.target.disabled = false; }
};

$('fPortal').onsubmit = async e => {
  e.preventDefault();
  $('informe').innerHTML = '';
  $('aviso').className = 'alert d-none';
  const f = Object.fromEntries(new FormData(e.target));
  const r = await pedir(db.rpc('consultar_resultado', { p_codigo: f.codigo, p_dni: f.dni, p_clave: f.clave }));
  if (!r) return aviso('Datos incorrectos o resultados aún no validados.', 'warning');
  $('informe').innerHTML = `<div class="bg-white border rounded p-3"><h3 class="h6">${esc(r.codigo)}, ${esc(r.paciente)}</h3>
    <p>Médico: ${esc(r.medico)}</p><div class="table-responsive"><table class="table"><thead><tr><th>Examen</th><th>Resultado</th><th>Referencia</th></tr></thead><tbody>
    ${r.items.map(i => `<tr class="${fuera(i) ? 'table-warning' : ''}"><td>${esc(i.nombre)}</td><td>${i.valor} ${esc(i.unidad)} ${fuera(i) ? '(fuera de rango)' : ''}</td><td>${i.ref_min} a ${i.ref_max}</td></tr>`).join('')}
    </tbody></table></div><button class="btn btn-outline-primary" onclick="print()">Imprimir o guardar PDF</button></div>`;
};

entrar();
