/* MV Bichota — eliminación de fondo con IA en el navegador.
 * Runtime: Transformers.js (Apache-2.0).
 * Modelo: IS-Net general-use, cuantizado int8 (~44 MB), Apache-2.0.
 * La fotografía se procesa localmente; solo se descargan el runtime y los pesos del modelo.
 */
(function(){
'use strict';
const MODEL='drodriguezgdu/pim-rmbg-isnet';
const TRANSFORMERS_URL='https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2/+esm';
let runtimePromise=null,segmenterPromise=null;
function report(callback,detail){if(typeof callback==='function')callback(detail||{});}
async function getSegmenter(onProgress){
 if(!runtimePromise){
  runtimePromise=import(TRANSFORMERS_URL).then(mod=>{
   if(!mod||typeof mod.pipeline!=='function')throw new Error('No se pudo cargar el motor de IA.');
   if(mod.env)mod.env.useBrowserCache=true;
   return mod;
  }).catch(error=>{runtimePromise=null;throw error});
 }
 const runtime=await runtimePromise;
 if(!segmenterPromise){
  segmenterPromise=runtime.pipeline('image-segmentation',MODEL,{dtype:'q8',progress_callback:event=>report(onProgress,event)})
   .catch(error=>{segmenterPromise=null;throw error});
 }
 return segmenterPromise;
}
function loadImage(url){return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('No se pudo abrir la fotografía para procesarla.'));image.src=url;});}
function toPng(canvas){return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('No se pudo generar la imagen editada.')),'image/png'));}
async function remove(url,background,onProgress){
 if(!url)throw new Error('No hay una fotografía seleccionada.');
 report(onProgress,{status:'loading',message:'Preparando el modelo de IA…'});
 const segmenter=await getSegmenter(onProgress);
 report(onProgress,{status:'processing',message:'Analizando el producto…'});
 const [image,segments]=await Promise.all([loadImage(url),segmenter(url,{mask_threshold:0.35})]);
 const segment=Array.isArray(segments)?segments[0]:segments,mask=segment&&segment.mask;
 if(!mask||!mask.data||!mask.width||!mask.height)throw new Error('La IA no pudo generar una máscara para esta fotografía.');
 const scale=Math.min(1,2400/Math.max(image.naturalWidth,image.naturalHeight));
 const width=Math.max(1,Math.round(image.naturalWidth*scale)),height=Math.max(1,Math.round(image.naturalHeight*scale));
 const subject=document.createElement('canvas');subject.width=width;subject.height=height;
 const subjectCtx=subject.getContext('2d',{willReadFrequently:true});
 if(!subjectCtx)throw new Error('El navegador no pudo preparar la imagen.');
 subjectCtx.imageSmoothingEnabled=true;subjectCtx.imageSmoothingQuality='high';subjectCtx.drawImage(image,0,0,width,height);
 const maskCanvas=document.createElement('canvas');maskCanvas.width=mask.width;maskCanvas.height=mask.height;
 const maskCtx=maskCanvas.getContext('2d'),maskPixels=maskCtx.createImageData(mask.width,mask.height);
 const channels=Math.max(1,Number(mask.channels)||1),source=mask.data;
 for(let i=0,p=0;i<mask.width*mask.height;i++,p+=4){
  let alpha=Number(source[i*channels])||0;if(alpha<=1)alpha*=255;
  alpha=Math.max(0,Math.min(255,Math.round(alpha)));
  maskPixels.data[p]=255;maskPixels.data[p+1]=255;maskPixels.data[p+2]=255;maskPixels.data[p+3]=alpha;
 }
 maskCtx.putImageData(maskPixels,0,0);
 const scaledMask=document.createElement('canvas');scaledMask.width=width;scaledMask.height=height;
 const scaledMaskCtx=scaledMask.getContext('2d',{willReadFrequently:true});
 scaledMaskCtx.imageSmoothingEnabled=true;scaledMaskCtx.imageSmoothingQuality='high';scaledMaskCtx.drawImage(maskCanvas,0,0,width,height);
 const alphaPixels=scaledMaskCtx.getImageData(0,0,width,height).data,imagePixels=subjectCtx.getImageData(0,0,width,height);
 for(let i=0,p=3;i<width*height;i++,p+=4)imagePixels.data[p]=alphaPixels[p];
 subjectCtx.putImageData(imagePixels,0,0);
 let output=subject;
 if(background==='white'){
  output=document.createElement('canvas');output.width=width;output.height=height;
  const outCtx=output.getContext('2d');outCtx.fillStyle='#ffffff';outCtx.fillRect(0,0,width,height);outCtx.drawImage(subject,0,0);
 }else if(background!=='transparent')throw new Error('Tipo de fondo no válido.');
 report(onProgress,{status:'encoding',message:'Preparando resultado…',progress:96});
 const blob=await toPng(output);
 report(onProgress,{status:'complete',message:'Edición terminada.',progress:100});
 return new File([blob],'mv-bichota-'+(background==='white'?'fondo-blanco':'sin-fondo')+'.png',{type:'image/png',lastModified:Date.now()});
}
window.MVBackgroundRemoval={remove};
})();