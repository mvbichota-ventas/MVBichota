/* MV Bichota - configuración visual del hero desde el administrador */
(function(){
 'use strict';
 const WIDTH=1672,HEIGHT=941,MAX_SIZE=15*1024*1024,DEFAULT_IMAGE='assets/images/hero-mv-bichota.webp';
 const $=(selector,root=document)=>root.querySelector(selector);
 const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 const state={config:null,file:null,webp:null,previewUrl:null};
 function setStatus(message,error=false){
  const el=$('#heroVisualStatus');if(!el)return;
  el.textContent=message;el.classList.toggle('is-error',error);
 }
 function revokePreview(){if(state.previewUrl){URL.revokeObjectURL(state.previewUrl);state.previewUrl=null}}
 async function getConfig(){
  const client=window.MV_getSupabaseClient();
  const {data,error}=await client.from('store_settings').select('setting_value').eq('setting_key','hero_visual').maybeSingle();
  if(error)throw error;
  let value=data?.setting_value||{};
  if(typeof value==='string'){try{value=JSON.parse(value)}catch(_){value={}}}
  return value&&typeof value==='object'?value:{};
 }
 function renderPreviews(url,fit,position){
  const desktop=$('#heroPreviewDesktop'),mobile=$('#heroPreviewMobile');
  [desktop,mobile].forEach(img=>{
   if(!img)return;
   img.src=url||DEFAULT_IMAGE;img.style.objectFit=fit||'contain';img.style.objectPosition=position||'center center';
  });
 }
 function render(){
  const config=state.config||{};
  const fit=['contain','cover'].includes(config.fit)?config.fit:'contain';
  const position=config.position||'center center';
  const view=$('#view');
  view.innerHTML=`
   <div class="section-head"><div><h2>Editor visual del Hero</h2><p class="muted">Cambia la imagen principal de la portada sin modificar el contenido ni los botones de la tienda.</p></div></div>
   <div class="hero-admin-layout">
    <section class="panel hero-admin-editor">
     <div class="hero-admin-heading"><div><span class="hero-admin-kicker">IMAGEN PRINCIPAL</span><h3>Configurar portada</h3><p class="muted">Sube una imagen desde tu ordenador o teléfono. Se optimizará automáticamente para la página.</p></div><span class="hero-admin-format">WEBP · 16:9</span></div>
     <label class="hero-admin-upload" for="heroVisualFile"><span class="hero-admin-upload-icon">＋</span><strong>Seleccionar imagen</strong><small>JPG, PNG o WEBP · máximo 15 MB</small><input id="heroVisualFile" type="file" accept="image/jpeg,image/png,image/webp"></label>
     <div class="hero-admin-fields">
      <label class="field">Método de ajuste
       <select id="heroVisualFit"><option value="contain" ${fit==='contain'?'selected':''}>Mostrar imagen completa · sin recortar</option><option value="cover" ${fit==='cover'?'selected':''}>Rellenar el hero · recortar bordes</option></select>
      </label>
      <label class="field">Posición del encuadre
       <select id="heroVisualPosition">
        <option value="center center" ${position==='center center'?'selected':''}>Centro</option>
        <option value="center top" ${position==='center top'?'selected':''}>Arriba</option>
        <option value="center bottom" ${position==='center bottom'?'selected':''}>Abajo</option>
        <option value="left center" ${position==='left center'?'selected':''}>Izquierda</option>
        <option value="right center" ${position==='right center'?'selected':''}>Derecha</option>
       </select>
      </label>
      <label class="field">Color de fondo si la imagen no llena el formato
       <span class="hero-admin-color"><input id="heroVisualBackground" type="color" value="${esc(config.background||'#ffffff')}"><span id="heroVisualBackgroundValue">${esc(config.background||'#ffffff')}</span></span>
      </label>
      <label class="field">Calidad de conversión WebP
       <span class="hero-admin-quality"><input id="heroVisualQuality" type="range" min="70" max="95" step="1" value="${Number(config.quality||88)}"><output id="heroVisualQualityValue">${Number(config.quality||88)}%</output></span>
      </label>
      <label class="field hero-admin-alt">Texto alternativo (accesibilidad)
       <input id="heroVisualAlt" type="text" maxlength="180" value="${esc(config.alt_text||'MV Bichota: todo lo que necesitas en un solo lugar. Alimentos, aseo personal y mucho más.')}" placeholder="Describe brevemente la imagen">
      </label>
     </div>
     <div class="hero-admin-spec"><strong>Dimensiones recomendadas y de salida</strong><span>1672 × 941 px</span><small>Relación 16:9 · La imagen se adapta al ancho de escritorio y móvil.</small></div>
     <div class="hero-admin-actions"><button type="button" class="btn primary" id="saveHeroVisual">Guardar y publicar Hero</button><span id="heroVisualStatus" role="status" aria-live="polite"> ${config.image_url?'Imagen actual cargada.':'Se está utilizando la imagen original de la tienda.'}</span></div>
     <p class="hint">La conversión se realiza en el navegador antes de subir. La nueva imagen se guarda en el bucket público de imágenes y su dirección se registra en la configuración de la tienda.</p>
    </section>
    <section class="panel hero-admin-preview-panel">
     <div class="hero-admin-preview-title"><div><h3>Vista previa</h3><p class="muted">Comprueba cómo se verá antes de publicarla.</p></div><span class="hero-admin-preview-tag">EN VIVO</span></div>
     <div class="hero-admin-device"><div class="hero-admin-device-label"><strong>Escritorio</strong><small>1672 × 941 · 16:9</small></div><div class="hero-admin-preview-frame hero-admin-preview-desktop"><img id="heroPreviewDesktop" alt="Vista previa de portada en escritorio"></div></div>
     <div class="hero-admin-device"><div class="hero-admin-device-label"><strong>Móvil</strong><small>Vista adaptada al ancho del teléfono</small></div><div class="hero-admin-mobile-shell"><div class="hero-admin-preview-frame hero-admin-preview-mobile"><img id="heroPreviewMobile" alt="Vista previa de portada en móvil"></div></div></div>
    </section>
   </div>`;
  renderPreviews(config.image_url||DEFAULT_IMAGE,fit,position);
  bindControls();
 }
 function fitPosition(position){
  const parts=String(position||'center center').split(' ');
  const horizontal=parts.find(x=>['left','center','right'].includes(x))||'center';
  const vertical=parts.find(x=>['top','center','bottom'].includes(x))||'center';
  return {x:horizontal==='left'?0:horizontal==='right'?1:.5,y:vertical==='top'?0:vertical==='bottom'?1:.5};
 }
 async function loadImage(file){
  if(typeof createImageBitmap==='function'){
   try{return await createImageBitmap(file,{imageOrientation:'from-image'})}catch(_){try{return await createImageBitmap(file)}catch(__){}}
  }
  const url=URL.createObjectURL(file);
  try{
   const image=new Image();
   await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('No se pudo abrir la imagen seleccionada.'));image.src=url});
   return image;
  }finally{URL.revokeObjectURL(url)}
 }
 async function convertToWebP(file){
  const image=await loadImage(file);
  try{
   const canvas=document.createElement('canvas');canvas.width=WIDTH;canvas.height=HEIGHT;
   const context=canvas.getContext('2d');if(!context)throw new Error('No se pudo iniciar el convertidor de imagen.');
   const fit=$('#heroVisualFit')?.value||'contain';
   const position=$('#heroVisualPosition')?.value||'center center';
   const background=$('#heroVisualBackground')?.value||'#ffffff';
   context.fillStyle=background;context.fillRect(0,0,WIDTH,HEIGHT);
   const scale=fit==='cover'?Math.max(WIDTH/image.width,HEIGHT/image.height):Math.min(WIDTH/image.width,HEIGHT/image.height);
   const drawWidth=image.width*scale,drawHeight=image.height*scale;
   const focal=fitPosition(position);
   const x=(WIDTH-drawWidth)*focal.x,y=(HEIGHT-drawHeight)*focal.y;
   context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
   context.drawImage(image,x,y,drawWidth,drawHeight);
   const quality=Number($('#heroVisualQuality')?.value||88)/100;
   const blob=await new Promise((resolve,reject)=>canvas.toBlob(result=>result?resolve(result):reject(new Error('El navegador no pudo convertir la imagen a WebP.')),'image/webp',quality));
   if(blob.type!=='image/webp')throw new Error('Este navegador no pudo generar WebP. Usa una versión actualizada de Chrome.');
   return new File([blob],'mv-bichota-hero-'+Date.now()+'.webp',{type:'image/webp',lastModified:Date.now()});
  }finally{if(typeof image.close==='function')image.close()}
 }
 async function processSelectedFile(){
  const file=$('#heroVisualFile')?.files?.[0];if(!file)return;
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)){setStatus('Formato no válido. Selecciona JPG, PNG o WEBP.',true);return}
  if(file.size>MAX_SIZE){setStatus('La imagen supera el límite de 15 MB.',true);return}
  setStatus('Convirtiendo y preparando la vista previa…');
  try{
   const converted=await convertToWebP(file);
   state.file=file;state.webp=converted;revokePreview();state.previewUrl=URL.createObjectURL(converted);
   renderPreviews(state.previewUrl,'contain','center center');
   setStatus('Vista previa lista: 1672 × 941 px · WebP · '+(converted.size/1024).toFixed(0)+' KB');
  }catch(error){console.error('[MV Bichota] Hero image conversion:',error);setStatus(error.message||'No se pudo procesar la imagen.',true)}
 }
 function updatePreviewOptions(){
  const fit=$('#heroVisualFit').value,position=$('#heroVisualPosition').value;
  const url=state.previewUrl||state.config?.image_url||DEFAULT_IMAGE;
  renderPreviews(url,fit,position);
  if(state.file)processSelectedFile();
 }
 function bindControls(){
  $('#heroVisualFile').addEventListener('change',processSelectedFile);
  $('#heroVisualFit').addEventListener('change',updatePreviewOptions);
  $('#heroVisualPosition').addEventListener('change',updatePreviewOptions);
  $('#heroVisualBackground').addEventListener('input',()=>{
   $('#heroVisualBackgroundValue').textContent=$('#heroVisualBackground').value.toUpperCase();
   updatePreviewOptions();
  });
  $('#heroVisualQuality').addEventListener('input',()=>{
   $('#heroVisualQualityValue').textContent=$('#heroVisualQuality').value+'%';
   if(state.file)processSelectedFile();
  });
  $('#saveHeroVisual').addEventListener('click',save);
  const fit=$('#heroVisualFit').value,pos=$('#heroVisualPosition').value;
  renderPreviews(state.previewUrl||state.config?.image_url||DEFAULT_IMAGE,fit,pos);
 }
 async function save(){
  const button=$('#saveHeroVisual');if(!button)return;
  const alt=$('#heroVisualAlt').value.trim();
  if(!alt){setStatus('Escribe un texto alternativo para describir la imagen.',true);return}
  button.disabled=true;button.textContent='Guardando…';
  try{
   const client=window.MV_getSupabaseClient();
   let imageUrl=state.config?.image_url||DEFAULT_IMAGE;
   if(state.webp){
    const path='hero/hero-'+Date.now()+'-'+Math.random().toString(36).slice(2,9)+'.webp';
    const {error:uploadError}=await client.storage.from('product-images').upload(path,state.webp,{contentType:'image/webp',cacheControl:'31536000',upsert:false});
    if(uploadError)throw uploadError;
    imageUrl=client.storage.from('product-images').getPublicUrl(path).data.publicUrl;
   }
   const value={
    image_url:imageUrl,
    alt_text:alt,
    width:WIDTH,
    height:HEIGHT,
    aspect_ratio:'16:9',
    fit:$('#heroVisualFit').value,
    position:$('#heroVisualPosition').value,
    background:$('#heroVisualBackground').value,
    quality:Number($('#heroVisualQuality').value),
    format:'image/webp',
    updated_at:new Date().toISOString()
   };
   const {data:existing,error:readError}=await client.from('store_settings').select('setting_key').eq('setting_key','hero_visual').maybeSingle();
   if(readError)throw readError;
   const result=existing
    ?await client.from('store_settings').update({setting_value:value,updated_at:new Date().toISOString()}).eq('setting_key','hero_visual')
    :await client.from('store_settings').insert({setting_key:'hero_visual',setting_value:value});
   if(result.error)throw result.error;
   state.config=value;state.webp=null;state.file=null;revokePreview();
   renderPreviews(imageUrl,value.fit,value.position);
   setStatus('Hero guardado y publicado correctamente · 1672 × 941 px · WebP.');
   button.textContent='Guardado correctamente';
   setTimeout(()=>{if($('#saveHeroVisual'))$('#saveHeroVisual').textContent='Guardar y publicar Hero'},2200);
  }catch(error){console.error('[MV Bichota] Could not save hero visual:',error);setStatus(error.message||'No se pudo guardar la imagen del Hero.',true);button.textContent='Reintentar guardado'}
  finally{button.disabled=false}
 }
 window.MV_RENDER_HERO_ADMIN=async function(){
  const view=$('#view');view.innerHTML='<div class="panel"><p class="loading">Cargando configuración del Hero…</p></div>';
  try{state.config=await getConfig();state.file=null;state.webp=null;revokePreview();render()}
  catch(error){console.error('[MV Bichota] Hero settings load:',error);view.innerHTML='<div class="panel"><h2>No se pudo cargar el editor del Hero</h2><p class="muted">'+esc(error.message)+'</p><p>Comprueba que tu sesión administrativa siga activa y vuelve a intentar.</p><button class="btn primary" id="retryHeroLoad">Reintentar</button></div>';$('#retryHeroLoad').onclick=()=>window.MV_RENDER_HERO_ADMIN()}
 };
 window.addEventListener('beforeunload',revokePreview);
})();