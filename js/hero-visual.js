/* MV Bichota - carga de la imagen Hero configurada desde Supabase */
(function(){
 'use strict';
 const DEFAULT_ALT='MV Bichota: todo lo que necesitas en un solo lugar. Alimentos, aseo personal y mucho más.';
 function useFallback(image){
  if(!image || image.getAttribute('src')) return;
  const fallback=image.dataset.fallbackSrc;
  if(fallback) image.src=fallback;
 }
 async function applyHeroVisual(){
  const image=document.querySelector('.hero__visual img');
  if(!image)return;
  if(typeof window.MV_getSupabaseClient!=='function'){
   useFallback(image);
   return;
  }
  try{
   const client=window.MV_getSupabaseClient();
   const {data,error}=await client.from('store_settings').select('setting_value').eq('setting_key','hero_visual').maybeSingle();
   if(error)throw error;
   if(!data){
    console.warn('[MV Bichota] No se encontró la configuración hero_visual para visitantes. Comprueba la política RLS Public can read hero visual en Supabase.');
    useFallback(image);
    return;
   }
   let config=data.setting_value||{};
   if(typeof config==='string'){try{config=JSON.parse(config)}catch(_){config={}}}
   if(!config||typeof config!=='object'||typeof config.image_url!=='string'||!config.image_url.trim()){
    useFallback(image);
    return;
   }
   image.src=config.image_url;
   image.alt=String(config.alt_text||DEFAULT_ALT);
   image.width=1672;image.height=941;
   image.style.objectFit=config.fit==='cover'?'cover':'contain';
   image.style.objectPosition=String(config.position||'center center');
  }catch(error){
   console.warn('[MV Bichota] No se pudo cargar la imagen Hero configurada. Se mantiene la imagen de respaldo.',error.message);
   useFallback(image);
  }
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',applyHeroVisual,{once:true});
 else applyHeroVisual();
})();
