/* MV Bichota Admin — Supabase Auth + CRUD sobre el esquema existente */
(function(){
'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const isLogin=location.pathname.endsWith('admin-login.html');
let sb=null,user=null,products=[],categories=[],banners=[],orders=[],calendarOrders=[],settings=[];
let calendarCursor=new Date(),selectedCalendarDate=localDateKey(new Date());
const selectedBannerIds=new Set();
// Se habilita únicamente después de aplicar y validar las migraciones de inventario en Supabase.
const INVENTORY_RPC_ENABLED=false;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=v=>'$'+Number(v||0).toFixed(2);
function categorySlug(name){return String(name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')||'categoria'}
function uniqueCategorySlug(name,currentId=''){const base=categorySlug(name);let slug=base,n=2;while(categories.some(c=>c.id!==currentId&&c.slug===slug)){slug=base+'-'+n++;}return slug;}
function toast(msg,error=false){const el=$('#toast');if(!el)return;el.textContent=msg;el.className='toast show'+(error?' error':'');setTimeout(()=>el.className='toast',3200)}
function fail(e){console.error(e);toast(e.message||'Ocurrió un error. Inténtalo de nuevo.',true)}
function client(){if(typeof window.MV_getSupabaseClient!=='function')throw Error('No se pudo inicializar Supabase. Revisa js/supabase-config.js');return window.MV_getSupabaseClient()}
async function adminProfile(){const {data:{session},error}=await sb.auth.getSession();if(error)throw error;if(!session)return null;const {data,error:e}=await sb.from('profiles').select('id,full_name,is_admin').eq('id',session.user.id).maybeSingle();if(e)throw e;if(!data?.is_admin){await sb.auth.signOut();throw Error('Tu cuenta no tiene permisos de administrador.');}user=session.user;return data}
function showAdminMfaStep(mode,details={}){
 const form=$('#loginForm'),forgot=$('#forgotPassword'),message=$('#loginMessage');
 let panel=$('#adminMfaStep');
 if(!panel){panel=document.createElement('section');panel.id='adminMfaStep';panel.className='admin-mfa-step';form.insertAdjacentElement('afterend',panel);}
 form.hidden=true;forgot.hidden=true;message.textContent='';
 const enrolling=mode==='enroll',resuming=mode==='resume';
 panel.innerHTML='<p class="eyebrow">VERIFICACIÓN DE SEGURIDAD</p><h2>'+(enrolling?'Configura tu autenticador':resuming?'Completa la activación del autenticador':'Confirma tu identidad')+'</h2><p class="muted">'+(enrolling?'Escanea el código QR con una aplicación autenticadora, como Google Authenticator, Microsoft Authenticator o 1Password.':'Abre tu aplicación autenticadora e introduce el código de seis dígitos.')+'</p>'+(enrolling?'<img class="admin-mfa-qr" alt="Código QR para configurar el autenticador"><p class="admin-mfa-secret-label">Clave de configuración manual</p><code class="admin-mfa-secret"></code>':'')+'<form id="adminMfaForm"><label for="adminMfaCode">Código de verificación</label><input id="adminMfaCode" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" minlength="6" required placeholder="000000"><button class="btn primary full" type="submit">'+(enrolling?'Verificar y activar MFA':resuming?'Verificar y activar MFA':'Verificar y entrar')+'</button></form><p id="adminMfaMessage" class="notice" role="status"></p><button type="button" id="adminMfaCancel" class="text-button">Volver al inicio de sesión</button>';
 if(enrolling){panel.querySelector('.admin-mfa-qr').src=details.qrCode;panel.querySelector('.admin-mfa-secret').textContent=details.secret;}
 panel.querySelector('#adminMfaCancel').onclick=async()=>{await sb.auth.signOut();location.reload();};
 panel.querySelector('#adminMfaForm').onsubmit=async e=>{
  e.preventDefault();const button=e.currentTarget.querySelector('button[type=submit]'),code=panel.querySelector('#adminMfaCode').value.trim(),status=panel.querySelector('#adminMfaMessage');
  button.disabled=true;status.textContent='Verificando código…';
  try{const {error}=await sb.auth.mfa.challengeAndVerify({factorId:details.factorId,code});if(error)throw error;location.replace('admin.html');}
  catch(error){status.textContent=error.message||'No se pudo verificar el código. Comprueba la hora del dispositivo e inténtalo de nuevo.';panel.querySelector('#adminMfaCode').value='';panel.querySelector('#adminMfaCode').focus();}
  finally{button.disabled=false;}
 };
 panel.hidden=false;panel.querySelector('#adminMfaCode').focus();
}
async function ensureAdminMfa(){
 const {data:assurance,error:assuranceError}=await sb.auth.mfa.getAuthenticatorAssuranceLevel();if(assuranceError)throw assuranceError;
 if(assurance?.currentLevel==='aal2')return true;
 const {data:factors,error}=await sb.auth.mfa.listFactors();if(error)throw error;
 const totp=factors?.totp||[];
 const verified=totp.filter(f=>f.status==='verified');
 if(verified.length){showAdminMfaStep('verify',{factorId:verified[0].id});return false;}
 // Reutiliza un enrolamiento pendiente: Supabase no permite registrar otro factor con el mismo nombre.
 const pending=totp.filter(f=>f.status==='unverified');
 if(pending.length){
  const existing=pending.find(f=>f.friendly_name==='MV Bichota - Administrador')||pending[0];
  showAdminMfaStep('resume',{factorId:existing.id});return false;
 }
 const {data:enrollment,error:enrollError}=await sb.auth.mfa.enroll({factorType:'totp',friendlyName:'MV Bichota - Administrador'});if(enrollError)throw enrollError;
 showAdminMfaStep('enroll',{factorId:enrollment.id,qrCode:enrollment.totp.qr_code,secret:enrollment.totp.secret});return false;
}
async function loginInit(){const form=$('#loginForm');const {data:{session}}=await sb.auth.getSession();if(session){try{await adminProfile();if(await ensureAdminMfa())location.replace('admin.html');return}catch(e){$('#loginMessage').textContent=e.message}}
$('#togglePassword').onclick=()=>{const p=$('#password');p.type=p.type==='password'?'text':'password';$('#togglePassword').textContent=p.type==='password'?'Mostrar':'Ocultar'};
form.onsubmit=async e=>{e.preventDefault();const b=form.querySelector('button[type=submit]');b.disabled=true;b.textContent='Verificando…';$('#loginMessage').textContent='';try{const {error}=await sb.auth.signInWithPassword({email:$('#email').value.trim(),password:$('#password').value});if(error)throw error;await adminProfile();await ensureAdminMfa()}catch(err){$('#loginMessage').textContent=err.message;await sb.auth.signOut().catch(()=>{})}finally{b.disabled=false;b.textContent='Iniciar sesión'}};
$('#forgotPassword').onclick=async()=>{const email=$('#email').value.trim();if(!email){$('#loginMessage').textContent='Escribe tu correo electrónico primero.';return}try{const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:new URL('admin-login.html',location.href).href});if(error)throw error;$('#loginMessage').textContent='Si el correo está registrado, recibirás instrucciones para restablecer la contraseña.'}catch(e){$('#loginMessage').textContent=e.message}}
}
async function loadAll(){
 const tasks=await Promise.all([
  sb.from('products').select('id,name,slug,description,unit,units_per_sale,price,sale_price,stock,active,featured,allow_in_combo,category_id,image_url,sort_order,combo_order').order('sort_order'),
  sb.from('categories').select('*').order('sort_order'),
  sb.from('banners').select('*').order('sort_order'),
  sb.from('orders').select('*').order('created_at',{ascending:false}).limit(100),
  sb.from('store_settings').select('*').order('setting_key')
 ]);
 if(tasks[0].error && /units_per_sale|column .* does not exist|schema cache/i.test(tasks[0].error.message||'')){
  // Backward compatibility while the additive Supabase migration is pending.
  tasks[0]=await sb.from('products').select('id,name,slug,description,unit,price,sale_price,stock,active,featured,allow_in_combo,category_id,image_url,sort_order,combo_order').order('sort_order');
 }
 for(const task of tasks)if(task.error)throw task.error;
 [products,categories,banners,orders,settings]=tasks.map(task=>task.data||[]);
 const allCalendarOrders=[];
 for(let from=0;;from+=500){
  const {data,error}=await sb.from('orders').select('id,order_number,customer_name,phone,total,status,notes').order('created_at',{ascending:false}).range(from,from+499);
  if(error)throw error;
  allCalendarOrders.push(...(data||[]));
  if(!data||data.length<500)break;
 }
 calendarOrders=allCalendarOrders;
}
function stat(label,value,note,view=''){const tag=view?'button':'article',attrs=view?' type="button" data-go="'+view+'" aria-label="Abrir '+label+'"':'';return '<'+tag+' class="stat-card '+(view?'stat-card-link':'')+'"'+attrs+'><span class="stat-icon" aria-hidden="true">'+({Productos:'▦','Productos activos':'✓','Poco inventario':'⚠',Agotados:'▣'}[label]||'✦')+'</span><small>'+label+'</small><strong>'+value+'</strong><span>'+note+'</span>'+(view?'<span class="stat-link-hint">Ver catálogo →</span>':'')+'</'+tag+'>'}
function dashboard(){
 const active=products.filter(x=>x.active).length;
 const out=products.filter(x=>Number(x.stock||0)<=0).length;
 const low=products.filter(x=>Number(x.stock||0)>0&&Number(x.stock||0)<=5).length;
 const categoryRows=categories.map(c=>({name:c.name,count:products.filter(p=>String(p.category_id||'')===String(c.id)).length})).filter(c=>c.count>0).sort((a,b)=>b.count-a.count);
 const maxCategory=Math.max(1,...categoryRows.map(x=>x.count));
 const stockTotal=products.reduce((sum,p)=>sum+Math.max(0,Number(p.stock)||0),0);
 const stockAvailable=products.filter(p=>Number(p.stock||0)>0).length;
 const stockPercent=products.length?Math.round(stockAvailable/products.length*100):0;
 $('#view').innerHTML='<div class="dashboard-welcome"><div><p class="eyebrow">RESUMEN GENERAL</p><h2>¡Bienvenido al panel de MV Bichota!</h2><p>Este es el estado actual de tu tienda.</p></div><span class="dashboard-date">Panel de administración</span></div>'+
 '<div class="stats-grid">'+stat('Productos',products.length,'En todo el catálogo','products')+stat('Productos activos',active,'Visibles para los clientes')+stat('Poco inventario',low,'Entre 1 y 5 unidades')+stat('Agotados',out,'Sin existencias')+'</div>'+
 '<div class="dashboard-panels"><section class="panel dashboard-panel"><div class="panel-heading"><div><h2>Inventario por categoría</h2><p class="muted">Cantidad de productos registrados</p></div><span class="panel-symbol">▤</span></div>'+
 (categoryRows.length?'<div class="category-bars">'+categoryRows.map(c=>'<div class="category-bar-row"><div><b>'+esc(c.name)+'</b><span>'+c.count+' producto'+(c.count===1?'':'s')+'</span></div><div class="category-track"><i style="width:'+Math.round(c.count/maxCategory*100)+'%"></i></div></div>').join('')+'</div>':'<p class="empty">Todavía no hay categorías con productos.</p>')+
 '</section><section class="panel dashboard-panel"><div class="panel-heading"><div><h2>Estado del inventario</h2><p class="muted">Resumen de existencias</p></div><span class="panel-symbol">◉</span></div>'+
 '<div class="inventory-total"><strong>'+stockTotal.toLocaleString('es')+'</strong><span>unidades en stock</span></div><div class="inventory-meter"><i style="width:'+stockPercent+'%"></i></div>'+
 '<div class="inventory-legend"><span><i class="legend-dot available"></i>Con existencias <b>'+stockAvailable+'</b></span><span><i class="legend-dot empty"></i>Agotados <b>'+out+'</b></span><span><i class="legend-dot hidden"></i>Ocultos <b>'+(products.length-active)+'</b></span></div>'+
 '<button class="btn ghost dashboard-action" data-go="products">Gestionar inventario →</button></section></div>'+
 '<div class="section-head dashboard-section-head"><div><h2>Pedidos recientes</h2><p class="muted">Últimos pedidos recibidos</p></div><button class="btn ghost" data-go="orders">Ver todos los pedidos →</button></div>'+
 '<div class="table-wrap">'+(orders.length?orderTable(orders.slice(0,5)):'<p class="empty">Todavía no hay pedidos registrados.</p>')+'</div>'+
 '<div class="dashboard-footnote"><span>✦</span> '+categoryRows.length+' categorías con productos · '+products.filter(x=>x.featured).length+' productos destacados · '+banners.filter(x=>x.active).length+' banners activos</div>';
}
function toolbar(placeholder,filter=''){return '<div class="toolbar"><input id="searchRows" type="search" placeholder="'+placeholder+'">'+filter+'<button class="btn primary" id="addNew">＋ Añadir</button></div>'}
function productTable(rows){return '<table class="data-table"><thead><tr><th>PRODUCTO</th><th>PRECIO</th><th>STOCK</th><th>ESTADO</th><th>DESTACADO</th><th>ACCIONES</th></tr></thead><tbody>'+rows.map(p=>'<tr class="product-row" data-row-edit="product" data-id="'+p.id+'" data-category="'+esc(p.category_id||'')+'" data-search="'+esc((p.name+' '+p.slug+' '+(p.unit||'')+' '+(p.description||'')+' '+(categories.find(x=>x.id===p.category_id)?.name||'')).toLocaleLowerCase())+'"><td><div class="product-cell"><img src="'+esc(p.image_url||'')+'" onerror="this.style.visibility=\'hidden\'" alt=""><span><b>'+esc(p.name)+'</b><br><small class="muted">'+esc(p.unit||'unidad')+(Number(p.units_per_sale||1)>1?' · '+Number(p.units_per_sale)+' unidades':'')+'</small></span></div></td><td>'+money(p.sale_price??p.price)+'</td><td>'+Number(p.stock||0)+'</td><td><span class="pill '+(p.active?'good':'bad')+'">'+(p.active?'Activo':'Oculto')+'</span></td><td>'+(p.featured?'Sí':'No')+'</td><td><div class="actions"><button class="small-btn" data-edit="product" data-id="'+p.id+'">Editar</button><button class="small-btn" data-toggle="product" data-id="'+p.id+'">'+(p.active?'Ocultar':'Activar')+'</button><button class="small-btn danger" data-delete="product" data-id="'+p.id+'">Eliminar</button></div></td></tr>').join('')+'</tbody></table>'}
function applyRowFilters(){
 const search=$('#searchRows');
 const query=(search?.value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
 const category=$('#productCategoryTabs [data-product-category].is-active')?.dataset.productCategory||'';
 const rows=$$('#rows [data-search]');
 let visible=0;
 rows.forEach(row=>{
  const haystack=(row.dataset.search||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const matchesText=!query||haystack.includes(query);
  const matchesCategory=!category||row.dataset.category===category;
  const show=matchesText&&matchesCategory;
  row.style.display=show?'':'none';
  row.hidden=!show;
  if(show)visible++;
 });
 let empty=$('#rows .search-empty');
 if(!visible){
  if(!empty){empty=document.createElement('p');empty.className='empty search-empty';empty.textContent='No se encontraron productos con esos criterios.';$('#rows')?.appendChild(empty);}
  empty.hidden=false;
 }else if(empty){empty.hidden=true;}
}
function categoryTable(rows){
 const byId=new Map(rows.map(c=>[String(c.id),c]));
 const depthOf=c=>{let depth=0,parent=c.parent_id,seen=new Set([String(c.id)]);while(parent&&byId.has(String(parent))&&!seen.has(String(parent))){seen.add(String(parent));depth++;parent=byId.get(String(parent)).parent_id;}return depth;};
 return '<table class="data-table"><thead><tr><th>NOMBRE DE LA CATEGORÍA</th><th>PRODUCTOS</th><th>VISIBILIDAD</th><th>ACCIONES</th></tr></thead><tbody>'+rows.slice().sort((a,b)=>depthOf(a)-depthOf(b)||Number(a.sort_order||0)-Number(b.sort_order||0)).map(c=>{const parent=byId.get(String(c.parent_id));return '<tr data-search="'+esc((c.name+' '+c.slug+' '+(parent?.name||'')).toLowerCase())+'"><td><div class="product-cell">'+(c.image_url?'<img src="'+esc(c.image_url)+'" alt="Imagen de '+esc(c.name)+'">':'<span class="category-image-placeholder" aria-hidden="true">▧</span>')+'<span><b>'+('　'.repeat(depthOf(c)))+esc(c.icon||'')+' '+esc(c.name)+'</b><br><small class="muted">'+(parent?'Subcategoría de '+esc(parent.name):'Categoría principal')+' · '+esc(c.slug)+'</small></span></div></td><td>'+products.filter(p=>p.category_id===c.id).length+'</td><td><span class="pill '+(c.active?'good':'bad')+'">'+(c.active?'Visible':'Oculta')+'</span></td><td><div class="actions"><button class="small-btn" data-edit="category" data-id="'+c.id+'">Editar imagen / datos</button><button class="small-btn danger" data-delete="category" data-id="'+c.id+'">Eliminar</button></div></td></tr>';}).join('')+'</tbody></table>'
}
function bannerTable(rows){return '<table class="data-table"><thead><tr><th><input type="checkbox" aria-label="Seleccionar todos los banners" data-select-all-banners></th><th>BANNER</th><th>ORDEN</th><th>ESTADO</th><th>ACCIONES</th></tr></thead><tbody>'+rows.map(b=>'<tr data-search="'+esc((b.title||'').toLowerCase())+'"><td><input type="checkbox" aria-label="Seleccionar banner" data-select-banner="'+b.id+'" '+(selectedBannerIds.has(String(b.id))?'checked':'')+'></td><td><div class="product-cell"><img src="'+esc(b.image_url||'')+'" alt=""><span><b>'+esc(b.title||'Sin título')+'</b><br><small class="muted">'+esc(b.subtitle||'')+'</small></span></div></td><td>'+b.sort_order+'</td><td><span class="pill '+(b.active?'good':'bad')+'">'+(b.active?'Activo':'Oculto')+'</span></td><td><div class="actions"><button class="small-btn" data-edit="banner" data-id="'+b.id+'">Editar</button><button class="small-btn danger" data-delete="banner" data-id="'+b.id+'">Eliminar</button></div></td></tr>').join('')+'</tbody></table>'}
function localDateKey(date){const y=date.getFullYear(),m=String(date.getMonth()+1).padStart(2,'0'),d=String(date.getDate()).padStart(2,'0');return y+'-'+m+'-'+d}
function orderDeliveryData(order){
 const notes=String(order.notes||'');
 const dateMatch=notes.match(/Fecha de entrega\s*:\s*(\d{4}-\d{2}-\d{2})/i);
 const timeMatch=notes.match(/Horario\s*:\s*([^\r\n]+)/i);
 const date=dateMatch?.[1]||'';
 const validDate=date&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&!Number.isNaN(new Date(date+'T12:00:00').getTime());
 return {date:validDate?date:'',time:(timeMatch?.[1]||'').trim().replace(/^(No especificado|—)$/i,'')};
}
function calendarView(){
 const year=calendarCursor.getFullYear(),month=calendarCursor.getMonth();
 const first=new Date(year,month,1),days=new Date(year,month+1,0).getDate();
 const offset=(first.getDay()+6)%7,monthLabel=first.toLocaleDateString('es-ES',{month:'long',year:'numeric'});
 const scheduled=calendarOrders.map(order=>({order,...orderDeliveryData(order)})).filter(x=>x.date);
 const counts=new Map();scheduled.forEach(x=>counts.set(x.date,(counts.get(x.date)||0)+1));
 const cells=Array.from({length:offset+days},(_,i)=>{
  if(i<offset)return '<span class="order-calendar-empty" aria-hidden="true"></span>';
  const day=i-offset+1,key=localDateKey(new Date(year,month,day)),count=counts.get(key)||0;
  const active=key===selectedCalendarDate,today=key===localDateKey(new Date());
  return '<button type="button" class="order-calendar-day'+(active?' is-selected':'')+(today?' is-today':'')+(count?' has-orders':'')+'" data-calendar-date="'+key+'" aria-pressed="'+active+'" aria-label="'+day+' '+monthLabel+(count?', '+count+' pedidos':'')+'"><span>'+day+'</span>'+(count?'<small>'+count+' pedido'+(count===1?'':'s')+'</small>':'')+'</button>';
 }).join('');
 const selected=scheduled.filter(x=>x.date===selectedCalendarDate).sort((a,b)=>(a.time||'').localeCompare(b.time||'')||String(a.order.order_number).localeCompare(String(b.order.order_number)));
 const selectedDate=new Date(selectedCalendarDate+'T12:00:00');
 const cards=selected.map(({order,time})=>'<article class="order-calendar-card"><div class="order-calendar-card-main"><div class="order-calendar-card-title"><strong>Pedido #'+esc(order.order_number)+'</strong><span class="pill order-status order-status-'+esc(order.status||'pending')+'">'+esc(orderStatusLabel(order.status))+'</span></div><b>'+esc(order.customer_name||'Cliente sin nombre')+'</b><small>'+esc(order.phone||'Sin teléfono')+'</small><small class="order-calendar-time">'+(time?'Horario: '+esc(time):'Horario no especificado')+'</small></div><div class="order-calendar-card-side"><strong>'+money(order.total)+'</strong><button type="button" class="small-btn" data-view-order="'+esc(order.id)+'">Ver pedido</button></div></article>').join('');
 $('#view').innerHTML='<div class="section-head"><div><h2>Calendario de entregas</h2><p class="muted">Consulta los pedidos según la fecha de entrega que eligió cada cliente.</p></div><button type="button" class="btn ghost" data-calendar-today>Hoy</button></div><section class="panel order-calendar-panel"><div class="order-calendar-toolbar"><button type="button" class="small-btn" data-calendar-shift="-1" aria-label="Mes anterior">‹</button><h3>'+esc(monthLabel.charAt(0).toLocaleUpperCase('es-ES')+monthLabel.slice(1))+'</h3><button type="button" class="small-btn" data-calendar-shift="1" aria-label="Mes siguiente">›</button></div><div class="order-calendar-weekdays">'+['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(x=>'<span>'+x+'</span>').join('')+'</div><div class="order-calendar-grid">'+cells+'</div><div class="order-calendar-legend"><span><i></i> Día con pedidos programados</span><span>Selecciona un día para ver sus pedidos</span></div></section><section class="order-calendar-results"><div class="order-calendar-results-heading"><div><p class="eyebrow">AGENDA DEL DÍA</p><h3>'+esc(selectedDate.toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'}))+'</h3></div><span class="order-calendar-count">'+selected.length+' pedido'+(selected.length===1?'':'s')+'</span></div>'+(cards||'<div class="panel order-calendar-empty"><p>No hay pedidos programados para esta fecha.</p><small>Los pedidos aparecerán aquí según la fecha de entrega seleccionada en el checkout.</small></div>')+'</section>';
}
function orderStatusLabel(status){return ({pending:'Pendiente',confirmed:'Confirmado',cancelled:'Cancelado',processing:'En preparación',shipped:'Enviado',delivered:'Entregado'})[status]||'Pendiente'}
function orderTable(rows){const quick=[{status:"confirmed",label:"Confirmado"},{status:"cancelled",label:"Cancelado"},{status:"processing",label:"Preparación"},{status:"shipped",label:"Enviado"},{status:"delivered",label:"Entregado"}];return '<table class="data-table"><thead><tr><th>PEDIDO</th><th>CLIENTE</th><th>TOTAL</th><th>FECHA</th><th>ESTADO</th><th>ACCIONES</th></tr></thead><tbody>'+rows.map(o=>'<tr data-global-order-id="'+esc(o.id)+'"><td>#'+esc(o.order_number)+'</td><td><div class="order-meta"><b>'+esc(o.customer_name)+'</b><small>'+esc(o.phone)+'</small></div></td><td>'+money(o.total)+'</td><td>'+new Date(o.created_at).toLocaleString('es')+'</td><td><span class="pill order-status order-status-'+esc(o.status||'pending')+'">'+esc(orderStatusLabel(o.status))+'</span></td><td><div class="order-action-groups"><div class="actions order-main-actions"><button class="small-btn" data-view-order="'+o.id+'">Ver detalles</button><button class="small-btn" data-edit="order" data-id="'+o.id+'">Estado</button><button type="button" class="small-btn danger order-delete-btn" data-delete-order="'+o.id+'">Borrar pedido</button></div><div class="actions order-quick-actions">'+quick.map(x=>'<button type="button" class="small-btn order-quick-btn order-quick-'+x.status+(o.status===x.status?' is-active':'')+'" data-order-status="'+x.status+'" data-id="'+o.id+'" '+(o.status===x.status?'disabled aria-pressed="true"':'aria-pressed="false"')+' title="Marcar pedido como '+x.label.toLowerCase()+'">'+x.label+'</button>').join('')+'</div></div></td></tr>').join('')+'</tbody></table>'}

function orderDetailMarkup(order,items){
 const labels=['Persona que recibe','Teléfono de quien recibe','Municipio','Referencia','Método de pago','Fecha de entrega','Horario','Entrega','Descuento','Recargo de pago','Comentarios'];
 const fields=[];const notes=String(order.notes||'').replace(/\\n/g,' ').replace(/\n/g,' ');
 const pattern=new RegExp('('+labels.join('|')+')\\s*:\\s*([\\s\\S]*?)(?=\\s+(?:'+labels.join('|')+')\\s*:|$)','gi');
 let match;while((match=pattern.exec(notes))!==null){fields.push({label:match[1],value:match[2].trim()||'—'});}
 const info=fields.length?fields.map(f=>'<div class="order-info-item"><small>'+esc(f.label)+'</small><strong>'+esc(f.value)+'</strong></div>').join(''):'<p class="order-notes-plain">'+esc(notes||'Sin información adicional').replace(/\n/g,'<br>')+'</p>';
 const pluralUnit=(unit,quantity)=>{
  const value=String(unit||'').trim().toLowerCase();if(!value)return value;
  const names={unidad:['unidad','unidades'],libra:['libra','libras'],lb:['libra','libras'],lbs:['libra','libras'],kg:['kilogramo','kilogramos'],kilogramo:['kilogramo','kilogramos'],gramo:['gramo','gramos'],g:['gramo','gramos'],gr:['gramo','gramos'],litro:['litro','litros'],l:['litro','litros'],ml:['mililitro','mililitros'],pieza:['pieza','piezas'],paquete:['paquete','paquetes'],caja:['caja','cajas'],botella:['botella','botellas'],cubeta:['cubeta','cubetas'],saco:['saco','sacos'],bolsa:['bolsa','bolsas'],docena:['docena','docenas'],galón:['galón','galones'],galon:['galón','galones'],metro:['metro','metros'],par:['par','pares']};
  if(names[value])return names[value][quantity===1?0:1];
  if(quantity===1)return value;
  const match=value.match(/^([a-záéíóúñ]+)(.*)$/i);if(!match)return value;
  const word=match[1],tail=match[2];
  if(/^(kg|g|gr|ml|l|lb|lbs|oz|cm|m)$/i.test(word)||/s$/i.test(word))return value;
  const plural=/z$/i.test(word)?word.slice(0,-1)+'ces':/dad$/i.test(word)?word+'es':word+'s';
  return plural+tail;
 };
 const itemsHtml=(items||[]).map(item=>{
  const nested=item.item_type==='combo_item',quantity=Math.max(0,Number(item.quantity)||0);
  // Recupera la unidad por ID y, como respaldo para pedidos antiguos, por nombre.
  const normalizedName=String(item.product_name||'').replace(/^↳\s*/,'').trim().toLocaleLowerCase('es');
  const product=products.find(p=>item.product_id&&String(p.id)===String(item.product_id))
      ||products.find(p=>String(p.name||'').trim().toLocaleLowerCase('es')===normalizedName);
  const unit=item.unit||product?.unit||'';
  const quantityText=unit?quantity+' '+pluralUnit(unit,quantity):String(quantity);
  return '<article class="order-product-row '+(nested?'is-combo-child':'')+'"><div class="order-product-image">'+(item.product_image?'<img src="'+esc(item.product_image)+'" alt="">':'<span>📦</span>')+'</div><div class="order-product-copy"><strong>'+(nested?'<span class="order-child-arrow">↳</span> ':'')+esc(item.product_name)+'</strong><small>'+(nested?'Incluido en combo · ':'Cantidad: ')+quantityText+'</small>'+(nested?'<small class="order-included-note">Precio referencial, no se suma al total del combo</small>':'')+'</div><div class="order-product-prices"><strong>'+money(item.line_total)+'</strong><small>'+money(item.unit_price)+' c/u</small></div></article>';
 }).join('');
 return '<div class="order-detail-heading"><div><span class="order-detail-kicker">DETALLE DEL PEDIDO</span><h2>Pedido #'+esc(order.order_number)+'</h2><p>'+new Date(order.created_at).toLocaleString('es')+'</p></div><div class="order-detail-heading-actions"><span class="pill order-status order-status-'+esc(order.status||'pending')+'">'+esc(orderStatusLabel(order.status))+'</span><button type="button" class="small-btn" data-close-order-detail>Cerrar detalle</button></div></div>'+
 '<div class="order-detail-info-grid"><section class="order-info-card"><h3>Cliente</h3><div class="order-info-item"><small>Nombre</small><strong>'+esc(order.customer_name||'No indicado')+'</strong></div><div class="order-info-item"><small>WhatsApp</small><strong>'+esc(order.phone||'No indicado')+'</strong></div><div class="order-info-item"><small>Dirección de entrega</small><strong>'+esc(order.address||'No indicada')+'</strong></div></section><section class="order-info-card order-delivery-card"><h3>Entrega y pago</h3><div class="order-info-fields">'+info+'</div></section></div>'+
 '<section class="order-total-card"><div><small>Subtotal</small><strong>'+money(order.subtotal)+'</strong></div><div class="order-grand-total"><small>Total del pedido</small><strong>'+money(order.total)+'</strong></div></section>'+
 '<section class="order-items-section"><div class="order-items-heading"><div><h3>Artículos del pedido</h3><p>'+((items||[]).length)+' artículo(s) registrados</p></div></div><div class="order-detail-items">'+(itemsHtml||'<p class="empty">Este pedido no tiene artículos registrados.</p>')+'</div></section>';
}

function normalizeSearch(value){return String(value??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase('es').trim()}
function globalSearchMarkup(query){
 const q=normalizeSearch(query);if(q.length<2)return '<div class="admin-global-search-empty">Escribe al menos 2 caracteres para buscar.</div>';
 const results=[];
 products.forEach(p=>{
  const category=categories.find(c=>String(c.id)===String(p.category_id));
  const hay=normalizeSearch([p.name,p.slug,p.description,p.unit,category?.name].join(' '));
  if(hay.includes(q))results.push({type:'product',id:p.id,title:p.name,meta:'Producto · '+(category?.name||'Sin categoría'),icon:'▤',view:'products'});
  if(p.allow_in_combo&&normalizeSearch([p.name,p.slug,category?.name].join(' ')).includes(q))results.push({type:'combo',id:p.id,title:p.name,meta:'Disponible en Arma tu Combo',icon:'◇',view:'products'});
 });
 categories.forEach(c=>{if(normalizeSearch([c.name,c.slug].join(' ')).includes(q))results.push({type:'category',id:c.id,title:c.name,meta:'Categoría',icon:'▧',view:'categories'})});
 calendarOrders.forEach(o=>{
  const orderHay=normalizeSearch([o.order_number,o.customer_name,o.phone,o.status,o.notes].join(' '));
  if(orderHay.includes(q))results.push({type:'order',id:o.id,title:'Pedido #'+o.order_number,meta:(o.customer_name||'Cliente sin nombre')+' · '+(o.phone||'Sin teléfono'),icon:'▥',view:'orders'});
  if(normalizeSearch([o.customer_name,o.phone].join(' ')).includes(q))results.push({type:'customer',id:o.id,title:o.customer_name||'Cliente sin nombre',meta:'Cliente · Pedido #'+o.order_number+' · '+(o.phone||'Sin teléfono'),icon:'♙',view:'orders'});
 });
 const unique=[],seen=new Set();for(const item of results){const key=item.type+':'+item.id;if(!seen.has(key)){seen.add(key);unique.push(item)}}
 if(!unique.length)return '<div class="admin-global-search-empty">No se encontraron coincidencias en productos, categorías, pedidos, clientes o combos.</div>';
 return '<div class="admin-global-search-summary">'+unique.length+' resultado'+(unique.length===1?'':'s')+(unique.length>10?' · mostrando los primeros 10':'')+'</div>'+unique.slice(0,10).map((x,i)=>'<button type="button" class="admin-global-search-result" role="option" data-global-type="'+x.type+'" data-global-id="'+esc(x.id)+'" data-global-view="'+x.view+'" id="adminGlobalResult'+i+'"><span class="admin-global-search-result-icon">'+x.icon+'</span><span class="admin-global-search-result-copy"><strong>'+esc(x.title)+'</strong><small>'+esc(x.meta)+'</small></span><span class="admin-global-search-result-type">'+(x.type==='combo'?'Combo':x.type==='customer'?'Cliente':x.type==='order'?'Pedido':x.type==='category'?'Categoría':'Producto')+'</span></button>').join('');
}
function runGlobalSearch(){
 const input=$('#adminGlobalSearchInput'),panel=$('#adminGlobalSearchResults');if(!input||!panel)return;
 const query=input.value;panel.innerHTML=globalSearchMarkup(query);panel.hidden=false;input.setAttribute('aria-expanded','true');
}
function closeGlobalSearch(){
 const input=$('#adminGlobalSearchInput'),panel=$('#adminGlobalSearchResults');if(panel)panel.hidden=true;if(input)input.setAttribute('aria-expanded','false');
}
async function openGlobalSearchResult(button){
 const type=button.dataset.globalType,id=button.dataset.globalId,view=button.dataset.globalView;
 if((type==='order'||type==='customer')&&!orders.some(o=>String(o.id)===String(id))){const {data,error}=await sb.from('orders').select('*').eq('id',id).maybeSingle();if(error)throw error;if(data)orders.push(data)}
 currentView=view;render(view);closeGlobalSearch();const input=$('#adminGlobalSearchInput');if(input)input.value='';
 requestAnimationFrame(()=>{
  let target=null;
  if(type==='product'||type==='combo')target=$('#rows [data-row-edit="product"][data-id="'+CSS.escape(id)+'"]');
  if(type==='category')target=$('#rows [data-global-category-id="'+CSS.escape(id)+'"]');
  if(type==='order'||type==='customer')target=$('#view [data-global-order-id="'+CSS.escape(id)+'"]');
  if(target){target.classList.add('admin-global-search-highlight');target.scrollIntoView({behavior:'smooth',block:'center'});setTimeout(()=>target.classList.remove('admin-global-search-highlight'),2400)}
  if(type==='order'||type==='customer'){
   const detailButton=$('#view [data-global-order-id="'+CSS.escape(id)+'"] [data-view-order]');
   if(detailButton)detailButton.click();
  }
 });
}

function render(view){const titles={dashboard:'Resumen',products:'Productos',categories:'Categorías',banners:'Banners',hero:'Hero visual','daily-offers':'Ofertas del día',orders:'Pedidos',calendar:'Calendario',settings:'Configuración'};$('#viewTitle').textContent=titles[view];$$('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===view));if(view==='dashboard')dashboard();if(view==='products'){$('#view').innerHTML='<div class="section-head"><div><h2>Catálogo de productos</h2><p class="muted">Administra precios, inventario y visibilidad.</p></div></div>'+'<nav class="product-category-tabs" id="productCategoryTabs" aria-label="Filtrar productos por categoría"><button type="button" class="product-category-tab is-active" data-product-category="" aria-pressed="true">Todos <span>'+products.length+'</span></button>'+categories.map(c=>'<button type="button" class="product-category-tab" data-product-category="'+esc(c.id)+'" aria-pressed="false">'+esc(c.name)+' <span>'+products.filter(p=>String(p.category_id||'')===String(c.id)).length+'</span></button>').join('')+'</nav>'+toolbar('Buscar producto…')+'<div class="table-wrap" id="rows">'+productTable([...products].sort((a,b)=>Number(a.combo_order||a.sort_order||0)-Number(b.combo_order||b.sort_order||0)))+'</div>'}
if(view==='categories')$('#view').innerHTML='<div class="section-head"><div><h2>Categorías de la tienda</h2><p class="muted">Crea categorías con solo escribir un nombre. El identificador se genera automáticamente.</p></div></div>'+toolbar('Buscar una categoría…').replace('＋ Añadir','＋ Crear categoría')+'<div class="panel category-help"><b>¿Cómo crear una categoría?</b><p>Selecciona «Crear categoría», escribe el nombre (por ejemplo, Hogar) y guarda. No necesitas configurar códigos ni identificadores.</p></div><div class="table-wrap" id="rows">'+categoryTable(categories)+'</div>';
if(view==='banners'){selectedBannerIds.clear();$('#view').innerHTML='<div class="section-head"><div><h2>Diapositivas de portada</h2><p class="muted">Selecciona uno o varios banners para eliminarlos juntos.</p></div></div>'+toolbar('Buscar banner…')+'<button class="btn ghost banner-bulk-delete" id="deleteSelectedBanners" disabled>Eliminar seleccionados (0)</button><div class="table-wrap" id="rows">'+bannerTable(banners)+'</div>';}
if(view==='daily-offers')dailyOffersView();
if(view==='calendar')calendarView();
if(view==='orders')$('#view').innerHTML='<div class="section-head"><div><h2>Pedidos recibidos</h2><p class="muted">Se muestran los pedidos guardados en Supabase.</p></div><button type="button" class="btn danger" id="resetOrders">Reiniciar pedidos de prueba</button></div><div class="panel order-reset-warning"><b>Zona de mantenimiento</b><p>Elimina todos los pedidos y sus artículos, y reinicia la numeración desde 1. No modifica productos ni existencias. Si existen movimientos o reservas de inventario vinculados, la operación se bloquea para proteger la auditoría.</p></div><div class="table-wrap">'+(orders.length?orderTable(orders):'<p class="empty">Todavía no hay pedidos registrados.</p>')+'</div>';
if(view==='settings')settingsView();
if(view==='hero'){if(typeof window.MV_RENDER_HERO_ADMIN==='function')window.MV_RENDER_HERO_ADMIN();else $('#view').innerHTML='<div class="panel">No se pudo cargar el editor de Hero. Recarga el administrador.</div>'}
}
function dailyOffersView(){
 const saved=settings.find(s=>s.setting_key==='daily_offers')?.setting_value||{};
 const chosen=new Map((Array.isArray(saved.products)?saved.products:[]).map(x=>[String(x.productId),Number(x.discount)||5]));
 const rows=products.filter(p=>p.active).map(p=>'<div class="daily-offer-row" data-search="'+esc((p.name+' '+p.slug).toLowerCase())+'"><input class="daily-offer-check" type="checkbox" value="'+esc(p.id)+'" '+(chosen.has(String(p.id))?'checked':'')+' aria-label="Incluir '+esc(p.name)+' en ofertas"><img src="'+esc(p.image_url||'')+'" alt=""><span class="daily-offer-product"><b>'+esc(p.name)+'</b><small>'+money(p.sale_price??p.price)+' · Stock '+Number(p.stock||0)+'</small></span><span class="daily-offer-discount"><input type="number" min="1" max="90" step="1" data-discount-for="'+esc(p.id)+'" value="'+(chosen.get(String(p.id))||5)+'" aria-label="Descuento porcentual para '+esc(p.name)+'"> %</span></div>').join('');
 $('#view').innerHTML='<div class="section-head"><div><h2>Ofertas del día</h2><p class="muted">Elige los productos que aparecerán en la sección de ofertas de la tienda y define el descuento de cada uno.</p></div></div><div class="panel daily-offers-panel"><div class="daily-offers-settings"><label class="field">Duración de la oferta (horas)<input id="dailyOfferHours" type="number" min="1" max="168" value="'+Math.min(168,Math.max(1,Number(saved.durationHours)||24))+'"></label><label class="daily-offers-active"><input id="dailyOffersActive" type="checkbox" '+(saved.active?'checked':'')+'> Publicar ofertas en la tienda</label></div><div class="daily-offers-list-head"><b>Selecciona productos</b><span>'+chosen.size+' seleccionados</span></div><input id="searchRows" type="search" placeholder="Buscar producto para añadir a ofertas…"><div class="daily-offers-products" id="rows">'+(rows||'<p class="empty">No hay productos activos disponibles.</p>')+'</div><div class="daily-offers-actions"><button class="btn primary" id="saveDailyOffers">Guardar y publicar ofertas</button><p class="hint">El contador comenzará al guardar. Puedes elegir hasta 12 productos; al vencer el tiempo, la sección se ocultará automáticamente.</p></div></div>';
}
function settingsDate(value){
 const timestamp=Date.parse(value||'');
 if(!Number.isFinite(timestamp))return 'No disponible';
 return new Date(timestamp).toLocaleString('es-ES',{dateStyle:'medium',timeStyle:'short'});
}
function settingsView(){
 const dailyEntry=settings.find(s=>s.setting_key==='daily_offers');
 let config=dailyEntry?.setting_value||{};
 if(typeof config==='string'){try{config=JSON.parse(config)}catch(_){config={}}}
 const active=config?.active===true||config?.active==='true'||config?.active===1;
 const selected=Array.isArray(config?.products)?config.products:[];
 const parsedEnd=Date.parse(config?.endsAt||'');
 const fallbackEnd=config?.startsAt&&config?.durationHours?Date.parse(config.startsAt)+Number(config.durationHours)*3600000:NaN;
 const endTime=Number.isFinite(parsedEnd)?parsedEnd:fallbackEnd;
 const expired=Number.isFinite(endTime)&&endTime<=Date.now();
 let status='Sin configurar',statusClass='';
 if(dailyEntry){
  if(!active){status='Desactivadas';statusClass='settings-status-muted'}
  else if(!selected.length){status='Sin productos';statusClass='settings-status-warning'}
  else if(expired){status='Finalizadas';statusClass='settings-status-expired'}
  else if(Number.isFinite(endTime)){status='Activas';statusClass='settings-status-active'}
  else{status='Fecha no válida';statusClass='settings-status-warning'}
 }
 const productItems=selected.map(item=>{
  const productId=String(item.productId||item.product_id||item.id||'');
  const product=products.find(p=>String(p.id)===productId);
  const discount=Number(item.discount);
  const productName=product?.name||'Producto no disponible en el catálogo';
  const discountLabel=Number.isFinite(discount)&&discount>0?discount+'% de descuento':'Descuento no especificado';
  return '<li><span>'+esc(productName)+'</span><strong>'+esc(discountLabel)+'</strong></li>';
 }).join('');
 const dailyCard='<section class="settings-offers-card"><div class="settings-offers-head"><div><p class="eyebrow">PROMOCIONES DE LA TIENDA</p><h3>Ofertas del día</h3><p class="muted">Aquí puedes consultar la promoción actual. Para cambiar productos, descuentos o duración, entra en su administrador.</p></div><span class="pill '+statusClass+'">'+esc(status)+'</span></div><div class="settings-offers-meta"><div><small>Productos seleccionados</small><strong>'+selected.length+'</strong></div><div><small>Inicio de la promoción</small><strong>'+esc(settingsDate(config?.startsAt))+'</strong></div><div><small>Vencimiento</small><strong>'+esc(settingsDate(config?.endsAt||(Number.isFinite(fallbackEnd)?new Date(fallbackEnd).toISOString():'')))+'</strong></div><div><small>Duración configurada</small><strong>'+(Number(config?.durationHours)>0?esc(Number(config.durationHours))+' horas':'No especificada')+'</strong></div></div><div class="settings-offers-products"><h4>Productos incluidos</h4>'+(productItems?'<ul>'+productItems+'</ul>':'<p class="hint">Todavía no hay productos seleccionados.</p>')+'</div><div class="settings-offers-footer"><p class="hint">Los cambios de la promoción se realizan desde «Ofertas del día».</p><button class="btn primary" type="button" data-go="daily-offers">Configurar ofertas</button></div></section>';
 const heroEntry=settings.find(s=>s.setting_key==='hero_visual');
 let heroConfig=heroEntry?.setting_value||{};
 if(typeof heroConfig==='string'){try{heroConfig=JSON.parse(heroConfig)}catch(_){heroConfig={}}}
 const heroConfigured=!!heroConfig.image_url;
 const heroCard='<section class="panel settings-friendly-card"><div class="settings-friendly-icon" aria-hidden="true">✦</div><div class="settings-friendly-copy"><p class="eyebrow">APARIENCIA DE LA TIENDA</p><h3>Imagen principal de portada</h3><p class="muted">Cambia la imagen grande que aparece al entrar en la tienda. Puedes subir una foto, elegir cómo se ajusta y ver una vista previa para escritorio y móvil.</p><div class="settings-friendly-meta"><span class="pill '+(heroConfigured?'good':'')+'">'+(heroConfigured?'Imagen personalizada configurada':'Imagen predeterminada')+'</span><span>Formato WEBP · 1672 × 941 px</span></div></div><button class="btn primary" type="button" data-go="hero">Editar portada</button></section>';
 const otherSettings=settings.filter(s=>s.setting_key!=='daily_offers'&&s.setting_key!=='hero_visual');
 const settingsRows=otherSettings.map(s=>'<div class="setting-row"><b>'+esc(s.setting_key)+'</b><input data-setting="'+esc(s.setting_key)+'" value="'+esc(JSON.stringify(s.setting_value))+'"><button class="small-btn" data-save-setting="'+esc(s.setting_key)+'">Guardar</button></div>').join('');
 const advancedCard='<details class="panel settings-advanced-card settings-technical"><summary><span><strong>Opciones técnicas</strong><small>Solo para ajustes especiales. No necesitas entrar aquí para cambiar la portada ni las ofertas.</small></span><span aria-hidden="true">＋</span></summary><div class="settings-technical-content"><p class="muted">Estos campos contienen datos internos en formato JSON. Modificarlos sin conocer su estructura puede afectar funciones de la tienda. Si no sabes qué hace una clave, es mejor dejarla como está.</p><div class="settings-list">'+(settingsRows||'<p class="empty">No hay otros ajustes técnicos guardados.</p>')+'</div><p class="hint">Para crear una clave técnica nueva, utiliza «Añadir ajuste» únicamente si sabes qué configuración necesita el sistema.</p><button class="btn ghost" id="addSetting" type="button">＋ Añadir ajuste técnico</button></div></details>';
 $('#view').innerHTML='<div class="section-head"><div><h2>Configuración de la tienda</h2><p class="muted">Administra fácilmente la apariencia y las promociones de MV Bichota.</p></div></div><div class="settings-friendly-grid">'+heroCard+'</div>'+dailyCard+advancedCard;
}
function field(label,name,value='',type='text',opts={}){let control='';if(type==='textarea')control='<textarea name="'+name+'">'+esc(value)+'</textarea>';else if(type==='select')control='<select name="'+name+'">'+opts.options.map(o=>'<option value="'+esc(o.value)+'" '+(String(value)===String(o.value)?'selected':'')+'>'+esc(o.label)+'</option>').join('')+'</select>';else if(type==='checkbox')control='<input type="checkbox" name="'+name+'" '+(value?'checked':'')+'>';else control='<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+(opts.required?'required':'')+' '+(opts.step?'step="'+opts.step+'"':'')+(opts.accept?' accept="'+opts.accept+'"':'')+'>';return '<label class="field '+(opts.full?'full-field':'')+'">'+label+control+'</label>'}
function openEditor(type,obj={}){const form=$('#editorFields');let html='';if(type==='product'){html=field('Nombre *','name',obj.name||'')+field('Precio *','price',obj.price??0,'number',{step:'0.01',required:true})+field('Precio de oferta','sale_price',obj.sale_price??'','number',{step:'0.01'})+field('Unidad','unit',obj.unit||'unidad','select',{options:['unidad','libra','kg','gramo','litro','ml','cubeta','paquete','caja','botella','docena','pieza','saco','lata','rollo','metro','par','bolsa','frasco','galón','bandeja',...(obj.unit&&!['unidad','libra','kg','gramo','litro','ml','cubeta','paquete','caja','botella','docena','pieza','saco','lata','rollo','metro','par','bolsa','frasco','galón','bandeja'].includes(obj.unit)?[obj.unit]:[])].map(u=>({value:u,label:u.charAt(0).toUpperCase()+u.slice(1)}))})+field('Stock','stock',obj.stock??0,'number')+field('Categoría','category_id',obj.category_id||'','select',{options:[{value:'',label:'Sin categoría'},...categories.map(c=>({value:c.id,label:c.name}))]})+field('Imagen (URL o subir archivo)','image_url',obj.image_url||'','url',{full:true})+field('Subir imagen','image_file','','file',{full:true,accept:'image/jpeg,image/png,image/webp'})+field('Descripción','description',obj.description||'','textarea',{full:true})+field('Activo','active',obj.active!==false,'checkbox')+field('Destacado','featured',!!obj.featured,'checkbox')+field('Permitir en combos','allow_in_combo',obj.allow_in_combo!==false,'checkbox')+field('Orden','sort_order',obj.sort_order||0,'number')+field('Orden destacados','featured_order',obj.featured_order||0,'number')}
if(type==='category'){
 const descendants=new Set();const collect=id=>categories.filter(c=>String(c.parent_id||'')===String(id)).forEach(c=>{if(!descendants.has(String(c.id))){descendants.add(String(c.id));collect(c.id);}});
 if(obj.id)collect(obj.id);
 const parentOptions=[{value:'',label:'Categoría principal (sin superior)'},...categories.filter(c=>String(c.id)!==String(obj.id||'')&&!descendants.has(String(c.id))).map(c=>({value:c.id,label:c.name}))];
 html='<div class="category-form-intro full-field">'+(obj.id?'Modifica los datos y la ubicación de esta categoría.':'Crea una categoría principal o una subcategoría.')+'</div>'+field('Nombre de la categoría *','name',obj.name||'')+field('Categoría superior','parent_id',obj.parent_id||'','select',{options:parentOptions})+'<p class="hint full-field">Puedes anidar categorías en varios niveles. Deja «Categoría principal» si no tendrá una categoría superior.</p>'+field('Imagen de la categoría (URL)','image_url',obj.image_url||'','url',{full:true})+'<section class="banner-image-editor full-field"><div><b>Imagen que verán los clientes</b><p class="hint">Selecciona una imagen desde tu dispositivo. Se convertirá automáticamente a WEBP y se guardará en el almacenamiento de la tienda.</p></div><div class="banner-image-preview" id="categoryImagePreview">Sin imagen</div><label class="field"><span>Elegir / reemplazar imagen (JPG, PNG o WEBP · máximo 8 MB)</span><input type="file" name="image_file" accept="image/jpeg,image/png,image/webp"></label><p class="hint">Si no seleccionas un archivo, se conservará la imagen actual o la URL indicada.</p></section>'+field('Mostrar en la tienda','active',obj.active!==false,'checkbox')+field('Permitir en combos','allow_in_combo',obj.allow_in_combo!==false,'checkbox');
}
if(type==='banner')html=field('Título','title',obj.title||'')+field('Subtítulo','subtitle',obj.subtitle||'','textarea',{full:true})+field('Texto del botón','button_text',obj.button_text||'')+field('Enlace del botón','button_url',obj.button_url||'','url')+field('Imagen (URL)','image_url',obj.image_url||'','url',{full:true})+'<section class="banner-image-editor full-field"><div><b>Imagen del banner</b><p class="hint">Puedes cambiar la URL o elegir un archivo para reemplazar la imagen actual.</p></div><div class="banner-image-preview" id="bannerImagePreview">Sin imagen</div><label class="field"><span>Elegir / reemplazar imagen (JPG, PNG o WEBP · máximo 8 MB)</span><input type="file" name="image_file" accept="image/jpeg,image/png,image/webp"></label><p class="hint">La imagen se convertirá automáticamente a WEBP y se subirá al bucket product-images al guardar. Si no eliges otra, se conserva la actual.</p></section>'+'<div class="field full-field"><span>Estado del banner</span><div class="banner-status-options"><label><input type="radio" name="active" value="true" '+(obj.active!==false?'checked':'')+'><span>Activo</span></label><label><input type="radio" name="active" value="false" '+(obj.active===false?'checked':'')+'><span>No activo</span></label></div></div>'+field('Orden','sort_order',obj.sort_order||0,'number');
if(type==='order')html=field('Estado del pedido','status',obj.status||'pending','select',{options:[{value:'pending',label:'Pendiente'},{value:'confirmed',label:'Confirmado'},{value:'cancelled',label:'Cancelado'},{value:'processing',label:'En preparación'},{value:'shipped',label:'Enviado'},{value:'delivered',label:'Entregado'}]})+'<p class="hint full-field">Pedido #'+esc(obj.order_number)+' · '+esc(obj.customer_name)+' · '+money(obj.total)+'</p>';
$('#editorTitle').textContent=({product:obj.id?'Editar producto':'Añadir producto',category:obj.id?'Editar categoría':'Añadir categoría',banner:obj.id?'Editar banner':'Añadir banner',order:'Actualizar pedido'})[type];form.innerHTML=html;$('#editor').dataset.type=type;$('#editor').dataset.id=obj.id||'';if(type==='banner'){const preview=form.querySelector('#bannerImagePreview'),urlInput=form.querySelector('[name="image_url"]'),fileInput=form.querySelector('[name="image_file"]');let objectUrl=null;const show=src=>{preview.replaceChildren();if(!src){preview.textContent='Sin imagen';return}const img=document.createElement('img');img.src=src;img.alt='Vista previa del banner';img.onerror=()=>{preview.textContent='No se pudo cargar la vista previa'};preview.appendChild(img)};show(obj.image_url||'');urlInput.addEventListener('input',()=>{if(!fileInput.files?.length)show(urlInput.value.trim())});fileInput.addEventListener('change',()=>{const file=fileInput.files?.[0];if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;if(!file){show(urlInput.value.trim());return}if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){fileInput.value='';toast('Usa JPG, PNG o WEBP de máximo 8 MB.',true);show(urlInput.value.trim());return}objectUrl=URL.createObjectURL(file);show(objectUrl)});$('#editor').addEventListener('close',()=>{if(objectUrl)URL.revokeObjectURL(objectUrl)},{once:true})}if(type==='category'){const preview=form.querySelector('#categoryImagePreview'),urlInput=form.querySelector('[name="image_url"]'),fileInput=form.querySelector('[name="image_file"]');let objectUrl=null;const show=src=>{preview.replaceChildren();if(!src){preview.textContent='Sin imagen';return}const img=document.createElement('img');img.src=src;img.alt='Vista previa de la categoría';img.onerror=()=>{preview.textContent='No se pudo cargar la vista previa'};preview.appendChild(img)};show(obj.image_url||'');urlInput.addEventListener('input',()=>{if(!fileInput.files?.length)show(urlInput.value.trim())});fileInput.addEventListener('change',()=>{const file=fileInput.files?.[0];if(objectUrl)URL.revokeObjectURL(objectUrl);objectUrl=null;if(!file){show(urlInput.value.trim());return}if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){fileInput.value='';toast('Usa JPG, PNG o WEBP de máximo 8 MB.',true);show(urlInput.value.trim());return}objectUrl=URL.createObjectURL(file);show(objectUrl)});$('#editor').addEventListener('close',()=>{if(objectUrl)URL.revokeObjectURL(objectUrl)},{once:true})}$('#editor').showModal()}
async function convertAdminImageToWebP(file,quality=.9){
 let bitmap=null,sourceUrl=null,sourceImage=null;
 try{
  if(typeof createImageBitmap==='function'){try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'})}catch(_){try{bitmap=await createImageBitmap(file)}catch(__){bitmap=null}}}
  let width=bitmap?.width||0,height=bitmap?.height||0;
  if(!bitmap){sourceUrl=URL.createObjectURL(file);sourceImage=new Image();await new Promise((resolve,reject)=>{sourceImage.onload=resolve;sourceImage.onerror=()=>reject(new Error('No se pudo leer la imagen seleccionada.'));sourceImage.src=sourceUrl});width=sourceImage.naturalWidth;height=sourceImage.naturalHeight}
  if(!width||!height)throw Error('La imagen no tiene dimensiones válidas.');
  const scale=Math.min(1,2200/Math.max(width,height)),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale)),canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('No se pudo iniciar el convertidor de imágenes.');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap||sourceImage,0,0,w,h);
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('No se pudo convertir la imagen a WEBP.')),'image/webp',quality));
  if(blob.type!=='image/webp')throw Error('Este navegador no pudo generar WEBP. Prueba con Chrome actualizado.');
  return new File([blob],(file.name||'imagen').replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp',lastModified:Date.now()});
 }finally{bitmap?.close?.();if(sourceUrl)URL.revokeObjectURL(sourceUrl)}
}
async function uploadImage(file){if(!file)return null;if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Usa JPG, PNG o WEBP.');if(file.size>8*1024*1024)throw Error('La imagen debe pesar menos de 8 MB.');const webp=await convertAdminImageToWebP(file,.9);const path=Date.now()+'-'+crypto.randomUUID()+'.webp';const {error}=await sb.storage.from('product-images').upload(path,webp,{contentType:'image/webp',cacheControl:'3600',upsert:false});if(error)throw error;return sb.storage.from('product-images').getPublicUrl(path).data.publicUrl}
async function transitionOrderStatus(orderId,nextStatus){
 const order=orders.find(o=>o.id===orderId);
 if(!order)throw Error('No se encontró el pedido.');
 const labels={pending:'Pendiente',confirmed:'Confirmado',cancelled:'Cancelado',processing:'En preparación',shipped:'Enviado',delivered:'Entregado'};
 if(!Object.prototype.hasOwnProperty.call(labels,nextStatus))throw Error('Estado de pedido no válido.');
 if(order.status===nextStatus)return;
 if(nextStatus==='pending')throw Error('No se permite devolver un pedido a pendiente. Cancélalo si corresponde.');
 if(INVENTORY_RPC_ENABLED){
  let rpcName,rpcArgs;
  if(nextStatus==='confirmed'){rpcName='confirm_web_order';rpcArgs={p_order_id:order.id}}
  else if(nextStatus==='processing'||nextStatus==='shipped'){rpcName='advance_web_order_status';rpcArgs={p_order_id:order.id,p_next_status:nextStatus}}
  else if(nextStatus==='delivered'){rpcName='deliver_web_order';rpcArgs={p_order_id:order.id}}
  else if(nextStatus==='cancelled'){rpcName='cancel_web_order';rpcArgs={p_order_id:order.id}}
  const {data,error}=await sb.rpc(rpcName,rpcArgs);
  if(error)throw error;
  if(data?.success===false){
   const shortages=Array.isArray(data.shortages)?data.shortages.map(x=>x.product_name+': solicitadas '+x.requested+', disponibles '+x.available).join('; '):'';
   throw Error((data.message||'No se pudo completar la operación.')+(shortages?' — '+shortages:''));
  }
 }else{
  const {error}=await sb.from('orders').update({status:nextStatus}).eq('id',order.id);
  if(error)throw error;
 }
 return labels[nextStatus];
}
async function saveEditor(e){e.preventDefault();const type=$('#editor').dataset.type,id=$('#editor').dataset.id,fd=new FormData(e.target);const val=n=>fd.get(n);const checked=n=>e.target.elements[n]?.checked||false;if(type==='order'){const nextStatus=String(val('status')||'');await transitionOrderStatus(id,nextStatus);$('#editor').close();await loadAll();render(currentView);toast('Estado del pedido actualizado.');return}let payload={};if(type==='product'){if(!String(val('name')||'').trim())throw Error('El nombre es obligatorio.');if(!Number.isFinite(Number(val('price')))||Number(val('price'))<0)throw Error('El precio debe ser un número válido.');payload={name:String(val('name')).trim(),price:Number(val('price')),sale_price:val('sale_price')===''?null:Number(val('sale_price')),unit:val('unit')||'unidad',stock:Math.max(0,Number(val('stock')||0)),category_id:val('category_id')||null,image_url:val('image_url')||null,description:val('description')||'',active:checked('active'),featured:checked('featured'),allow_in_combo:checked('allow_in_combo'),sort_order:Number(val('sort_order')||0),featured_order:Number(val('featured_order')||0)}}
if(type==='category'){const name=String(val('name')||'').trim();if(!name)throw Error('Escribe el nombre de la categoría.');if(categories.some(c=>c.id!==id&&c.name.trim().toLocaleLowerCase('es')===name.toLocaleLowerCase('es')))throw Error('Ya existe una categoría con ese nombre.');payload={name,parent_id:val('parent_id')||null,active:checked('active'),allow_in_combo:checked('allow_in_combo'),image_url:String(val('image_url')||'').trim()||null};if(!id){payload.slug=uniqueCategorySlug(name);payload.description=null;payload.icon=null;payload.sort_order=categories.length?Math.max(...categories.map(c=>Number(c.sort_order)||0))+1:0;}}
if(type==='banner')payload={title:val('title')||null,subtitle:val('subtitle')||null,button_text:val('button_text')||null,button_url:val('button_url')||null,image_url:val('image_url')||null,active:val('active')!=='false',sort_order:Number(val('sort_order')||0)};
if(type==='order')payload={status:val('status')};
const file=e.target.elements.image_file?.files?.[0];if(file){const url=await uploadImage(file);payload.image_url=url}
const table={product:'products',category:'categories',banner:'banners',order:'orders'}[type];const query=id?sb.from(table).update(payload).eq('id',id):sb.from(table).insert(payload);const {error}=await query;if(error)throw error;$('#editor').close();await loadAll();render(currentView);toast('Cambios guardados correctamente.')}
let currentView='dashboard';
async function action(e){const b=e.target.closest('button');if(!b){const row=e.target.closest('tr[data-row-edit="product"]');if(row){const product=products.find(p=>p.id===row.dataset.id);if(product){if(typeof window.MV_OPEN_PRODUCT_EDITOR==='function')window.MV_OPEN_PRODUCT_EDITOR(product).catch(fail);else openEditor('product',product)}}return;}if(b.dataset.go){render(b.dataset.go);currentView=b.dataset.go;return}if(b.dataset.calendarShift){calendarCursor=new Date(calendarCursor.getFullYear(),calendarCursor.getMonth()+Number(b.dataset.calendarShift),1);selectedCalendarDate=localDateKey(calendarCursor);render('calendar');return}if(b.hasAttribute('data-calendar-today')){calendarCursor=new Date();selectedCalendarDate=localDateKey(new Date());render('calendar');return}if(b.dataset.calendarDate){selectedCalendarDate=b.dataset.calendarDate;render('calendar');return}if(b.id==='addNew'){const t={products:'product',categories:'category',banners:'banner'}[currentView];if(t==='product'&&typeof window.MV_OPEN_PRODUCT_EDITOR==='function'){window.MV_OPEN_PRODUCT_EDITOR(null).catch(fail)}else openEditor(t);return}if(b.dataset.orderStatus){const order=orders.find(o=>o.id===b.dataset.id);if(!order)throw Error("No se encontró el pedido.");b.disabled=true;try{await transitionOrderStatus(order.id,b.dataset.orderStatus)}catch(error){b.disabled=false;throw error}await loadAll();render("orders");toast("Pedido #"+order.order_number+" actualizado.");return}if(b.id==='resetOrders'){if(!orders.length&&!confirm('No hay pedidos en la lista reciente. ¿Deseas ejecutar igualmente el reinicio de numeración?'))return;if(!confirm('ATENCIÓN: se eliminarán TODOS los pedidos, sus artículos y se reiniciará el próximo número en 1. Esta acción no se puede deshacer. ¿Confirmas el reinicio?'))return;b.disabled=true;b.textContent='Reiniciando…';try{const {data,error}=await sb.rpc('admin_reset_test_orders');if(error)throw error;if(data?.success!==true)throw Error(data?.message||'No se pudo completar el reinicio.');await loadAll();render('orders');toast('Reinicio completado: '+Number(data.deleted_orders||0)+' pedidos eliminados. El próximo pedido será el #1.');}catch(error){b.disabled=false;b.textContent='Reiniciar pedidos de prueba';throw error;}return}if(b.dataset.deleteOrder){const order=orders.find(o=>o.id===b.dataset.deleteOrder);if(!order)throw Error('No se encontró el pedido.');b.disabled=true;const {error}=await sb.from('orders').delete().eq('id',order.id);if(error){b.disabled=false;throw error}$('#orderDetail')?.remove();await loadAll();render('orders');toast('Pedido #'+order.order_number+' eliminado correctamente.');return}if(b.dataset.viewOrder){const order=orders.find(o=>o.id===b.dataset.viewOrder);if(!order)throw Error('No se encontró el pedido.');const {data:items,error}=await sb.from('order_items').select('*').eq('order_id',order.id);if(error)throw error;let panel=$('#orderDetail');if(!panel){panel=document.createElement('div');panel.id='orderDetail';panel.className='panel order-detail-panel';$('#view').appendChild(panel)}panel.innerHTML=orderDetailMarkup(order,items);panel.scrollIntoView({behavior:'smooth',block:'start'});return}if(b.hasAttribute('data-close-order-detail')){const detail=$('#orderDetail');if(detail)detail.remove();return}if(b.dataset.edit){const t=b.dataset.edit,arr={product:products,category:categories,banner:banners,order:orders}[t],obj=arr.find(x=>x.id===b.dataset.id);if(t==='product'&&typeof window.MV_OPEN_PRODUCT_EDITOR==='function'){window.MV_OPEN_PRODUCT_EDITOR(obj).catch(fail)}else openEditor(t,obj);return}if(b.dataset.toggle==='product'){const p=products.find(x=>x.id===b.dataset.id);const {error}=await sb.from('products').update({active:!p.active}).eq('id',p.id);if(error)throw error;await loadAll();render('products');toast('Estado del producto actualizado.');return}if(b.id==='deleteSelectedBanners'){const ids=Array.from(selectedBannerIds);if(!ids.length)return;const {error}=await sb.from('banners').delete().in('id',ids);if(error)throw error;selectedBannerIds.clear();await loadAll();render('banners');toast(ids.length+' banner'+(ids.length===1?' eliminado':'s eliminados')+'.');return}if(b.dataset.delete){const t=b.dataset.delete,arr={product:products,category:categories,banner:banners}[t],obj=arr.find(x=>x.id===b.dataset.id);if(t==='category'&&products.some(p=>p.category_id===obj.id))throw Error('Esta categoría tiene productos asociados. Reasígnalos antes de eliminarla.');if(t==='category'&&categories.some(c=>String(c.parent_id||'')===String(obj.id)))throw Error('Esta categoría tiene subcategorías. Reasígnalas o elimínalas primero.');if(t!=='banner'&&!confirm('¿Seguro que deseas eliminar "'+(obj.name||obj.title||'este elemento')+'"? Esta acción no se puede deshacer.'))return;const {error}=await sb.from({product:'products',category:'categories',banner:'banners'}[t]).delete().eq('id',obj.id);if(error)throw error;await loadAll();render(currentView);toast('Elemento eliminado.');return}if(b.id==='saveDailyOffers'){
 const selected=$$('.daily-offer-check:checked');
 if(selected.length>12)throw Error('Puedes seleccionar un máximo de 12 productos.');
 const offerProducts=selected.map(box=>{const p=products.find(x=>String(x.id)===String(box.value));const input=$('[data-discount-for="'+CSS.escape(box.value)+'"]');const discount=Number(input?.value||0);if(!p)throw Error('Uno de los productos seleccionados ya no existe.');if(!Number.isFinite(discount)||discount<1||discount>90)throw Error('Cada descuento debe estar entre 1% y 90%.');return {productId:p.id,discount};});
 if(!offerProducts.length)throw Error('Selecciona al menos un producto para publicar ofertas.');
 const hours=Number($('#dailyOfferHours').value);if(!Number.isInteger(hours)||hours<1||hours>168)throw Error('La duración debe estar entre 1 y 168 horas.');
 const now=Date.now();const payload={active:$('#dailyOffersActive').checked,products:offerProducts,durationHours:hours,startsAt:new Date(now).toISOString(),endsAt:new Date(now+hours*3600000).toISOString(),updatedAt:new Date(now).toISOString()};
 const existing=settings.find(s=>s.setting_key==='daily_offers');
 const result=existing?await sb.from('store_settings').update({setting_value:payload,updated_at:new Date().toISOString()}).eq('setting_key','daily_offers'):await sb.from('store_settings').insert({setting_key:'daily_offers',setting_value:payload});
 if(result.error)throw result.error;await loadAll();render('daily-offers');toast(payload.active?'Ofertas guardadas y publicadas.':'Ofertas guardadas y desactivadas.');return;
}
if(b.dataset.saveSetting){const key=b.dataset.saveSetting;const input=$('[data-setting="'+CSS.escape(key)+'"]');let value;try{value=JSON.parse(input.value)}catch{throw Error('El valor debe ser JSON válido.')}const {error}=await sb.from('store_settings').update({setting_value:value,updated_at:new Date().toISOString()}).eq('setting_key',key);if(error)throw error;await loadAll();toast('Configuración guardada.');return}if(b.id==='addSetting'){const key=prompt('Nombre único del ajuste (setting_key):');if(!key)return;const raw=prompt('Valor JSON (ejemplo: "Mi tienda" o {"whatsapp":"..."}):','{}');if(raw===null)return;let value;try{value=JSON.parse(raw)}catch{throw Error('JSON inválido.')}const {error}=await sb.from('store_settings').insert({setting_key:key,setting_value:value});if(error)throw error;await loadAll();render('settings');toast('Ajuste añadido.');return}}
async function initAdmin(){const {data:{session},error:sessionError}=await sb.auth.getSession();if(sessionError)throw sessionError;if(!session){location.replace('admin-login.html');return}const profile=await adminProfile();if(!profile){location.replace('admin-login.html');return}const {data:factors,error:factorError}=await sb.auth.mfa.listFactors();if(factorError)throw factorError;const verifiedTotp=(factors?.totp||[]).filter(f=>f.status==='verified');if(!verifiedTotp.length){location.replace('admin-login.html');return}const {data:assurance,error:assuranceError}=await sb.auth.mfa.getAuthenticatorAssuranceLevel();if(assuranceError)throw assuranceError;if(assurance?.currentLevel!=='aal2'){location.replace('admin-login.html');return}$('#adminEmail').textContent=user.email;$('#logoutBtn').onclick=async()=>{await sb.auth.signOut();location.replace('admin-login.html')};$('#menuToggle').onclick=()=>$('#sidebar').classList.toggle('open');const globalInput=$('#adminGlobalSearchInput'),globalPanel=$('#adminGlobalSearchResults');globalInput?.addEventListener('input',runGlobalSearch);globalInput?.addEventListener('focus',()=>{if(globalInput.value)runGlobalSearch()});globalInput?.addEventListener('keydown',e=>{if(e.key==='Escape'){closeGlobalSearch();globalInput.blur()}if(e.key==='Enter'){const first=globalPanel?.querySelector('[data-global-type]');if(first){e.preventDefault();openGlobalSearchResult(first).catch(fail)}}});globalPanel?.addEventListener('click',e=>{const result=e.target.closest('[data-global-type]');if(result)openGlobalSearchResult(result).catch(fail)});document.addEventListener('click',e=>{if(!e.target.closest('#adminGlobalSearch'))closeGlobalSearch()});document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();globalInput?.focus();globalInput?.select()}});$('#sideNav').onclick=e=>{const b=e.target.closest('[data-view]');if(!b)return;currentView=b.dataset.view;render(currentView);$('#sidebar').classList.remove('open')};$('#view').onclick=e=>{const categoryButton=e.target.closest('[data-product-category]');if(categoryButton){const tabs=$('#productCategoryTabs');tabs?.querySelectorAll('[data-product-category]').forEach(button=>{const active=button===categoryButton;button.classList.toggle('is-active',active);button.setAttribute('aria-pressed',String(active));});applyRowFilters();return;}action(e).catch(fail)};$('#view').oninput=e=>{if(e.target.id==='searchRows')applyRowFilters()};$('#view').onchange=e=>{if(e.target.id==='categoryFilter')applyRowFilters();if(e.target.matches('[data-select-banner]')){const id=String(e.target.dataset.selectBanner);if(e.target.checked)selectedBannerIds.add(id);else selectedBannerIds.delete(id);const bulk=$('#deleteSelectedBanners');if(bulk){bulk.disabled=!selectedBannerIds.size;bulk.textContent='Eliminar seleccionados ('+selectedBannerIds.size+')'}const all=$('[data-select-all-banners]');if(all){all.checked=!!banners.length&&selectedBannerIds.size===banners.length;all.indeterminate=selectedBannerIds.size>0&&selectedBannerIds.size<banners.length}}if(e.target.matches('[data-select-all-banners]')){$('[data-select-banner]').forEach(box=>{box.checked=e.target.checked;if(box.checked)selectedBannerIds.add(String(box.dataset.selectBanner));else selectedBannerIds.delete(String(box.dataset.selectBanner))});const bulk=$('#deleteSelectedBanners');if(bulk){bulk.disabled=!selectedBannerIds.size;bulk.textContent='Eliminar seleccionados ('+selectedBannerIds.size+')'}}};$('#editorForm').onsubmit=e=>saveEditor(e).catch(fail);$('#closeEditor').onclick=$('#cancelEditor').onclick=()=>$('#editor').close();await loadAll();render('dashboard');window.MV_ADMIN_REFRESH=async()=>{await loadAll();render(currentView)};if(!window.MV_ADMIN_AUTH_LISTENER){window.MV_ADMIN_AUTH_LISTENER=true;sb.auth.onAuthStateChange((event)=>{if(event==='SIGNED_OUT')location.replace('admin-login.html')})}}
document.addEventListener('DOMContentLoaded',async()=>{try{sb=client();if(isLogin)await loginInit();else await initAdmin()}catch(e){if(isLogin){$('#loginMessage').textContent=e.message}else{$('#view').innerHTML='<div class="panel"><h2>No se pudo abrir el panel</h2><p>'+esc(e.message)+'</p><p>Verifica tu sesión y las políticas RLS de Supabase.</p><a href="admin-login.html">Volver al inicio de sesión</a></div>'}}});
})();