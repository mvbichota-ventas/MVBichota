(function(){
'use strict';
const root=document.getElementById('app');
let db=null,profile=null,products=[],activeView='dashboard';
const $=(s,scope=document)=>scope.querySelector(s);
const money=v=>new Intl.NumberFormat('es-ES',{style:'currency',currency:'USD'}).format(Number(v||0));
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function showLogin(message=''){
 root.innerHTML=`<section class="login-wrap"><form class="login-card" id="loginForm" novalidate><div class="brand-mark">MV</div><div class="eyebrow">MV BICHOTA · GESTIÓN</div><h1>Inventario</h1><p class="muted">Accede con tu cuenta autorizada de administración.</p><div class="field"><label for="email">Correo electrónico</label><input id="email" type="email" autocomplete="username" required placeholder="correo@ejemplo.com"></div><div class="field"><label for="password">Contraseña</label><input id="password" type="password" autocomplete="current-password" required placeholder="Tu contraseña"></div><button class="btn btn-primary full" id="loginButton" type="submit">Iniciar sesión</button><p class="message" id="loginMessage" role="alert">${esc(message)}</p></form></section>`;
 $('#loginForm').addEventListener('submit',login);
}
async function login(e){
 e.preventDefault();const button=$('#loginButton'),msg=$('#loginMessage');button.disabled=true;button.textContent='Verificando…';msg.textContent='';
 try{const {error}=await db.auth.signInWithPassword({email:$('#email').value.trim(),password:$('#password').value});if(error)throw error;await verifyAccess();await renderApp();}
 catch(err){await db.auth.signOut().catch(()=>{});msg.textContent=err.message||'No se pudo iniciar sesión.';}
 finally{button.disabled=false;button.textContent='Iniciar sesión';}
}
async function verifyAccess(){
 const {data:{session},error}=await db.auth.getSession();if(error)throw error;if(!session)throw new Error('Necesitas iniciar sesión.');
 const {data,error:profileError}=await db.from('profiles').select('id,full_name,is_admin').eq('id',session.user.id).maybeSingle();
 if(profileError)throw profileError;if(!data?.is_admin)throw new Error('Tu cuenta no tiene permisos de administrador.');
 profile={...data,email:session.user.email};
}
function shell(){
 root.innerHTML=`<div class="app-layout"><aside class="sidebar" id="sidebar"><a class="brand" href="./"><img src="../assets/images/mv-bichota-icon.webp" alt=""><span>MV BICHOTA</span></a><div><p class="side-label">GESTIÓN</p><nav class="nav"><button data-view="dashboard" class="active">▦ &nbsp; Resumen</button><button data-view="products">▤ &nbsp; Productos e inventario</button><button disabled title="Disponible en una siguiente etapa">⇄ &nbsp; Movimientos</button><button disabled title="Disponible en una siguiente etapa">▣ &nbsp; Punto de venta</button><button disabled title="Disponible en una siguiente etapa">▧ &nbsp; Compras y proveedores</button><button disabled title="Disponible en una siguiente etapa">▤ &nbsp; Reportes</button></nav></div><div class="side-bottom"><a href="../admin.html">↗ Administración de la tienda</a><a href="../">↗ Ver tienda</a><button id="logoutButton">↪ Cerrar sesión</button></div></aside><main class="main"><header class="topbar"><button class="mobile-menu" id="menuButton" aria-label="Abrir menú">☰</button><div class="page-heading"><div class="eyebrow">PANEL DE CONTROL</div><h1 id="pageTitle">Resumen</h1></div><div class="top-actions"><span class="user-chip">${esc(profile.full_name||profile.email)}</span><button class="btn btn-ghost" id="refreshButton">Actualizar</button></div></header><div id="viewContent"></div><div class="notice">Primera versión: consulta segura del catálogo y existencias. Las operaciones que modifican inventario se habilitarán después de revisar y aprobar las funciones transaccionales y políticas de Supabase.</div></main></div><div id="toast" class="toast hidden" role="status"></div>`;
 root.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.view)));
 $('#logoutButton').addEventListener('click',async()=>{await db.auth.signOut();profile=null;showLogin();});
 $('#refreshButton').addEventListener('click',loadProducts);
 $('#menuButton').addEventListener('click',()=>$('#sidebar').classList.toggle('open'));
}
async function loadProducts(){
 const {data,error}=await db.from('products').select('id,name,slug,unit,price,sale_price,stock,active,image_url').order('name');
 if(error)throw error;products=data||[];renderView();
}
function navigate(view){activeView=view;root.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));$('#sidebar').classList.remove('open');renderView();}
function renderView(){
 const host=$('#viewContent');if(!host)return;
 if(activeView==='products'){renderProducts(host);return;}
 const active=products.filter(p=>p.active!==false).length,low=products.filter(p=>Number(p.stock)>0&&Number(p.stock)<=5).length,out=products.filter(p=>Number(p.stock)<=0).length,total=products.reduce((n,p)=>n+Math.max(0,Number(p.stock)||0),0);
 $('#pageTitle').textContent='Resumen';
 host.innerHTML=`<section class="welcome"><div><div class="eyebrow">INVENTARIO MV BICHOTA</div><h2>Control claro de tus existencias</h2><p>Catálogo conectado al mismo Supabase de la tienda online.</p></div><button class="btn btn-ghost" id="openProducts">Ver productos →</button></section><section class="stats"><article class="stat"><small>Productos registrados</small><strong>${products.length}</strong><span>Catálogo compartido</span></article><article class="stat"><small>Productos activos</small><strong>${active}</strong><span>Visibles en la tienda</span></article><article class="stat"><small>Poco inventario</small><strong>${low}</strong><span>Entre 1 y 5 unidades</span></article><article class="stat"><small>Agotados</small><strong>${out}</strong><span>Sin existencias</span></article></section><section class="panel"><div class="panel-head"><h2>Existencias registradas</h2><span class="muted">${total.toLocaleString('es')} unidades en total</span></div><p class="muted">El stock mostrado es el valor actual de la tabla products en Supabase. Esta primera versión no modifica existencias.</p></section>`;
 $('#openProducts').addEventListener('click',()=>navigate('products'));
}
function renderProducts(host){
 $('#pageTitle').textContent='Productos e inventario';
 host.innerHTML=`<section class="panel"><div class="panel-head"><div><h2>Catálogo compartido</h2><span class="muted">Datos leídos directamente desde Supabase</span></div><span class="pill ok">En línea</span></div><div class="toolbar"><input class="search-input" id="productSearch" type="search" placeholder="Buscar producto…"><span class="muted">${products.length} productos</span></div><div id="productTable"></div></section>`;
 const draw=(term='')=>{const rows=products.filter(p=>(p.name||'').toLocaleLowerCase('es').includes(term.toLocaleLowerCase('es')));$('#productTable').innerHTML=rows.length?`<div class="table-wrap"><table><thead><tr><th>PRODUCTO</th><th>PRECIO</th><th>EXISTENCIAS</th><th>ESTADO</th></tr></thead><tbody>${rows.map(p=>`<tr><td><div class="product">${p.image_url?`<img src="${esc(p.image_url)}" alt="">`:'<span class="brand-mark">MV</span>'}<span><b>${esc(p.name)}</b><small class="muted">${esc(p.unit||'unidad')}</small></span></div></td><td>${money(p.sale_price??p.price)}</td><td><b>${Number(p.stock||0)}</b></td><td><span class="pill ${p.active===false?'off':'ok'}">${p.active===false?'Oculto':'Activo'}</span></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No hay productos que coincidan con la búsqueda.</div>';};
 draw();$('#productSearch').addEventListener('input',e=>draw(e.target.value));
}
async function renderApp(){
 shell();try{await loadProducts();}catch(e){const host=$('#viewContent');if(host)host.innerHTML=`<div class="panel"><h2>No se pudo cargar el catálogo</h2><p class="muted">${esc(e.message)}</p><button class="btn btn-primary" id="retry">Reintentar</button></div>`;$('#retry')?.addEventListener('click',loadProducts);}
}
async function start(){
 try{if(typeof window.MV_getSupabaseClient!=='function')throw new Error('No se pudo cargar la configuración de Supabase.');db=window.MV_getSupabaseClient();const {data:{session},error}=await db.auth.getSession();if(error)throw error;if(!session){showLogin();return;}await verifyAccess();await renderApp();}
 catch(e){showLogin(e.message);}
}
if('serviceWorker' in navigator && location.protocol!=='file:'){window.addEventListener('load',()=>navigator.serviceWorker.register('./service-worker.js').catch(err=>console.warn('PWA no disponible:',err)));}
start();
})();