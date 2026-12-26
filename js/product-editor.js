/* MV Bichota product editor integration. Keeps the existing admin controller and dialog. */
(function(){
'use strict';
const BUCKET='product-images',MAX_FILE=8*1024*1024,ALLOWED=new Set(['image/jpeg','image/png','image/webp']);
const $=s=>document.querySelector(s),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let sb,items=[],editing=null,dragged=-1,cupPriceSupported=null,unitsPerSaleSupported=null,productVariantsSupported=null,productVariantMediaSupported=null,productVariantMultiplierSupported=null,productVariantUnitsSupported=null,productVariants=[],variantMultiplierMode=false,selectedIndex=0;
function makeSlug(value){return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')}
async function uniqueSlug(name,currentId){const base=makeSlug(name);if(!base)throw Error('El nombre no produce un identificador válido.');let candidate=base,n=2;while(true){let query=sb.from('products').select('id').eq('slug',candidate).limit(1);if(currentId)query=query.neq('id',currentId);const {data,error}=await query;if(error)throw error;if(!data?.length)return candidate;candidate=base+'-'+n++}}
function describeError(error){return [error?.message,error?.code&&'Código: '+error.code,error?.details&&'Detalles: '+error.details,error?.hint&&'Sugerencia: '+error.hint].filter(Boolean).join(' | ')||'Error desconocido de Supabase'}
function toast(text,error=false){const el=$('#toast');if(!el)return;el.textContent=text;el.className='toast show'+(error?' error':'');setTimeout(()=>el.className='toast',3600)}
function parseImages(p){let list=Array.isArray(p.images)?p.images:[];list=list.map(x=>typeof x==='string'?{url:x}:x).filter(x=>x&&x.url);if(p.image_url&&!list.some(x=>x.url===p.image_url))list.unshift({url:p.image_url});return list.map(x=>({url:x.url,file:null,removed:false,originalUrl:x.url,originalFile:null,backgroundProcessed:false}))}
function field(label,name,value='',type='text',extra=''){return `<label class="field ${extra}"><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${type==='number'?'step="0.01"':''}></label>`}
function createVariantUuid(){if(window.crypto&&typeof window.crypto.randomUUID==='function')return window.crypto.randomUUID();return'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{const r=Math.random()*16|0;return(c==='x'?r:(r&3|8)).toString(16)})}
function refreshVariantCalculatedPrices(){const base=Number($('#editorFields [name=price]')?.value||0);$('#productVariantRows')?.querySelectorAll('[data-variant-row]').forEach(row=>{const multiplier=Number(row.querySelector('[data-v-multiplier]')?.value||0),price=row.querySelector('[data-v-price]');if(price)price.value=Number.isInteger(multiplier)&&multiplier>0?(base*multiplier).toFixed(2):''})}
function syncRequiredMultiplierBase(){
 const box=$('#productVariantRows');if(!box)return;
 box.querySelectorAll('[data-variant-row]').forEach(row=>{
  const multiplier=Number(row.querySelector('[data-v-multiplier]')?.value||0);
  const active=row.querySelector('[data-v-active]');
  const isActiveBase=variantMultiplierMode&&multiplier===1&&!!active?.checked;
  const remove=row.querySelector('[data-remove-variant]');
  if(remove){remove.disabled=isActiveBase;remove.title=isActiveBase?'La presentación activa de 1 unidad es obligatoria en el cálculo automático.':'';}
  if(active){active.disabled=isActiveBase;active.title=isActiveBase?'La presentación activa de 1 unidad es obligatoria en el cálculo automático.':'';}
 });
}
function syncManualUnitBasePrice(){if(variantMultiplierMode)return;const row=Array.from($('#productVariantRows')?.querySelectorAll('[data-variant-row]')||[]).find(item=>Number(item.querySelector('[data-v-units]')?.value)===1);const source=row?.querySelector('[data-v-price]'),target=$('#editorFields [name=price]');if(source&&target&&source.value!=='')target.value=source.value}
function renderVariantPriceFields(v){
 if(variantMultiplierMode)return '<label class="field"><span>Unidades *</span><input data-v-multiplier type="number" min="1" max="1000" step="1" value="'+esc(v.quantity_multiplier??v.units_in_presentation??'')+'" placeholder="Ej.: 6"></label><label class="field"><span>Precio USD calculado</span><input data-v-price type="number" min="0" step="0.01" value="'+esc(v.price??'')+'" readonly><small>Precio de una unidad × unidades incluidas.</small></label><label class="field"><span>Precio CUP (opcional)</span><input data-v-cup type="number" min="0" step="0.01" value="'+esc(v.price_cup??'')+'"></label>';
 return '<label class="field"><span>Unidades *</span><input data-v-units type="number" min="1" max="1000" step="1" value="'+esc(v.units_in_presentation??v.quantity_multiplier??'')+'" placeholder="Ej.: 6" '+(productVariantUnitsSupported?'':'disabled')+'><small>'+(productVariantUnitsSupported?'Cantidad de unidades dentro de esta presentación.':'Requiere la nueva migración de presentaciones.')+'</small></label><label class="field"><span>Precio (USD) *</span><input data-v-price type="number" min="0" step="0.01" value="'+esc(v.price??'')+'"></label><label class="field"><span>Precio (CUP, opcional)</span><input data-v-cup type="number" min="0" step="0.01" value="'+esc(v.price_cup??'')+'"></label><label class="field"><span>Precio promocional (USD, opcional)</span><input data-v-sale type="number" min="0" step="0.01" value="'+esc(v.sale_price??'')+'"></label>';
}
function renderProductVariantRows(){
 const box=$('#productVariantRows');if(!box)return;
 box.innerHTML=productVariants.length?productVariants.map((v,i)=>`
  <article class="product-variant-row" data-variant-row data-id="${esc(v.id||'')}">
   <div class="product-variant-row__head"><b>Presentación ${i+1}</b><button type="button" class="small-btn danger" data-remove-variant>${v.id?'Desactivar':'Quitar'}</button></div>
   <div class="product-variant-row__grid">
    <label class="field full-field"><span>Título que verá el cliente *</span><input data-v-name maxlength="80" value="${esc(v.name||'')}" placeholder="Ej.: Paquete de 6 unidades"></label>
    <input type="hidden" data-v-unit value="${esc(v.unit||'unidad')}">
    ${renderVariantPriceFields(v)}
    <label class="field"><span>Existencias de esta presentación</span><input data-v-stock type="number" min="0" step="1" value="${esc(v.stock??0)}"></label>
    <label class="field"><span>SKU (opcional)</span><input data-v-sku maxlength="80" value="${esc(v.sku||'')}" placeholder="Código interno"></label>
    <label class="field"><span>Orden de visualización</span><input data-v-sort type="number" step="1" value="${esc(v.sort_order??i)}"></label>
    <label class="field full-field"><span>Descripción adicional (opcional)</span><textarea data-v-description maxlength="2000" placeholder="Si queda vacío se utilizará la descripción general del producto.">${esc(v.description||'')}</textarea></label>
    <label class="field full-field"><span>Imagen propia de la presentación (opcional)</span><input data-v-image-url type="text" value="${esc(v.image_url||'')}" placeholder="Se asigna al subir una imagen" readonly><input data-v-image-file type="file" accept="image/jpeg,image/png,image/webp"><small>Se guarda en el bucket actual product-images. Si no se indica, se usa la imagen principal.</small><img data-v-image-preview src="${esc(v.image_url||'')}" alt="" ${v.image_url?'':'hidden'} style="max-width:110px;max-height:110px;object-fit:contain;border-radius:8px;margin-top:8px"></label>
   </div>
   <div class="product-variant-switches">
    <label class="product-switch product-variant-hot"><input type="checkbox" data-v-featured ${v.is_featured===true?'checked':''}><span><b>HOT · Más vendido</b><small>Identifica esta opción como la más vendida. Solo una por producto.</small></span></label>
    <label class="product-switch product-variant-active"><input type="checkbox" data-v-active ${v.active!==false?'checked':''}><span><b>Presentación activa</b><small>Se muestra en el selector de tamaños del producto.</small></span></label>
    <label class="product-switch product-variant-available"><input type="checkbox" data-v-available ${v.is_available!==false?'checked':''}><span><b>Disponible para comprar</b><small>Puedes pausar solo esta presentación. El stock cero siempre bloquea la compra.</small></span></label>
   </div>
  </article>`).join(''):'<p class="hint">Todavía no has agregado presentaciones.</p>';
 box.querySelectorAll('[data-remove-variant]').forEach(button=>button.addEventListener('click',()=>{
  const row=button.closest('[data-variant-row]');const index=Array.from(box.querySelectorAll('[data-variant-row]')).indexOf(row);
  if(index>=0){productVariants.splice(index,1);renderProductVariantRows();}
 }));
 box.querySelectorAll('[data-v-featured]').forEach(input=>input.addEventListener('change',()=>{
  if(input.checked)box.querySelectorAll('[data-v-featured]').forEach(other=>{if(other!==input)other.checked=false;});
 }));
 box.querySelectorAll('[data-v-active]').forEach(input=>input.addEventListener('change',()=>{
  if(!input.checked){const featured=input.closest('[data-variant-row]')?.querySelector('[data-v-featured]');if(featured)featured.checked=false;}
  syncRequiredMultiplierBase();
 }));
 box.querySelectorAll('[data-v-image-file]').forEach(input=>input.addEventListener('change',()=>{
  const file=input.files?.[0],preview=input.closest('label')?.querySelector('[data-v-image-preview]');
  if(preview&&file){if(preview.dataset.objectUrl)URL.revokeObjectURL(preview.dataset.objectUrl);preview.dataset.objectUrl=URL.createObjectURL(file);preview.src=preview.dataset.objectUrl;preview.hidden=false;}
 }));
 box.querySelectorAll('[data-v-image-url]').forEach(input=>input.addEventListener('input',()=>{
  const preview=input.closest('label')?.querySelector('[data-v-image-preview]');
  if(preview&&!input.closest('label')?.querySelector('[data-v-image-file]')?.files?.length){preview.src=input.value;preview.hidden=!input.value;}
 }));
 box.querySelectorAll('[data-v-multiplier]').forEach(input=>input.addEventListener('input',()=>{refreshVariantCalculatedPrices();syncRequiredMultiplierBase();}));
 box.querySelectorAll('[data-v-units],[data-v-price]').forEach(input=>input.addEventListener('input',()=>{syncManualUnitBasePrice();syncProductVariantMode()}));
 refreshVariantCalculatedPrices();
 syncManualUnitBasePrice();
 syncProductVariantMode();
 syncRequiredMultiplierBase();
}
function syncProductVariantMode(){
 const checkbox=$('#productHasVariants'),editor=$('#productVariantsEditor'),productAvailability=$('[data-product-availability-switch]'),comboField=$('.allow-combo-field'),multiplierToggle=$('#productVariantMultiplierMode');
 if(!checkbox||!editor)return;
 editor.hidden=!checkbox.checked;
 if(productAvailability)productAvailability.hidden=checkbox.checked;
 if(comboField)comboField.hidden=checkbox.checked;
 if(multiplierToggle)multiplierToggle.disabled=!checkbox.checked||!productVariantMultiplierSupported||!productVariantMediaSupported;
 const basePriceInput=$('#editorFields [name=price]');
 const hasManualUnitRow=!!$('#productVariantRows [data-v-units]')&&Array.from($('#productVariantRows')?.querySelectorAll('[data-v-units]')||[]).some(input=>input.value!=='');
 if(basePriceInput){basePriceInput.readOnly=checkbox.checked&&!variantMultiplierMode&&productVariantUnitsSupported&&hasManualUnitRow;basePriceInput.title=basePriceInput.readOnly?'El precio principal se toma de la presentación de 1 unidad.':'';}
 syncRequiredMultiplierBase();
}
window.MV_OPEN_PRODUCT_EDITOR=async function(product){
 editing=product||null;items=product?parseImages(product):[];productVariants=[];selectedIndex=0;
 const needsProductSchemaProbe=cupPriceSupported===null||unitsPerSaleSupported===null;
 const [categoryResult,productSchemaProbe,variantProbe,variantMediaProbe,variantMultiplierProbe,variantUnitsProbe]=await Promise.all([
  sb.from('categories').select('id,name').order('sort_order'),
  needsProductSchemaProbe?sb.from('products').select('*').limit(1):Promise.resolve({data:[],error:null}),
  productVariantsSupported===null?sb.from('product_variants').select('id').limit(1):Promise.resolve({error:productVariantsSupported?null:new Error('product_variants todavía no está disponible')}),
  productVariantMediaSupported===null?sb.from('product_variants').select('description,image_url,is_featured').limit(1):Promise.resolve({error:productVariantMediaSupported?null:new Error('La ampliación de presentaciones todavía no está disponible')}),
  productVariantMultiplierSupported===null?sb.from('product_variants').select('quantity_multiplier').limit(1):Promise.resolve({error:productVariantMultiplierSupported?null:new Error('El cálculo automático por unidad todavía no está disponible')}),
  productVariantUnitsSupported===null?sb.from('product_variants').select('units_in_presentation').limit(1):Promise.resolve({error:productVariantUnitsSupported?null:new Error('El campo de unidades todavía no está disponible')})
 ]);
 const {data,error}=categoryResult;if(error)throw error;
 if(productSchemaProbe.error)throw productSchemaProbe.error;
 const productSchemaRow=productSchemaProbe.data?.[0]||{};
 if(cupPriceSupported===null)cupPriceSupported=Object.prototype.hasOwnProperty.call(productSchemaRow,'price_cup');
 if(unitsPerSaleSupported===null)unitsPerSaleSupported=Object.prototype.hasOwnProperty.call(productSchemaRow,'units_per_sale');
 if(productVariantsSupported===null)productVariantsSupported=!variantProbe.error;
 if(productVariantMediaSupported===null)productVariantMediaSupported=productVariantsSupported&&!variantMediaProbe.error;
 if(productVariantMultiplierSupported===null)productVariantMultiplierSupported=productVariantsSupported&&!variantMultiplierProbe.error;
 if(productVariantUnitsSupported===null)productVariantUnitsSupported=productVariantsSupported&&!variantUnitsProbe.error;
 if(product&&productVariantsSupported){
  const result=await sb.rpc('get_admin_product_variants',{p_product_id:product.id});
  if(result.error)throw result.error;productVariants=Array.isArray(result.data)?result.data:[];
 }
 variantMultiplierMode=productVariants.length>0&&productVariants.some(v=>v.quantity_multiplier!=null);
 const cats=data||[];const cupPriceField=cupPriceSupported?field('Precio CUP','price_cup',product?.price_cup??'','number'):'';$('#editorTitle').textContent=product?'Editar producto':'Nuevo producto';$('#editor').dataset.type='product';$('#editor').dataset.id=product?.id||'';
 const fields=$('#editorFields');fields.className='form-grid product-editor-grid';fields.innerHTML=`
 <section class="product-form-section image-section"><div class="section-title"><div><h3>Fotografías</h3><p>JPG, PNG o WEBP · Máximo 8 MB · Se convierte a WEBP al guardar</p></div><span class="image-count" id="imageCount"></span></div><div class="product-image-drop" id="productDrop" tabindex="0"><strong>Arrastra las fotos aquí</strong><span>o elige cámara, galería o archivos</span><div class="image-source-actions"><button type="button" class="btn ghost" data-pick="camera">Cámara</button><button type="button" class="btn ghost" data-pick="gallery">Galería</button><button type="button" class="btn ghost" data-pick="files">Desde computadora</button></div><input hidden id="imageInput" type="file" accept="image/jpeg,image/png,image/webp" multiple><input hidden id="cameraInput" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></div><div class="image-preview-heading"><b>Vista previa</b><small>La primera fotografía será la portada del producto</small></div><div id="imagePreviewStage" class="image-preview-stage"><div class="image-preview-empty"><span>▧</span><b>Sin fotografías todavía</b><small>Agrega una imagen para ver la presentación</small></div></div><div class="product-ai-background"><div class="product-ai-heading"><b>Edición de fondo con IA</b><span>Procesamiento local</span></div><div class="product-ai-actions"><button type="button" class="btn ghost" id="removeProductBackground" disabled>Eliminar fondo</button><button type="button" class="btn ghost" id="whiteProductBackground" disabled>Colocar fondo blanco</button><button type="button" class="btn ghost" id="restoreProductBackground" disabled>Restaurar original</button></div><small id="productAiStatus">Selecciona una fotografía. La primera vez se descargará el modelo de IA (~44 MB); después quedará en la caché del navegador.</small></div><div id="imageProgress" class="image-progress" hidden><span></span></div><div class="image-gallery-heading"><b>Galería de fotografías</b><small>Selecciona, arrastra para ordenar o utiliza las herramientas</small></div><div id="imageGallery" class="product-image-gallery"></div></section>
 <section class="product-form-section"><h3>Información del producto</h3><div class="form-grid"><label class="field full-field"><span>Procedencia del producto</span><select name="inventory_scope"><option value="unclassified" ${(product?.inventory_scope||"unclassified")==="unclassified"?"selected":""}>Pendiente de clasificar</option><option value="mv_bichota" ${product?.inventory_scope==="mv_bichota"?"selected":""}>Producto de MV Bichota</option><option value="external_supplier" ${product?.inventory_scope==="external_supplier"?"selected":""}>Producto de otro proveedor</option></select><small>Solo los productos de MV Bichota podrán ser modificados por el inventario.</small></label>${field('Nombre *','name',product?.name||'','text','full-field')}<label class="field full-field"><span>Descripción</span><textarea name="description">${esc(product?.description||'')}</textarea></label>${field('Precio *','price',product?.price??'','number')}${field('Precio promocional USD','sale_price',product?.sale_price??'','number')}${cupPriceField}<label class="field"><span>Categoría</span><select name="category_id"><option value="">Sin categoría</option>${cats.map(c=>`<option value="${esc(c.id)}" ${product?.category_id===c.id?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label>${(()=>{const units=['unidad','pieza','caja','paquete','bolsa','libra','kg','gramo','litro','ml','galón','botella','lata','frasco','docena','media docena','bandeja','cartón','saco','fardo','bulto','cubeta','tubo','rollo','metro','centímetro','par','sobre','blíster','barra','tableta','manojo','racimo','kit','juego','porción'];const current=String(product?.unit||'unidad');const known=units.includes(current);const selected=known?current:'__custom__';return '<label class="field"><span>Unidad de venta</span><select name="unit">'+units.map(u=>'<option value="'+esc(u)+'" '+(u===selected?'selected':'')+'>'+esc(u.charAt(0).toUpperCase()+u.slice(1))+'</option>').join('')+'<option value="__custom__" '+(!known?'selected':'')+'>Otra unidad (personalizada)</option></select></label><label class="field full-field" data-custom-unit-field '+(known?'style="display:none"':'')+'><span>Especifica la unidad</span><input name="unit_custom" type="text" maxlength="40" value="'+esc(known?'':current)+'" placeholder="Ej.: paquete de 10 lb, caja de 24 unidades"></label>'})()}${field('Cantidad por unidad de venta','units_per_sale',product?.units_per_sale??1,'number')}<small class="full-field">Ej.: un paquete de 10 dulces. El stock cuenta paquetes disponibles, no dulces individuales.</small>${field('Existencias','stock',product?.stock??0,'number')}${field('Orden','sort_order',product?.sort_order??0,'number')}${field('Orden de destacados','featured_order',product?.featured_order??0,'number')}</div></section>
 <section class="product-form-section product-variants-section">
 <div class="section-title"><div><h3>Presentación de producto</h3><p>Añade las opciones que verá el cliente: unidades, título, precios por moneda y descripción adicional.</p></div></div>
 <label class="product-switch"><input type="checkbox" id="productHasVariants" ${productVariants.some(v=>v.active===true)?'checked':''} ${productVariantsSupported?'':'disabled'}><span><b>Este producto tiene varias presentaciones</b><small>Activa esta opción para añadir tamaños, paquetes o cantidades diferentes.</small></span></label>
 <p class="hint full-field" data-variant-feature-note>${productVariantsSupported?'Las presentaciones se venden de forma independiente y se identifican en el carrito y en el pedido.':'La tabla de presentaciones todavía no existe en Supabase. Aplica primero la migración incluida en este Pull Request.'}</p>
 <p class="hint full-field">${productVariantMediaSupported?'Cada presentación puede tener descripción, imagen y estado destacado propios.':'Las imágenes, descripciones y el destacado necesitan la migración complementaria de esta ampliación.'}</p>
 <label class="product-switch"><input type="checkbox" id="productVariantMultiplierMode" ${variantMultiplierMode?'checked':''} ${productVariantMultiplierSupported&&productVariantMediaSupported?'':'disabled'}><span><b>Calcular automáticamente los precios por unidades</b><small>Desactivado: introduces el precio USD/CUP de cada opción. Activado: el precio USD se calcula desde el precio de una unidad.</small></span></label>
 <p class="hint full-field">${productVariantMultiplierSupported?'En este modo el precio de cada presentación se calcula automáticamente y se actualiza cuando cambias el precio unitario.':'El cálculo automático necesita la migración adicional de multiplicadores.'}</p>
 <p class="hint full-field">La presentación de 1 unidad conserva el precio principal de la tarjeta. En cálculo automático, esa fila debe permanecer activa; el editor la protegerá para evitar desactivarla o eliminarla accidentalmente.</p>
 <p class="hint full-field">Los productos con varias presentaciones no se podrán incluir en combos personalizados hasta que el constructor de combos permita elegir una presentación concreta.</p>
 <div id="productVariantsEditor" ${productVariants.some(v=>v.active===true)?'':'hidden'}>
  <div id="productVariantRows"></div>
  <button type="button" class="btn ghost" id="addProductVariant" ${productVariantsSupported?'':'disabled'}>＋ Agregar presentación</button>
 </div>
</section>
<section class="product-form-section"><h3>Disponibilidad y visibilidad</h3><div class="product-switches"><label class="product-switch" data-product-availability-switch><input type="checkbox" name="is_available" ${product?.is_available!==false?'checked':''}><span><b>Disponible para comprar</b><small>La existencia cero también bloquea la compra.</small></span></label><label class="product-switch"><input type="checkbox" name="active" ${product?.active!==false?'checked':''}><span><b>Visible en la tienda</b><small>Independiente de la disponibilidad.</small></span></label></div><div class="form-grid">${field('Destacado','featured','','checkbox')}${field('Permitir en combos','allow_in_combo','','checkbox','allow-combo-field')}</div></section>`;
 const form=$('#editorForm');
 renderProductVariantRows();
 if(!productVariantMediaSupported)$('#productVariantRows')?.querySelectorAll('[data-v-description],[data-v-image-url],[data-v-image-file],[data-v-featured]').forEach(input=>{input.disabled=true;input.title='Aplica la migración complementaria de presentaciones para habilitar este campo.';});
 if(!productVariantUnitsSupported)$('#productVariantRows')?.querySelectorAll('[data-v-units]').forEach(input=>{input.disabled=true;input.title='Aplica la migración adicional para habilitar el número de unidades por presentación.';});
 const variantToggle=$('#productHasVariants');if(variantToggle)variantToggle.addEventListener('change',syncProductVariantMode);
 const multiplierToggle=$('#productVariantMultiplierMode');if(multiplierToggle)multiplierToggle.addEventListener('change',()=>{variantMultiplierMode=multiplierToggle.checked;if(variantMultiplierMode&&!productVariants.length){const unitSelect=fields.querySelector('[name=unit]'),productUnit=unitSelect?.value==='__custom__'?(fields.querySelector('[name=unit_custom]')?.value||'unidad'):(unitSelect?.value||'unidad');productVariants=[1,6,12,24].map((n,index)=>({id:createVariantUuid(),name:n===1?'1 unidad':n+' unidades',unit:productUnit,price:Number(fields.querySelector('[name=price]')?.value||0)*n,price_cup:null,sale_price:null,stock:0,sku:null,description:null,image_url:null,is_featured:n===1,active:true,is_available:true,sort_order:index,quantity_multiplier:n,units_in_presentation:null}));}renderProductVariantRows();});
 $('#editorFields [name=price]')?.addEventListener('input',refreshVariantCalculatedPrices);
 $('#addProductVariant')?.addEventListener('click',()=>{const unitSelect=fields.querySelector('[name=unit]'),productUnit=unitSelect?.value==='__custom__'?(fields.querySelector('[name=unit_custom]')?.value||'unidad'):(unitSelect?.value||'unidad');const suggested=variantMultiplierMode?([1,6,12,24].find(n=>!productVariants.some(v=>Number(v.quantity_multiplier)===n))||null):([1,6,12,24].find(n=>!productVariants.some(v=>Number(v.units_in_presentation)===n))||null);const baseUnitPrice=Number(fields.querySelector('[name=price]')?.value||0);productVariants.push({id:createVariantUuid(),name:suggested?(suggested===1?'1 unidad':suggested+' unidades'):'',unit:productUnit,price:variantMultiplierMode&&suggested?baseUnitPrice*suggested:(suggested===1?baseUnitPrice:''),price_cup:null,sale_price:null,stock:0,active:true,is_available:true,sort_order:productVariants.length,is_featured:!productVariants.some(v=>v.is_featured),quantity_multiplier:variantMultiplierMode?suggested:null,units_in_presentation:variantMultiplierMode?null:suggested});renderProductVariantRows();syncProductVariantMode();});
 syncProductVariantMode();
 const unitsInput=fields.querySelector('[name=units_per_sale]');if(unitsInput){unitsInput.min='1';unitsInput.step='1';if(!unitsPerSaleSupported){unitsInput.disabled=true;unitsInput.title='Aplica primero la migración de Supabase incluida en este Pull Request.';const note=unitsInput.closest('.field')?.querySelector('small');if(note)note.textContent='Campo pendiente: aplica primero la migración de Supabase incluida en este Pull Request.';}}const unitSelect=fields.querySelector('[name=unit]'),customUnitField=fields.querySelector('[data-custom-unit-field]');const syncCustomUnit=()=>{if(customUnitField)customUnitField.style.display=unitSelect.value==='__custom__'?'':'none'};unitSelect.addEventListener('change',syncCustomUnit);syncCustomUnit();if(product){fields.querySelector('[name=featured]').checked=!!product.featured;fields.querySelector('[name=allow_in_combo]').checked=product.allow_in_combo!==false}else fields.querySelector('[name=allow_in_combo]').checked=true;
 form.querySelector('.editor-actions .primary').textContent='Guardar producto';wireGallery();renderGallery();$('#editor').showModal();};
function wireGallery(){const drop=$('#productDrop'),input=$('#imageInput'),camera=$('#cameraInput');$('#editorFields').querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=> (b.dataset.pick==='camera'?camera:input).click());input.onchange=()=>{addFiles(input.files);input.value=''};camera.onchange=()=>{addFiles(camera.files);camera.value=''};$('#removeProductBackground').onclick=()=>processSelectedBackground('transparent');$('#whiteProductBackground').onclick=()=>processSelectedBackground('white');$('#restoreProductBackground').onclick=restoreSelectedBackground;['dragenter','dragover'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add('is-over')}));['dragleave','drop'].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.remove('is-over')}));drop.addEventListener('drop',e=>addFiles(e.dataTransfer.files));drop.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();input.click()}})}
function addFiles(files){for(const file of Array.from(files||[])){if(!ALLOWED.has(file.type)){toast('Formato no admitido. Usa JPG, PNG o WEBP.',true);continue}if(file.size>MAX_FILE){toast('Cada imagen debe pesar 8 MB o menos.',true);continue}const url=URL.createObjectURL(file);items.push({url,file,removed:false,originalUrl:url,originalFile:null,backgroundProcessed:false})}renderGallery()}
function renderGallery(){
 const box=$('#imageGallery'),stage=$('#imagePreviewStage');if(!box||!stage)return;
 const visible=items.filter(x=>!x.removed);
 if(selectedIndex>=visible.length)selectedIndex=Math.max(0,visible.length-1);
 $('#imageCount').textContent=`${visible.length} foto${visible.length===1?'':'s'}`;
 if(!visible.length){
  stage.innerHTML='<div class="image-preview-empty"><span>▧</span><b>Tu producto todavía no tiene fotografías</b><small>Agrega imágenes desde la cámara, galería o computadora</small></div>';
  box.innerHTML='';return;
 }
 const current=visible[selectedIndex]||visible[0];
 const removeBgButton=$('#removeProductBackground'),whiteBgButton=$('#whiteProductBackground'),restoreBgButton=$('#restoreProductBackground');if(removeBgButton)removeBgButton.disabled=!current;if(whiteBgButton)whiteBgButton.disabled=!current;if(restoreBgButton)restoreBgButton.disabled=!current||!current.backgroundProcessed;
 stage.innerHTML=`<img class="image-preview-main" src="${esc(current.url)}" alt="Vista previa de fotografía del producto"><div class="image-preview-overlay"><span class="image-main-badge">${selectedIndex===0?"★ Imagen principal":"Vista previa"}</span><span class="image-preview-index">${selectedIndex+1} de ${visible.length}</span></div>`;
 box.innerHTML=visible.map((x,i)=>`<article class="image-tile ${i===selectedIndex?'is-selected':''}" draggable="true" data-index="${i}"><button type="button" class="image-thumb-select" data-select-image="${i}" aria-label="Previsualizar fotografía ${i+1}"><img src="${esc(x.url)}" alt="Miniatura ${i+1}"></button><span class="image-tile-label">${i===0?'★ Principal':'Foto '+(i+1)}</span><div class="image-tile-actions"><button type="button" data-main="${i}" title="Usar como principal" aria-label="Usar como principal">★</button><button type="button" data-crop="${i}" title="Recortar" aria-label="Recortar">✂</button><button type="button" data-replace="${i}" title="Reemplazar" aria-label="Reemplazar">↻</button><button type="button" data-remove="${i}" title="Eliminar" aria-label="Eliminar">×</button></div></article>`).join('');
 box.querySelectorAll('[data-select-image]').forEach(b=>b.onclick=()=>{selectedIndex=Number(b.dataset.selectImage);renderGallery()});
 box.querySelectorAll('[data-main]').forEach(b=>b.onclick=()=>{const chosen=visible.splice(Number(b.dataset.main),1)[0];visible.unshift(chosen);items=visible;selectedIndex=0;renderGallery()});
 box.querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{const chosen=visible[Number(b.dataset.remove)];if(!confirm('¿Eliminar esta fotografía de la galería?'))return;if(chosen.file)URL.revokeObjectURL(chosen.url);items=items.filter(x=>x!==chosen);selectedIndex=Math.min(selectedIndex,Math.max(0,visible.length-2));renderGallery()});
 box.querySelectorAll('[data-replace]').forEach(b=>b.onclick=()=>{const idx=Number(b.dataset.replace),picker=document.createElement('input');picker.type='file';picker.accept='image/jpeg,image/png,image/webp';picker.onchange=()=>{const f=picker.files?.[0];if(!f)return;if(!ALLOWED.has(f.type)||f.size>MAX_FILE){toast('Imagen no válida o superior a 8 MB.',true);return}const old=visible[idx];if(old.file)URL.revokeObjectURL(old.url);old.file=f;old.url=URL.createObjectURL(f);selectedIndex=idx;renderGallery()};picker.click()});
 box.querySelectorAll('[data-crop]').forEach(b=>b.onclick=()=>cropImage(visible[Number(b.dataset.crop)]));
 box.querySelectorAll('.image-tile').forEach(tile=>{tile.ondragstart=()=>{dragged=Number(tile.dataset.index)};tile.ondragover=e=>{e.preventDefault();tile.classList.add('is-over')};tile.ondragleave=()=>tile.classList.remove('is-over');tile.ondrop=e=>{e.preventDefault();const to=Number(tile.dataset.index);tile.classList.remove('is-over');if(dragged<0||dragged===to)return;const [moved]=visible.splice(dragged,1);visible.splice(to,0,moved);items=visible;selectedIndex=to;dragged=-1;renderGallery()}});
}
async function processSelectedBackground(background){
 const visible=items.filter(x=>!x.removed),item=visible[selectedIndex];if(!item)return;
 if(!window.MVBackgroundRemoval?.remove){toast('El editor de IA todavía no está disponible. Recarga el administrador e inténtalo otra vez.',true);return}
 const buttons=[$('#removeProductBackground'),$('#whiteProductBackground'),$('#restoreProductBackground')].filter(Boolean),status=$('#productAiStatus'),bar=$('#imageProgress');
 buttons.forEach(button=>button.disabled=true);
 const setStatus=(message,value)=>{if(status)status.textContent=message;if(Number.isFinite(value))progress(value)};
 let temporaryUrl=null;
 try{
  setStatus('Preparando la fotografía…',3);
  let sourceUrl=item.backgroundProcessed?(item.originalUrl||item.url):item.url;
  const sourceFile=item.backgroundProcessed?(item.originalFile||null):item.file;
  if(sourceFile&&(!sourceUrl||!sourceUrl.startsWith('blob:'))){sourceUrl=URL.createObjectURL(sourceFile);temporaryUrl=sourceUrl}
  else if(sourceUrl&&!sourceUrl.startsWith('blob:')&&!sourceUrl.startsWith('data:')){
   const response=await fetch(sourceUrl,{mode:'cors',credentials:'omit'});
   if(!response.ok)throw new Error('No se pudo descargar la imagen original desde el almacenamiento.');
   temporaryUrl=URL.createObjectURL(await response.blob());sourceUrl=temporaryUrl;
  }
  if(!sourceUrl)throw new Error('No se pudo localizar la fotografía original.');
  const result=await window.MVBackgroundRemoval.remove(sourceUrl,background,event=>{
   if(event?.status==='download'&&Number.isFinite(Number(event.progress)))setStatus('Descargando el modelo de IA: '+Math.round(Number(event.progress))+'%…',Math.max(5,Math.min(90,Number(event.progress)*.9)));
   else if(event?.message)setStatus(event.message,Number.isFinite(Number(event.progress))?Number(event.progress):92);
   else if(event?.status==='processing')setStatus('La IA está separando el producto del fondo…',92);
  });
  if(!item.backgroundProcessed){item.originalFile=item.file||null;item.originalUrl=item.url}
  if(item.url&&item.url.startsWith('blob:')&&item.url!==item.originalUrl)URL.revokeObjectURL(item.url);
  item.file=result;item.url=URL.createObjectURL(result);item.backgroundProcessed=true;
  selectedIndex=visible.indexOf(item);renderGallery();
  setStatus(background==='white'?'Fondo blanco aplicado. Revisa el resultado antes de guardar.':'Fondo eliminado. Revisa el resultado antes de guardar.',100);
  toast(background==='white'?'Fondo blanco aplicado a la fotografía.':'Fondo eliminado de la fotografía.');
 }catch(error){
  console.error('[MV Bichota] Background removal failed',error);
  setStatus(error?.message||'No se pudo procesar la fotografía.',0);toast(error?.message||'No se pudo eliminar el fondo.',true);
 }finally{
  if(temporaryUrl)URL.revokeObjectURL(temporaryUrl);
  buttons.forEach(button=>button.disabled=false);renderGallery();if(bar)bar.hidden=true;
 }
}
function restoreSelectedBackground(){
 const visible=items.filter(x=>!x.removed),item=visible[selectedIndex];if(!item?.backgroundProcessed)return;
 if(item.url&&item.url.startsWith('blob:')&&item.url!==item.originalUrl)URL.revokeObjectURL(item.url);
 item.file=item.originalFile||null;item.url=item.originalUrl;item.originalFile=null;item.originalUrl=null;item.backgroundProcessed=false;
 renderGallery();const status=$('#productAiStatus');if(status)status.textContent='Fotografía original restaurada. Los cambios de fondo no se guardarán.';
 toast('Se restauró la fotografía original.');
}
function cropImage(item){
 const dialog=document.createElement('dialog');
 dialog.className='crop-dialog crop-dialog-pro';
 dialog.innerHTML='<div class="crop-dialog-content"><div class="crop-heading"><div><h3>Recortar fotografía</h3><p>Selecciona el área que quieres conservar. Puedes moverla y cambiar su tamaño.</p></div><span class="crop-dimensions" data-crop-dimensions>—</span></div><div class="crop-stage"><canvas width="800" height="600" aria-label="Área interactiva para recortar la fotografía"></canvas><div class="crop-loading" data-crop-loading>Cargando fotografía…</div></div><div class="crop-toolbar"><label class="crop-ratio-label">Proporción <select data-crop-ratio><option value="free">Libre (cualquier dimensión)</option><option value="original">Original de la foto</option><option value="1:1">Cuadrado 1:1</option><option value="4:3">Horizontal 4:3</option><option value="3:4">Vertical 3:4</option><option value="4:5">Vertical 4:5 (MV Bichota)</option><option value="16:9">Panorámica 16:9</option><option value="9:16">Vertical 9:16</option><option value="3:2">Horizontal 3:2</option><option value="2:3">Vertical 2:3</option></select></label><label class="crop-zoom-label">Tamaño del recorte <input data-crop-size type="range" min="20" max="100" value="82"></label></div><p class="crop-help">Arrastra dentro del marco para moverlo. Arrastra los bordes o las esquinas para cambiar el tamaño. En modo Libre puedes elegir cualquier proporción.</p><div class="editor-actions"><button type="button" class="btn ghost" data-crop-cancel>Cancelar</button><button type="button" class="btn primary" data-crop-apply>Aplicar recorte</button></div></div>';
 document.body.append(dialog);
 const canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d'),img=new Image(),ratioSelect=dialog.querySelector('[data-crop-ratio]'),sizeControl=dialog.querySelector('[data-crop-size]'),cancel=dialog.querySelector('[data-crop-cancel]'),apply=dialog.querySelector('[data-crop-apply]'),loading=dialog.querySelector('[data-crop-loading]'),dimensions=dialog.querySelector('[data-crop-dimensions]');
 const W=canvas.width,H=canvas.height,MIN=28;
 let closed=false,drag=null,ratio='free',imageRect={x:0,y:0,w:W,h:H},crop={x:0,y:0,w:0,h:0};
 function ratioValue(value){
  if(value==='free')return null;
  if(value==='original')return img.naturalWidth/img.naturalHeight;
  const parts=value.split(':').map(Number);return parts[0]/parts[1];
 }
 function clampCrop(){
  crop.w=Math.max(MIN,Math.min(crop.w,imageRect.w));crop.h=Math.max(MIN,Math.min(crop.h,imageRect.h));
  crop.x=Math.max(imageRect.x,Math.min(crop.x,imageRect.x+imageRect.w-crop.w));
  crop.y=Math.max(imageRect.y,Math.min(crop.y,imageRect.y+imageRect.h-crop.h));
 }
 function initialCrop(){
  const r=ratioValue(ratio);let w=imageRect.w*.82,h=imageRect.h*.82;
  if(r){if(w/h>r)w=h*r;else h=w/r}
  crop={x:imageRect.x+(imageRect.w-w)/2,y:imageRect.y+(imageRect.h-h)/2,w,h};clampCrop();
 }
 function fitImage(){
  const scale=Math.min(W/img.naturalWidth,H/img.naturalHeight);
  const w=img.naturalWidth*scale,h=img.naturalHeight*scale;
  imageRect={x:(W-w)/2,y:(H-h)/2,w,h};
 }
 function handles(){
  const {x,y,w,h}=crop,m=9;
  return [{id:'nw',x,y},{id:'n',x:x+w/2,y},{id:'ne',x:x+w,y},{id:'e',x:x+w,y:y+h/2},{id:'se',x:x+w,y:y+h},{id:'s',x:x+w/2,y:y+h},{id:'sw',x,y:y+h},{id:'w',x,y:y+h/2}].map(p=>({...p,r:m}));
 }
 function draw(){
  if(!img.naturalWidth||!img.naturalHeight)return;
  ctx.clearRect(0,0,W,H);ctx.fillStyle='#171317';ctx.fillRect(0,0,W,H);
  ctx.drawImage(img,imageRect.x,imageRect.y,imageRect.w,imageRect.h);
  ctx.save();ctx.fillStyle='rgba(10,8,12,.62)';ctx.beginPath();ctx.rect(0,0,W,H);ctx.rect(crop.x,crop.y,crop.w,crop.h);ctx.fill('evenodd');ctx.restore();
  ctx.save();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.setLineDash([]);ctx.strokeRect(crop.x,crop.y,crop.w,crop.h);
  ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1;ctx.beginPath();
  for(let i=1;i<3;i++){ctx.moveTo(crop.x+crop.w*i/3,crop.y);ctx.lineTo(crop.x+crop.w*i/3,crop.y+crop.h);ctx.moveTo(crop.x,crop.y+crop.h*i/3);ctx.lineTo(crop.x+crop.w,crop.y+crop.h*i/3)}
  ctx.stroke();
  handles().forEach(p=>{ctx.beginPath();ctx.fillStyle='#fff';ctx.strokeStyle='#7b2737';ctx.lineWidth=2;ctx.roundRect(p.x-6,p.y-6,12,12,3);ctx.fill();ctx.stroke()});
  ctx.restore();
  const sx=img.naturalWidth/imageRect.w,sy=img.naturalHeight/imageRect.h;
  dimensions.textContent=Math.round(crop.w*sx)+' × '+Math.round(crop.h*sy)+' px';
 }
 function close(){if(closed)return;closed=true;if(dialog.open)dialog.close();dialog.remove()}
 function point(e){const r=canvas.getBoundingClientRect();return{x:(e.clientX-r.left)*W/r.width,y:(e.clientY-r.top)*H/r.height}}
 function hit(p){
  for(const h of handles()){if(Math.abs(p.x-h.x)<15&&Math.abs(p.y-h.y)<15)return h.id}
  if(p.x>=crop.x&&p.x<=crop.x+crop.w&&p.y>=crop.y&&p.y<=crop.y+crop.h)return 'move';
  return null;
 }
 function resizeCrop(which,p){
  const old={...drag.crop},dx=p.x-drag.start.x,dy=p.y-drag.start.y;
  if(which==='move'){crop.x=Math.max(imageRect.x,Math.min(imageRect.x+imageRect.w-crop.w,old.x+dx));crop.y=Math.max(imageRect.y,Math.min(imageRect.y+imageRect.h-crop.h,old.y+dy));return}
  let left=old.x,top=old.y,right=old.x+old.w,bottom=old.y+old.h;
  if(which.includes('w'))left=Math.max(imageRect.x,Math.min(right-MIN,old.x+dx));
  if(which.includes('e'))right=Math.min(imageRect.x+imageRect.w,Math.max(left+MIN,old.x+old.w+dx));
  if(which.includes('n'))top=Math.max(imageRect.y,Math.min(bottom-MIN,old.y+dy));
  if(which.includes('s'))bottom=Math.min(imageRect.y+imageRect.h,Math.max(top+MIN,old.y+old.h+dy));
  const r=ratioValue(ratio);
  if(r){
   let w=right-left,h=bottom-top;
   if(which==='n'||which==='s')w=h*r;
   else if(which==='e'||which==='w')h=w/r;
   else if(w/h>r)h=w/r;else w=h*r;
   if(w>imageRect.x+imageRect.w-left){w=imageRect.x+imageRect.w-left;h=w/r}
   if(h>imageRect.y+imageRect.h-top){h=imageRect.y+imageRect.h-top;w=h*r}
   if(which.includes('w'))left=right-w;else right=left+w;
   if(which.includes('n'))top=bottom-h;else bottom=top+h;
   left=Math.max(imageRect.x,left);top=Math.max(imageRect.y,top);
  }
  crop={x:left,y:top,w:right-left,h:bottom-top};clampCrop();
 }
 img.onload=()=>{loading.hidden=true;fitImage();initialCrop();draw()};
 img.onerror=()=>{toast('No se pudo cargar la fotografía para recortarla.',true);close()};
 if(!item.url.startsWith('blob:')&&!item.url.startsWith('data:'))img.crossOrigin='anonymous';
 img.src=item.url;
 canvas.addEventListener('pointerdown',e=>{if(!img.naturalWidth)return;const p=point(e),which=hit(p);if(!which)return;drag={which,start:p,crop:{...crop}};canvas.setPointerCapture(e.pointerId)});
 canvas.addEventListener('pointermove',e=>{if(!drag){const p=point(e),h=hit(p);canvas.style.cursor=h==='move'?'move':h?({nw:'nwse-resize',se:'nwse-resize',ne:'nesw-resize',sw:'nesw-resize',n:'ns-resize',s:'ns-resize',e:'ew-resize',w:'ew-resize'}[h]):'crosshair';return}resizeCrop(drag.which,point(e));draw()});
 const stop=()=>{drag=null};canvas.addEventListener('pointerup',stop);canvas.addEventListener('pointercancel',stop);
 ratioSelect.addEventListener('change',()=>{ratio=ratioSelect.value;initialCrop();draw()});
 sizeControl.addEventListener('input',()=>{const oldCenter={x:crop.x+crop.w/2,y:crop.y+crop.h/2};const r=ratioValue(ratio),factor=Number(sizeControl.value)/82;let w=imageRect.w*.82*factor,h=imageRect.h*.82*factor;if(r){if(w/h>r)w=h*r;else h=w/r}crop={x:oldCenter.x-w/2,y:oldCenter.y-h/2,w,h};clampCrop();draw()});
 cancel.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();close()});
 apply.addEventListener('click',async e=>{
  e.preventDefault();e.stopPropagation();if(apply.disabled)return;
  if(!img.complete||!img.naturalWidth){toast('Espera a que termine de cargar la fotografía.',true);return}
  apply.disabled=true;apply.textContent='Aplicando…';
  try{
   const scaleX=img.naturalWidth/imageRect.w,scaleY=img.naturalHeight/imageRect.h;
   const sx=Math.max(0,Math.round((crop.x-imageRect.x)*scaleX)),sy=Math.max(0,Math.round((crop.y-imageRect.y)*scaleY));
   const sw=Math.min(img.naturalWidth-sx,Math.round(crop.w*scaleX)),sh=Math.min(img.naturalHeight-sy,Math.round(crop.h*scaleY));
   if(sw<1||sh<1)throw new Error('El área seleccionada es demasiado pequeña.');
   const out=document.createElement('canvas');out.width=sw;out.height=sh;
   const outCtx=out.getContext('2d');outCtx.drawImage(img,sx,sy,sw,sh,0,0,sw,sh);
   const blob=await new Promise((resolve,reject)=>{try{out.toBlob(b=>b?resolve(b):reject(new Error('No se pudo generar el recorte.')),'image/jpeg',.94)}catch(error){reject(error)}});
   const file=new File([blob],'product-crop.jpg',{type:'image/jpeg'}),url=URL.createObjectURL(file);
   if(item.file&&item.url.startsWith('blob:'))URL.revokeObjectURL(item.url);
   item.file=file;item.url=url;renderGallery();close();toast('Recorte aplicado. Guarda los cambios del producto para conservarlo.');
  }catch(error){console.error('[MV Bichota] Crop failed',error);toast(error?.name==='SecurityError'?'No se pudo editar esta imagen por restricciones de origen. Vuelve a subirla e inténtalo otra vez.':(error?.message||'No se pudo aplicar el recorte.'),true)}
  finally{if(!closed){apply.disabled=false;apply.textContent='Aplicar recorte'}}
 });
 dialog.addEventListener('cancel',e=>{e.preventDefault();close()});dialog.addEventListener('click',e=>{if(e.target===dialog)close()});dialog.showModal();
}
function progress(value){const bar=$('#imageProgress');if(bar){bar.hidden=false;bar.firstElementChild.style.width=value+'%'}}
async function convertImageToWebP(file,quality=.9){
 let bitmap=null,sourceUrl=null,sourceImage=null;
 try{
  if(typeof createImageBitmap==='function'){try{bitmap=await createImageBitmap(file,{imageOrientation:'from-image'})}catch(_){try{bitmap=await createImageBitmap(file)}catch(__){bitmap=null}}}
  let width=bitmap?.width||0,height=bitmap?.height||0;
  if(!bitmap){sourceUrl=URL.createObjectURL(file);sourceImage=new Image();await new Promise((resolve,reject)=>{sourceImage.onload=resolve;sourceImage.onerror=()=>reject(new Error('No se pudo leer la imagen seleccionada.'));sourceImage.src=sourceUrl});width=sourceImage.naturalWidth;height=sourceImage.naturalHeight}
  if(!width||!height)throw new Error('La imagen no tiene dimensiones válidas.');
  const scale=Math.min(1,2200/Math.max(width,height)),w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale)),canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('No se pudo iniciar el convertidor de imágenes.');
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(bitmap||sourceImage,0,0,w,h);
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('El navegador no pudo convertir la imagen a WEBP.')),'image/webp',quality));
  if(blob.type!=='image/webp')throw new Error('Este navegador no pudo generar WEBP. Prueba con Chrome actualizado.');
  const base=(file.name||'imagen').replace(/\.[^.]+$/,'').replace(/[^a-zA-Z0-9_-]/g,'-')||'imagen';
  return new File([blob],base+'.webp',{type:'image/webp',lastModified:Date.now()});
 }finally{if(bitmap)bitmap.close?.();if(sourceUrl)URL.revokeObjectURL(sourceUrl)}
}
async function upload(item,productId,index){
 if(!item.file)return item.url;
 const webpFile=await convertImageToWebP(item.file,.9),path=`${productId}/${crypto.randomUUID()}-${index}.webp`;
 const {error}=await sb.storage.from(BUCKET).upload(path,webpFile,{contentType:'image/webp',cacheControl:'3600',upsert:false});
 if(error)throw error;
 return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl
}
async function uploadVariantImage(file,productId,index){
 if(!file)return null;
 if(!ALLOWED.has(file.type)||file.size>MAX_FILE)throw Error('La imagen de la presentación debe ser JPG, PNG o WEBP y no superar 8 MB.');
 const webpFile=await convertImageToWebP(file,.9),path=`${productId}/variants/${crypto.randomUUID()}-${index}.webp`;
 const {error}=await sb.storage.from(BUCKET).upload(path,webpFile,{contentType:'image/webp',cacheControl:'3600',upsert:false});
 if(error)throw error;
 return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
async function save(e){e.preventDefault();const form=e.target;if(form.dataset.saving==='1')return;form.dataset.saving='1';const submit=form.querySelector('[type=submit]');submit.disabled=true;let productId=editing?.id,createdProductInThisSave=false,variantSaveCompleted=false,deferProductUpdate=false;try{const fd=new FormData(form),v=n=>fd.get(n),checked=n=>form.elements[n].checked,name=String(v('name')||'').trim(),price=Number(v('price'));if(!name||!Number.isFinite(price)||price<0)throw Error('Indica un nombre y un precio válido.');const sale=v('sale_price')===''?null:Number(v('sale_price'));if(sale!==null&&(!Number.isFinite(sale)||sale<0))throw Error('El precio promocional no es válido.');const slug=editing?.slug||await uniqueSlug(name,productId);const cupValue=v('price_cup')===''?null:Number(v('price_cup'));if(cupPriceSupported&&cupValue!==null&&(!Number.isFinite(cupValue)||cupValue<0))throw Error('El precio CUP debe ser un número válido.');const unitValue=v('unit')==='__custom__'?String(v('unit_custom')||'').trim():String(v('unit')||'unidad');if(!unitValue)throw Error('Especifica la unidad personalizada del producto.');const unitsPerSale=Number(v('units_per_sale')||1);if(unitsPerSaleSupported&&(!Number.isInteger(unitsPerSale)||unitsPerSale<1||unitsPerSale>100000))throw Error('La cantidad por unidad de venta debe ser un entero mayor que cero.');const hasVariants=!!form.querySelector('#productHasVariants')?.checked;
 const variantRows=hasVariants?Array.from(form.querySelectorAll('[data-variant-row]')).map((row,index)=>({
  id:row.dataset.id||createVariantUuid(),name:String(row.querySelector('[data-v-name]')?.value||'').trim(),
  unit:String(row.querySelector('[data-v-unit]')?.value||'').trim(),
  price:Number(row.querySelector('[data-v-price]')?.value),
  price_cup:row.querySelector('[data-v-cup]')?.value===''?null:Number(row.querySelector('[data-v-cup]')?.value),
  sale_price:variantMultiplierMode?null:(!row.querySelector('[data-v-sale]')||row.querySelector('[data-v-sale]').value==='')?null:Number(row.querySelector('[data-v-sale]').value),
  quantity_multiplier:variantMultiplierMode?Number(row.querySelector('[data-v-multiplier]')?.value):null,
  units_in_presentation:!variantMultiplierMode&&row.querySelector('[data-v-units]')?.value!==''?Number(row.querySelector('[data-v-units]')?.value):null,
  stock:Number(row.querySelector('[data-v-stock]')?.value||0),
  sku:String(row.querySelector('[data-v-sku]')?.value||'').trim()||null,
  description:String(row.querySelector('[data-v-description]')?.value||'').trim()||null,
  image_url:String(row.querySelector('[data-v-image-url]')?.value||'').trim()||null,
  image_file:row.querySelector('[data-v-image-file]')?.files?.[0]||null,
  is_featured:!!row.querySelector('[data-v-featured]')?.checked && !!row.querySelector('[data-v-active]')?.checked,
  active:!!row.querySelector('[data-v-active]')?.checked,is_available:!!row.querySelector('[data-v-available]')?.checked,
  sort_order:Number(row.querySelector('[data-v-sort]')?.value??index)
 })): [];
 if(hasVariants&&!productVariantsSupported)throw Error('Las presentaciones aún no están disponibles. Aplica la migración de Supabase incluida en el Pull Request.');
 if(hasVariants&&!variantRows.length)throw Error('Agrega al menos una presentación o desactiva la opción de varias presentaciones.');
 if(hasVariants){
  const names=new Set(),skus=new Set();
  const multipliers=new Set(),unitCounts=new Set();
  for(const variant of variantRows){
   const key=variant.name.toLocaleLowerCase('es');
   const skuKey=String(variant.sku||'').trim().toLocaleLowerCase('es');
   if(!variant.name||!variant.unit)throw Error('Cada presentación necesita un nombre y una unidad.');
   if(variant.active&&names.has(key))throw Error('No repitas el nombre entre presentaciones activas.');
   if(variant.active)names.add(key);
   if(variant.active&&skuKey&&skus.has(skuKey))throw Error('No repitas el SKU entre presentaciones activas.');
   if(variant.active&&skuKey)skus.add(skuKey);
   if(variantMultiplierMode){if(!Number.isInteger(variant.quantity_multiplier)||variant.quantity_multiplier<1||variant.quantity_multiplier>1000)throw Error('Indica la cantidad de unidades de cada presentación (1 a 1000).');if(variant.active&&multipliers.has(variant.quantity_multiplier))throw Error('No repitas la cantidad de unidades entre presentaciones activas.');if(variant.active)multipliers.add(variant.quantity_multiplier);variant.price=Number((price*variant.quantity_multiplier).toFixed(2));variant.sale_price=null;}
   else if(variant.units_in_presentation!==null){if(!Number.isInteger(variant.units_in_presentation)||variant.units_in_presentation<1||variant.units_in_presentation>1000)throw Error('Indica un número de unidades entre 1 y 1000.');if(variant.active&&unitCounts.has(variant.units_in_presentation))throw Error('No repitas la cantidad de unidades entre presentaciones activas.');if(variant.active)unitCounts.add(variant.units_in_presentation);}
   if(!Number.isFinite(variant.price)||variant.price<0)throw Error('Cada presentación necesita un precio USD válido.');
   if(variant.price_cup!==null&&(!Number.isFinite(variant.price_cup)||variant.price_cup<0))throw Error('El precio CUP de cada presentación debe ser un número válido.');
   if(variant.sale_price!==null&&(!Number.isFinite(variant.sale_price)||variant.sale_price<=0||variant.sale_price>=variant.price))throw Error('El precio promocional debe ser mayor que cero y menor que el precio regular.');
   if(!Number.isInteger(variant.stock)||variant.stock<0)throw Error('Las existencias de cada presentación deben ser un entero igual o mayor que cero.');
  }
  if(!variantRows.some(v=>v.active))throw Error('Activa al menos una presentación.');
  const activeRows=variantRows.filter(v=>v.active),activeWithUnits=activeRows.filter(v=>v.units_in_presentation!==null).length;
  if(activeWithUnits>0&&activeWithUnits!==activeRows.length)throw Error('Indica las unidades en todas las presentaciones activas.');
  if(activeWithUnits>0&&!activeRows.some(v=>v.units_in_presentation===1))throw Error('Incluye la opción de 1 unidad para conservar el precio base del producto.');
  if(activeWithUnits>0&&!productVariantUnitsSupported)throw Error('El campo Unidades necesita la migración adicional de presentaciones.');
  if(variantMultiplierMode&&!variantRows.some(v=>v.active&&v.quantity_multiplier===1))throw Error('El cálculo automático requiere una presentación activa de 1 unidad. Usa Agregar presentación para añadirla y déjala activa.');
  if(variantRows.filter(v=>v.active&&v.is_featured).length>1)throw Error('Solo puedes destacar una presentación por producto.');
  if(variantRows.some(v=>!Number.isInteger(v.sort_order)))throw Error('El orden de cada presentación debe ser un número entero.');
 }
 const activeVariantRows=variantRows.filter(v=>v.active);
 const hasManualUnitPresentations=hasVariants&&!variantMultiplierMode&&activeVariantRows.some(v=>v.units_in_presentation!==null);
 const variantBasePrice=hasManualUnitPresentations?Number(activeVariantRows.find(v=>v.units_in_presentation===1)?.price??price):(hasVariants?Math.min(...activeVariantRows.map(v=>v.price)):price);
 const variantBaseStock=hasVariants?activeVariantRows.reduce((sum,v)=>sum+v.stock,0):Math.max(0,Number(v('stock')||0));
 const variantBaseUnit=hasVariants?activeVariantRows[0].unit:unitValue;
 const variantBaseAvailable=hasVariants?activeVariantRows.some(v=>v.stock>0):checked('is_available');
 const inventoryScope=String(v('inventory_scope')||'unclassified');if(!['mv_bichota','external_supplier','unclassified'].includes(inventoryScope))throw Error('Selecciona una procedencia válida para el producto.');const preserveVariantParentSummary=!!editing&&hasVariants&&!variantMultiplierMode&&!hasManualUnitPresentations;
 const base={name,slug,description:String(v('description')||''),price:variantMultiplierMode?price:(preserveVariantParentSummary?Number(editing.price||0):variantBasePrice),sale_price:variantMultiplierMode?null:(preserveVariantParentSummary?(editing.sale_price??null):(hasVariants?null:sale)),...(cupPriceSupported?{price_cup:cupValue}:{}),unit:variantMultiplierMode?unitValue:(preserveVariantParentSummary?(editing.unit||variantBaseUnit):variantBaseUnit),...(unitsPerSaleSupported?{units_per_sale:unitsPerSale}:{}),inventory_scope:inventoryScope,stock:preserveVariantParentSummary?Math.max(0,Number(editing.stock||0)):variantBaseStock,category_id:v('category_id')||null,active:checked('active'),is_available:hasVariants?(preserveVariantParentSummary?editing.is_available!==false:false):checked('is_available'),featured:checked('featured'),allow_in_combo:hasVariants?(preserveVariantParentSummary?editing.allow_in_combo!==false:false):checked('allow_in_combo'),sort_order:Number(v('sort_order')||0),featured_order:Number(v('featured_order')||0)};
 deferProductUpdate=!!productId&&productVariantsSupported;
 if(productId){
  if(!deferProductUpdate){const {error}=await sb.from('products').update(base).eq('id',productId);if(error)throw error;}
 }else{
  const {data,error}=await sb.from('products').insert(base).select('id').single();if(error)throw error;productId=data.id;createdProductInThisSave=true;
 }
 if(productVariantsSupported){
  const rows=hasVariants?await Promise.all(variantRows.map(async(v,index)=>({id:v.id||createVariantUuid(),name:v.name,unit:v.unit,price:v.price,price_cup:v.price_cup,sale_price:v.sale_price,sku:v.sku,stock:v.stock,active:v.active,is_available:v.is_available,sort_order:v.sort_order,...(productVariantMediaSupported?{description:v.description,image_url:await uploadVariantImage(v.image_file,productId,index)||v.image_url,is_featured:v.is_featured}:{}),...(productVariantMultiplierSupported?{quantity_multiplier:v.quantity_multiplier}: {}),...(productVariantUnitsSupported?{units_in_presentation:v.units_in_presentation}: {})}))):[];
  const hasUnitCountRows=hasVariants&&variantRows.some(v=>v.units_in_presentation!==null);
  const saveRpc=productVariantUnitsSupported?'save_product_variants_with_units':(productVariantMultiplierSupported?'save_product_variants_with_multipliers':'save_product_variants');
  if(variantMultiplierMode&&!productVariantMultiplierSupported)throw Error('El cálculo automático necesita la migración de multiplicadores.');
  if(hasUnitCountRows&&!productVariantUnitsSupported)throw Error('El campo Unidades necesita la migración adicional de presentaciones.');
  const {data:variantSaveResult,error:variantError}=await sb.rpc(saveRpc,{p_product_id:productId,p_variants:rows});
  if(variantError)throw variantError;
  if(!variantSaveResult?.success)throw Error('Supabase no confirmó el guardado de las presentaciones.');
  variantSaveCompleted=true;
 }
 if(deferProductUpdate){
  const derivedFields=new Set(['price','sale_price','unit','stock','is_available','allow_in_combo']);
  const productUpdate=hasVariants?Object.fromEntries(Object.entries(base).filter(([key])=>!derivedFields.has(key))):base;
  const {error}=await sb.from('products').update(productUpdate).eq('id',productId);if(error)throw error;
 }
 const kept=items.filter(x=>!x.removed),urls=[];for(let i=0;i<kept.length;i++){progress(Math.round(i/Math.max(1,kept.length)*100));urls.push(await upload(kept[i],productId,i))}const {error}=await sb.from('products').update({image_url:urls[0]||null,images:urls}).eq('id',productId);if(error)throw error;progress(100);$('#editor').close();toast(editing?'Producto actualizado.':'Producto creado.');if(typeof window.MV_ADMIN_REFRESH==='function')await window.MV_ADMIN_REFRESH();}catch(err){
 const status=Number(err?.status||err?.statusCode||0);
 if(createdProductInThisSave&&productId&&productVariantsSupported&&!variantSaveCompleted&&status>=400&&status<500&&err?.code){
  const {error:cleanupError}=await sb.from('products').delete().eq('id',productId);
  if(cleanupError)console.error('[MV Bichota] No se pudo limpiar el producto nuevo después de un rechazo SQL',cleanupError);
 }
 console.error('[MV Bichota] Product save failed',{message:err?.message,code:err?.code,details:err?.details,hint:err?.hint,error:err});toast(describeError(err),true)}finally{form.dataset.saving='';submit.disabled=false;const bar=$('#imageProgress');if(bar)bar.hidden=true}}
document.addEventListener('DOMContentLoaded',()=>{if(!window.supabase||!window.MV_SUPABASE_URL||!window.MV_SUPABASE_KEY)return;try{sb=window.MV_SUPABASE_CLIENT||(typeof window.MV_getSupabaseClient==='function'?window.MV_getSupabaseClient():null)}catch(error){console.error(error)}if(!sb){console.error('[MV Bichota] Supabase client was not initialized');toast('No se pudo inicializar la conexión compartida con Supabase.',true);return;}const view=$('#view'),form=$('#editorForm');if(!view||!form)return;
 view.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;const title=$('#viewTitle')?.textContent,isNew=b.id==='addNew'&&title==='Productos',isEdit=b.dataset.edit==='product';if(!isNew&&!isEdit)return;e.preventDefault();e.stopImmediatePropagation();try{let product=null;if(isEdit){const {data,error}=await sb.from('products').select('*').eq('id',b.dataset.id).single();if(error)throw error;product=data}await window.MV_OPEN_PRODUCT_EDITOR(product)}catch(err){console.error('[MV Bichota] Could not open product editor',err);toast(err.message||'No se pudo abrir el producto.',true)}},true);
 document.addEventListener('submit',e=>{if(e.target!==$('#editorForm')||$('#editor')?.dataset.type!=='product')return;e.preventDefault();e.stopImmediatePropagation();save(e)},true);
});
})();
