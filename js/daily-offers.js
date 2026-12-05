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
    section.hidden = false;

    if (!window.MV_getSupabaseClient) {
      grid.innerHTML = '<p class="daily-offers__empty">No se pudo conectar con el catálogo. Recarga la página.</p>';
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
        grid.innerHTML = '<p class="daily-offers__empty">No se pudo leer la configuración pública de ofertas. Revisa los permisos de lectura de Supabase.</p>';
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
        grid.innerHTML = '<p class="daily-offers__empty">Próximamente encontrarás aquí nuestras ofertas especiales.</p>';
        return;
      }

      const fallbackEnd = config.startsAt && config.durationHours ? Date.parse(config.startsAt) + Number(config.durationHours) * 3600000 : NaN;
      const endTime = Date.parse(config.endsAt || '') || fallbackEnd;
      if (!Number.isFinite(endTime) || endTime <= Date.now()) {
        grid.innerHTML = '<p class="daily-offers__empty">Las ofertas publicadas han finalizado. Muy pronto tendremos nuevas promociones.</p>';
        return;
      }

      // El administrador guarda el UUID real de Supabase (products.id).
      // Consultamos esos UUID directamente, sin depender de la caché del catálogo.
      const productIds = [...new Set(selectedOffers.map(item => String(item.productId || item.product_id || item.id || '')).filter(Boolean))];
      if (!productIds.length) {
        grid.innerHTML = '<p class="daily-offers__empty">No se encontraron productos vinculados a estas ofertas.</p>';
        return;
      }

      const productResult = await client.from('products')
        .select('id,legacy_id,slug,name,description,price,sale_price,unit,image_url,images,stock,is_available,active,category_id')
        .in('id', productIds)
        .eq('active', true);

      if (productResult.error) throw productResult.error;
      const products = productResult.data || [];

      const offers = selectedOffers.map(offer => {
        const offerProductId = offer.productId || offer.product_id || offer.id;
        const product = products.find(item => String(item.id) === String(offerProductId));
        const discount = Number(offer.discount);
        if (!product || product.is_available === false || Number(product.stock || 0) <= 0 ||
            !Number.isFinite(discount) || discount <= 0 || discount > 90) return null;

        const originalPrice = Number(product.sale_price != null ? product.sale_price : product.price);
        if (!Number.isFinite(originalPrice) || originalPrice <= 0) return null;

        return {
          product,
          discount,
          originalPrice,
          price: Number((originalPrice * (1 - discount / 100)).toFixed(2)),
          cartId: product.legacy_id || product.slug || product.id,
          image: product.image_url || (Array.isArray(product.images) ? product.images[0] : '') || ''
        };
      }).filter(Boolean);

      if (!offers.length) {
        grid.innerHTML = '<p class="daily-offers__empty">Los productos seleccionados no están disponibles o ya no tienen existencias en el catálogo.</p>';
        return;
      }

      grid.innerHTML = offers.map(({ product, discount, originalPrice, price, image }) => {
        return '<article class="daily-offer-card">' +
          '<span class="daily-offer-card__badge">-' + discount + '%</span>' +
          '<div class="daily-offer-card__image" data-offer-detail="' + escapeHTML(product.id) + '" role="button" tabindex="0" aria-label="Ver ficha de ' + escapeHTML(product.name) + '"><img src="' + escapeHTML(image) + '" alt="' + escapeHTML(product.name) + '" loading="lazy"></div>' +
          '<h3 class="daily-offer-card__name">' + escapeHTML(product.name) + '</h3>' +
          '<div class="daily-offer-card__prices"><strong>' + money(price) + '</strong><del>' + money(originalPrice) + '</del></div>' +
          '<span class="daily-offer-card__brand">MV Bichota</span>' +
          '<div class="daily-offer-card__actions"><span class="daily-offer-card__unit">' + escapeHTML(product.unit || 'unidad') + '</span>' +
          '<button type="button" class="daily-offer-card__add" data-offer-product="' + escapeHTML(product.id) + '"><span aria-hidden="true">🛒</span> Añadir</button></div>' +
          '</article>';
      }).join('');

      grid.addEventListener('click', event => {
        const image = event.target.closest('[data-offer-detail]');
        if (image) {
          const offer = offers.find(item => String(item.product.id) === String(image.dataset.offerDetail));
          if (offer && typeof window.MV_openProductDetail === 'function') {
            window.MV_openProductDetail({
              ...offer.product,
              image: offer.image,
              price: offer.price,
              originalPrice: offer.originalPrice,
              priceCup: offer.product.price_cup,
              available: offer.product.is_available !== false
            });
          }
          return;
        }
        const button = event.target.closest('[data-offer-product]');
        if (!button) return;
        const offer = offers.find(item => String(item.product.id) === String(button.dataset.offerProduct));
        if (!offer) return;
        if (!window.mvCart || typeof window.mvCart.addItem !== 'function') {
          showNotification('El carrito todavía se está cargando. Inténtalo de nuevo.');
          return;
        }
        window.mvCart.addItem({
          id: offer.cartId,
          name: offer.product.name,
          price: offer.price,
          image: offer.image,
          unit: offer.product.unit || 'unidad',
          category: ''
        });
      });

      section.hidden = false;
      renderTimer(endTime);
      if (window.MV_DAILY_OFFERS_TIMER) clearInterval(window.MV_DAILY_OFFERS_TIMER);
      window.MV_DAILY_OFFERS_TIMER = setInterval(() => renderTimer(endTime), 1000);
    } catch (error) {
      console.error('[MV Bichota] Error cargando Ofertas del Día desde Supabase:', error);
      grid.innerHTML = '<p class="daily-offers__empty">No se pudieron cargar las ofertas desde Supabase. Comprueba la conexión y los permisos de lectura.</p>';
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
