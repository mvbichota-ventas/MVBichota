/* MV Bichota — Centro de notificaciones del administrador. Solo lectura sobre Supabase. */
(function () {
'use strict';
const KEY='mvbichota.admin.notifications.v1',POLL=45000,$=s=>document.querySelector(s);
let sb=null,panel=null,badge=null,items=[],previousOrders=new Set(),initialized=false,timer=null,permission='default';
function state(){try{return JSON.parse(localStorage.getItem(KEY)||'{"read":[],"dismissed":[]}')}catch(_){return{read:[],dismissed:[]}}}
function save(s){try{localStorage.setItem(KEY,JSON.stringify(s))}catch(_){}}
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function age(v){const t=Date.parse(v||'');return Number.isFinite(t)?Math.max(0,(Date.now()-t)/60000):null}
function add(a,x){if(!a.some(y=>y.id===x.id))a.push(x)}
function build(products,orders,settings){
 const a=[];
 products.forEach(p=>{
  const stock=Number(p.stock||0);
  if(p.active&&stock<=0)add(a,{id:'stock-out:'+p.id,level:'critical',icon:'📦',title:'Producto agotado',message:p.name+' · Stock: 0',target:'products'});
  else if(p.active&&stock>0&&stock<=5)add(a,{id:'stock-low:'+p.id,level:'warning',icon:'⚠️',title:'Stock bajo',message:p.name+' · Quedan '+stock+' unidades',target:'products'});
  if(p.active&&(!p.image_url||!String(p.image_url).trim()))add(a,{id:'product-image:'+p.id,level:'info',icon:'🖼️',title:'Producto sin fotografía',message:p.name,target:'products'});
  if(p.active&&(!Number.isFinite(Number(p.price))||Number(p.price)<=0))add(a,{id:'product-price:'+p.id,level:'critical',icon:'💲',title:'Revisar precio del producto',message:p.name+' · Precio no válido',target:'products'});
  if(p.active&&!p.category_id)add(a,{id:'product-category:'+p.id,level:'info',icon:'🗂️',title:'Producto sin categoría',message:p.name,target:'products'});
 });
 orders.forEach(o=>{
  const mins=age(o.created_at),number=o.order_number||o.id;
  if(o.status==='pending')add(a,{id:'order-pending:'+o.id,level:'critical',icon:'🛍️',title:'Pedido pendiente de confirmar',message:'Pedido #'+number+' · '+(o.customer_name||'Cliente')+' · $'+Number(o.total||0).toFixed(2),target:'orders',ageLabel:mins!==null&&mins>=30?'Lleva '+Math.floor(mins)+' min pendiente':'Requiere confirmación'});
  if(['processing','shipped'].includes(o.status)&&mins!==null&&mins>=1440)add(a,{id:'order-followup:'+o.id,level:'warning',icon:'🚚',title:o.status==='shipped'?'Entrega por revisar':'Pedido en preparación',message:'Pedido #'+number+' · '+(o.customer_name||'Cliente'),target:'orders',ageLabel:'Registrado hace más de 24 horas'});
 });
 const entry=settings.find(x=>x.setting_key==='daily_offers');
 if(entry){let c=entry.setting_value||{};if(typeof c==='string'){try{c=JSON.parse(c)}catch(_){c={}}}
  const count=Array.isArray(c.products)?c.products.length:0,end=Date.parse(c.endsAt||''),hours=Number.isFinite(end)?(end-Date.now())/3600000:null;
  if(c.active&&count&&hours!==null&&hours>0&&hours<=24)add(a,{id:'offer-ending:'+c.endsAt,level:'warning',icon:'🏷️',title:'Oferta próxima a finalizar',message:'La promoción termina en '+Math.max(1,Math.ceil(hours))+' h',target:'daily-offers'});
  else if(c.active&&count&&hours!==null&&hours<=0)add(a,{id:'offer-expired:'+c.endsAt,level:'info',icon:'🏷️',title:'Oferta finalizada',message:'Revisa la promoción del día',target:'daily-offers'});
 }
 const rank={critical:0,warning:1,info:2};return a.sort((x,y)=>rank[x.level]-rank[y.level]);
}
function updateBadge(){if(!badge)return;const s=state(),unread=items.filter(x=>!s.read.includes(x.id)&&!s.dismissed.includes(x.id)).length,critical=items.filter(x=>x.level==='critical'&&!s.read.includes(x.id)&&!s.dismissed.includes(x.id)).length;badge.textContent=unread>99?'99+':String(unread);badge.hidden=!unread;$('#adminNotificationButton')?.classList.toggle('has-alerts',unread>0);$('#adminNotificationSummary').textContent=unread+' sin leer · '+critical+' críticas'}
function render(){if(!panel)return;const s=state(),visible=items.filter(x=>!s.dismissed.includes(x.id)),list=$('#adminNotificationList');list.innerHTML=visible.length?visible.map(x=>{const read=s.read.includes(x.id);return '<article class="admin-notification-item level-'+x.level+(read?' is-read':'')+'"><span class="admin-notification-icon">'+x.icon+'</span><div class="admin-notification-copy"><div class="admin-notification-title-row"><strong>'+esc(x.title)+'</strong>'+(!read?'<i class="admin-notification-unread"></i>':'')+'</div><p>'+esc(x.message)+'</p>'+(x.ageLabel?'<small>'+esc(x.ageLabel)+'</small>':'')+'<div class="admin-notification-actions"><button data-notification-go="'+x.target+'" data-notification-id="'+esc(x.id)+'">Ver detalle</button><button data-notification-read="'+esc(x.id)+'">'+(read?'Leída':'Marcar leída')+'</button><button data-notification-dismiss="'+esc(x.id)+'">Descartar</button></div></div></article>'}).join(''):'<div class="admin-notification-empty"><span>✓</span><strong>Todo al día</strong><p>No hay alertas pendientes en este momento.</p></div>';updateBadge()}
function toggle(force){if(!panel)return;const open=typeof force==='boolean'?force:panel.hidden;panel.hidden=!open;$('#adminNotificationButton')?.setAttribute('aria-expanded',String(open))}
function setup(){const top=$('.topbar');if(!top||$('#adminNotificationButton'))return;const b=document.createElement('button');b.type='button';b.id='adminNotificationButton';b.className='admin-notification-button';b.setAttribute('aria-label','Abrir notificaciones');b.setAttribute('aria-expanded','false');b.innerHTML='<span aria-hidden="true">🔔</span><span class="admin-notification-count" id="adminNotificationCount">0</span>';top.insertBefore(b,$('[data-theme-toggle]')||null);badge=$('#adminNotificationCount');
 panel=document.createElement('section');panel.id='adminNotificationPanel';panel.className='admin-notification-panel';panel.hidden=true;panel.setAttribute('aria-label','Centro de notificaciones');panel.innerHTML='<div class="admin-notification-head"><div><p class="eyebrow">MV BICHOTA</p><h2>Notificaciones</h2><p class="admin-notification-summary" id="adminNotificationSummary">Revisando actividad…</p></div><button type="button" class="admin-notification-close" aria-label="Cerrar">×</button></div><div class="admin-notification-tools"><button data-notification-action="read-all">Marcar todas como leídas</button><button data-notification-action="browser">Activar avisos del navegador</button></div><div class="admin-notification-list" id="adminNotificationList"><p class="admin-notification-empty">Cargando…</p></div><p class="admin-notification-foot">Actualización automática cada 45 segundos. El estado de lectura se guarda en este dispositivo.</p>';document.body.appendChild(panel);
 b.addEventListener('click',()=>toggle());$('.admin-notification-close',panel).addEventListener('click',()=>toggle(false));panel.addEventListener('click',clickPanel);
 document.addEventListener('keydown',e=>{if(e.key==='Escape')toggle(false)});document.addEventListener('click',e=>{if(!panel.hidden&&!panel.contains(e.target)&&!b.contains(e.target))toggle(false)});
}
function clickPanel(e){const b=e.target.closest('button');if(!b)return;const s=state();
 if(b.dataset.notificationAction==='read-all'){s.read=Array.from(new Set(s.read.concat(items.map(x=>x.id))));save(s);render();return}
 if(b.dataset.notificationAction==='browser'){if(!('Notification'in window)){b.textContent='Navegador no compatible';return}Notification.requestPermission().then(p=>{permission=p;b.textContent=p==='granted'?'Avisos activados':'Permiso no concedido'}).catch(()=>b.textContent='No se pudo activar');return}
 if(b.dataset.notificationRead){s.read=Array.from(new Set(s.read.concat(b.dataset.notificationRead)));save(s);render();return}
 if(b.dataset.notificationDismiss){s.dismissed=Array.from(new Set(s.dismissed.concat(b.dataset.notificationDismiss)));save(s);render();return}
 if(b.dataset.notificationGo){const item=items.find(x=>x.id===b.dataset.notificationId);if(item){s.read=Array.from(new Set(s.read.concat(item.id)));save(s)}const target=b.dataset.notificationGo;toggle(false);document.querySelector('[data-view="'+target+'"]')?.click();render()}
}
function browserNotice(item){if(permission!=='granted'||!('Notification'in window)||document.visibilityState==='visible')return;try{new Notification(item.title,{body:item.message,tag:item.id,icon:'./icons/icon-192.png'})}catch(_){}}
async function refresh(){if(!sb)return;const session=await sb.auth.getSession();if(!session.data?.session)return;
 const results=await Promise.all([sb.from('products').select('id,name,price,stock,active,category_id,image_url'),sb.from('orders').select('id,order_number,customer_name,total,status,created_at').order('created_at',{ascending:false}).limit(200),sb.from('store_settings').select('setting_key,setting_value').eq('setting_key','daily_offers')]);
 results.forEach(r=>{if(r.error)throw r.error});const orders=results[1].data||[],next=build(results[0].data||[],orders,results[2].data||[]),ids=new Set(orders.map(o=>String(o.id)));
 if(initialized)orders.forEach(o=>{if(!previousOrders.has(String(o.id))){const found=next.find(x=>x.id==='order-pending:'+o.id);if(found)browserNotice(found)}});
 previousOrders=ids;items=next;initialized=true;render();
}
async function start(){if(location.pathname.endsWith('admin-login.html')||!window.MV_getSupabaseClient)return;sb=window.MV_getSupabaseClient();const session=await sb.auth.getSession();if(!session.data?.session)return;const profile=await sb.from('profiles').select('is_admin').eq('id',session.data.session.user.id).maybeSingle();if(profile.error||!profile.data?.is_admin)return;setup();if(!panel)return;if('Notification'in window&&Notification.permission==='granted')permission='granted';await refresh();timer=window.setInterval(()=>{if(document.visibilityState==='visible')refresh().catch(e=>console.warn('[MV Bichota notificaciones]',e))},POLL);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')refresh().catch(e=>console.warn('[MV Bichota notificaciones]',e))});window.addEventListener('beforeunload',()=>{if(timer)clearInterval(timer)})}
document.addEventListener('DOMContentLoaded',()=>window.setTimeout(()=>start().catch(e=>console.warn('[MV Bichota notificaciones]',e)),0));
})();