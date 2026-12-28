/* MV Bichota · Ofertas del Día. Los productos se leen del catálogo público de Supabase. */
(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const money = value => 'USD ' + Number(value || 0).toFixed(2);
  const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  function renderTimer(endTime) {
    const timer = $('#dailyOffersTimer');
    if (!timer) return;
    const remaining = Math.max(0, endTime - Date.now());
    const hours = Math.floor(remaining / 3600000);
    const minutes = Math.floor((remaining % 3600000) / 60000);
    const seconds = Math.floor((remaining % 60000) / 1000);
    timer.innerHTML = '<b>' + String(hours).padStart(2, '0') + '</b><i>:</i><b>' +
      String(minutes).padStart(2, '0') + '</b><i>:</i><b>' +
      String(seconds).padStart(2, '0') + '</b>';
    if (remaining <= 0) {
      $('#dailyOffers').hidden = true;
      clearInterval(window.MV_DAILY_OFFERS_TIMER);
    }
  }

  function showNotification(message) {
    const notice = document.createElement('div');
    notice.className = 'daily-offers__notice';
    notice.textContent = message;
    document.body.appendChild(notice);
    setTimeout(() => notice.remove(), 2400);
  }

  async function init() {
    const section = $('#dailyOffers');
    const grid = $('#dailyOffersGrid');
    if (!section || !grid) return;
    // La sección permanece oculta hasta confirmar que existen ofertas válidas y vigentes.
    section.hidden = true;
    if (window.MV_DAILY_OFFERS_TIMER) clearInterval(window.MV_DAILY_OFFERS_TIMER);

    if (!window.MV_getSupabaseClient) {
      console.error('[MV Bichota] No está disponible la conexión con Supabase para cargar Ofertas del Día.');
      return;
    }

    try {
      const client = window.MV_getSupabaseClient();

      // Leer siempre la configuración publicada directamente desde Supabase.
      const settingResult = await client.from('store_settings')
        .select('setting_value')
        .eq('setting_key', 'daily_offers')
        .maybeSingle();

      if (settingResult.error) throw settingResult.error;
      if (!settingResult.data) {
        console.error('[MV Bichota] Supabase no devolvió la fila daily_offers. Comprueba la política RLS para el rol anon.');
        return;
      }
      let config = settingResult.data.setting_value;
      // Compatibilidad con filas antiguas que guardaron el JSON como texto.
      if (typeof config === 'string') {
        try { config = JSON.parse(config); } catch (_) { config = null; }
      }
      const active = config?.active === true || config?.active === 'true' || config?.active === 1;
      const selectedOffers = Array.isArray(config?.products) ? config.products : [];

      if (!active || !selectedOffers.length) {
        return;
      }

      const fallbackEnd = config.startsAt && config.durationHours ? Date.parse(config.startsAt) + Number(config.durationHours) * 3600000 : NaN;
      const endTime = Date.parse(config.endsAt || '') || fallbackEnd;
      if (!Number.isFinite(endTime) || endTime <= Date.now()) {
        return;
      }

      // El administrador guarda el UUID real de Supabase (products.id).
      // Consultamos esos UUID directamente, sin depender de la caché del catálogo.
      const productIds = [...new Set(selectedOffers.map(item => String(item.productId || item.product_id || item.id || '')).filter(Boolean))];
      if (!productIds.length) {
        return;
      }

      const productResult = await client.from('products')
        .select('id,legacy_id,slug,name,description,price,sale_price,unit,image_url,images,stock,is_available,active,category_id')
        .in('id', productIds)
        .eq('active', true);

      if (productResult.error) throw productResult.error;
      const products = productResult.data || [];
      let variantRows = [];
      const variantResult = await client.from('product_variants').select('id,product_id,name,unit,price,price_cup,sale_price,stock,active,is_available,sort_order').in('product_id', productIds).eq('active', true).order('sort_order');
      if (variantResult.error) {
        const missingVariantTable = variantResult.error.code === 'PGRST205' ||
          variantResult.error.code === '42P01' ||
          /product_variants.*(does not exist|schema cache|not found)|relation .*product_variants.*does not exist/i.test(variantResult.error.message || '');
        if (!missingVariantTable) throw variantResult.error;
      } else {
        variantRows = Array.isArray(variantResult.data) ? variantResult.data : [];
      }
      const variantsByProductId = new Map();
      variantRows.forEach(variant => {
        const key = String(variant.product_id);
        if (!variantsByProductId.has(key)) variantsByProductId.set(key, []);
        variantsByProductId.get(key).push(variant);
      });

      const offers = selectedOffers.map(offer => {
        const offerProductId = offer.productId || offer.product_id || offer.id;
        const product = products.find(item => String(item.id) === String(offerProductId));
        const discount = Number(offer.discount);
        if (!product || !Number.isFinite(discount) || discount <= 0 || discount > 90) return null;

        const variants = (variantsByProductId.get(String(product.id)) || []).filter(variant => variant.active !== false).map(variant => {
          const regular = Number(variant.price || 0);
          const sale = variant.sale_price == null ? null : Number(variant.sale_price);
          const base = Number.isFinite(sale) && sale > 0 && sale < regular ? sale : regular;
          const stock = Math.max(0, Number(variant.stock || 0));
          return {
            id: variant.id, dbId: variant.id, name: variant.name,
            unit: variant.unit || product.unit || 'unidad',
            price: Number((base * (1 - discount / 100)).toFixed(2)),
            originalPrice: base,
            stock,
            available: variant.is_available !== false && stock > 0
          };
        });
        const hasVariants = variants.length > 0;
        const availableVariants = variants.filter(variant => variant.available);
        if (hasVariants && (product.is_available === false || !availableVariants.length)) return null;
        if (!hasVariants && (product.is_available === false || Number(product.stock || 0) <= 0)) return null;

        const baseSale = product.sale_price == null ? null : Number(product.sale_price);
        const baseProductPrice = Number.isFinite(baseSale) && baseSale > 0 && baseSale < Number(product.price || 0)
          ? baseSale : Number(product.price || 0);
        const lowestVariant = hasVariants
          ? availableVariants.reduce((lowest, variant) => !lowest || variant.price < lowest.price ? variant : lowest, null)
          : null;
        const originalPrice = lowestVariant ? lowestVariant.originalPrice : baseProductPrice;
        const price = lowestVariant
          ? lowestVariant.price
          : Number((baseProductPrice * (1 - discount / 100)).toFixed(2));
        if (!Number.isFinite(originalPrice) || originalPrice <= 0) return null;

        const cartId = product.legacy_id || product.slug || product.id;
        const cartProduct = {
          ...product,
          id: cartId,
          dbId: product.id,
          hasVariants,
          variants,
          price: hasVariants ? price : price,
          stock: hasVariants ? variants.reduce((sum, variant) => sum + variant.stock, 0) : Number(product.stock || 0),
          is_available: hasVariants ? availableVariants.length > 0 : product.is_available !== false,
          unit: hasVariants ? (availableVariants.slice().sort((a,b)=>a.price-b.price)[0].unit) : (product.unit || 'unidad')
        };

        return {
          product: cartProduct,
          discount,
          originalPrice: baseOriginalPrice,
          price,
          image: product.image_url || (Array.isArray(product.images) ? product.images[0] : '') || ''
        };
      }).filter(Boolean);

      if (!offers.length) {
        return;
      }

      grid.innerHTML = offers.map(({ product, discount, originalPrice, price, image }) => {
        return '<article class="daily-offer-card">' +
          '<span class="daily-offer-card__badge">-' + discount + '%</span>' +
          '<div class="daily-offer-card__image"><img src="' + escapeHTML(image) + '" alt="' + escapeHTML(product.name) + '" loading="lazy"></div>' +
          '<h3 class="daily-offer-card__name">' + escapeHTML(product.name) + '</h3>' +
          '<div class="daily-offer-card__prices"><strong>' + (product.hasVariants ? 'Desde ' : '') + money(price) + '</strong><del>' + money(originalPrice) + '</del></div>' +
          '<span class="daily-offer-card__brand">MV Bichota</span>' +
          '<div class="daily-offer-card__actions"><span class="daily-offer-card__unit">' + escapeHTML(product.hasVariants ? 'Varias presentaciones' : (product.unit || 'unidad')) + '</span>' +
          '<button type="button" class="daily-offer-card__add" data-offer-product="' + escapeHTML(product.id) + '"><span aria-hidden="true">' + (product.hasVariants ? '↗' : '🛒') + '</span> ' + (product.hasVariants ? 'Ver presentaciones' : 'Añadir') + '</button></div>' +
          '</article>';
      }).join('');

      grid.addEventListener('click', async event => {
        const button = event.target.closest('[data-offer-product]');
        if (!button) return;
        event.preventDefault();
        event.stopPropagation();
        const offer = offers.find(item => String(item.product.id) === String(button.dataset.offerProduct));
        if (!offer) return;
        if (offer.product.hasVariants) {
          try {
            let catalog = window.MV_PUBLIC_PRODUCTS || [];
            let mapped = catalog.find(item => String(item.dbId) === String(offer.product.dbId));
            if (!mapped && window.MVStoreData?.load) {
              const loaded = await window.MVStoreData.load();
              catalog = loaded.products || [];
              mapped = catalog.find(item => String(item.dbId) === String(offer.product.dbId));
            }
            if (mapped && typeof window.MV_openProductDetail === 'function') {
              window.MV_openProductDetail(mapped.id);
            } else {
              showNotification('Abre la ficha del producto para seleccionar una presentación.');
            }
          } catch (error) {
            console.error('[MV Bichota] No se pudo abrir el selector desde Ofertas del Día:', error);
            showNotification('No se pudo cargar la ficha. Inténtalo desde el catálogo.');
          }
          return;
        }
        if (!window.mvCart || typeof window.mvCart.addItem !== 'function') {
          showNotification('El carrito todavía se está cargando. Inténtalo de nuevo.');
          return;
        }
        const added = window.mvCart.addItem({
          id: offer.product.id,
          dbId: offer.product.dbId || offer.product.id,
          hasVariants: offer.product.hasVariants === true,
          variants: offer.product.variants || [],
          name: offer.product.name,
          price: offer.price,
          offerOriginalPrice: offer.originalPrice,
          offerPercent: offer.discount,
          image: offer.image,
          unit: offer.product.unit || 'unidad',
          category: ''
        });
        if (added === false) return;
      });

      section.hidden = false;
      renderTimer(endTime);
      if (window.MV_DAILY_OFFERS_TIMER) clearInterval(window.MV_DAILY_OFFERS_TIMER);
      window.MV_DAILY_OFFERS_TIMER = setInterval(() => renderTimer(endTime), 1000);
    } catch (error) {
      console.error('[MV Bichota] Error cargando Ofertas del Día desde Supabase:', error);
      section.hidden = true;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
