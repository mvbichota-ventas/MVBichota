/* Shared catalog source: Supabase only. Public key only; RLS controls visibility. */
(function () {
  'use strict';

  const CACHE_TTL_MS = 60 * 1000;
  let cachedLoad = null;
  let cachedAt = 0;
  let liveUpdatesStarted = false;
  let refreshTimer = null;
  let refreshInFlight = false;


  function mapCategory(category) {
    return {
      id: category.slug || category.id,
      dbId: category.id,
      slug: category.slug || '',
      name: category.name,
      icon: category.icon || 'shopping-bag',
      description: category.description || '',
      image: category.image_url || '',
      active: category.active !== false,
      allowInCombo: category.allow_in_combo !== false,
      sortOrder: Number(category.sort_order || 0),
      parentId: category.parent_id || null
    };
  }

  function getProductDescription(product) {
    const candidates = [
      product && product.description,
      product && product.product_description,
      product && product.short_description,
      product && product.details,
      product && product.descripcion
    ];
    return candidates.find(value => typeof value === 'string' && value.trim())?.trim() || '';
  }

  function productLookupKeys(product) {
    return [product && product.id, product && product.dbId, product && product.legacy_id,
      product && product.legacyId, product && product.slug, product && product.name]
      .filter(value => value != null && String(value).trim())
      .map(value => String(value).trim().toLocaleLowerCase());
  }

  function mapProduct(product, categoryById, localDescription, dailyOffer, popularityByProductId, variantRowsByProductId) {
    const category = product.categories || product.category || categoryById.get(product.category_id) || {};
    const regularPrice = Number(product.price || 0);
    const salePrice = product.sale_price == null ? null : Number(product.sale_price);
    const discounted = Number.isFinite(salePrice) && salePrice > 0 && salePrice < regularPrice;
    const catalogPrice = discounted ? salePrice : regularPrice;
    const offerPercent = Number(dailyOffer?.discount);
    const hasDailyOffer = Number.isFinite(offerPercent) && offerPercent > 0 && offerPercent <= 90;
    const offerPrice = hasDailyOffer ? Number((catalogPrice * (1 - offerPercent / 100)).toFixed(2)) : catalogPrice;

    const mapped = {
      id: product.legacy_id || product.slug || product.id,
      dbId: product.id,
      slug: product.slug || '',
      name: product.name,
      description: getProductDescription(product) || (localDescription || ''),
      price: offerPrice,
      originalPrice: hasDailyOffer ? catalogPrice : (discounted ? regularPrice : null),
      oldPrice: hasDailyOffer ? catalogPrice : (discounted ? regularPrice : null),
      offerOriginalPrice: hasDailyOffer ? catalogPrice : null,
      offerPercent: hasDailyOffer ? offerPercent : null,
      unit: product.unit || 'unidad',
      unitsPerSale: Math.max(1, Math.floor(Number(product.units_per_sale) || 1)),
      category: category.slug || '',
      categoryId: product.category_id || null,
      image: product.image_url || (Array.isArray(product.images) ? product.images[0] : null) || '',
      images: Array.isArray(product.images) ? product.images.filter(image => typeof image === 'string') : [],
      priceCup: product.price_cup == null ? null : Number(product.price_cup),
      stock: Number(product.stock || 0),
      available: product.is_available !== false && Number(product.stock || 0) > 0,
      active: product.active !== false,
      featured: product.featured === true,
      featuredOrder: Number(product.featured_order || 0),
      comboOrder: Number(product.combo_order || product.sort_order || 0),
      sortOrder: Number(product.sort_order ?? 0),
      unitsSold: Number(popularityByProductId.get(String(product.id)) || 0),
      allowInCombo: product.allow_in_combo !== false && product.is_available !== false && Number(product.stock || 0) > 0
    };
    const variantRows = variantRowsByProductId.get(String(product.id)) || [];
    const variants = variantRows.filter(variant => variant.active !== false).map(variant => {
      const regularPrice = Number(variant.price || 0);
      const salePrice = variant.sale_price == null ? null : Number(variant.sale_price);
      const discounted = Number.isFinite(salePrice) && salePrice > 0 && salePrice < regularPrice;
      const catalogPrice = discounted ? salePrice : regularPrice;
      const offerPrice = hasDailyOffer ? Number((catalogPrice * (1 - offerPercent / 100)).toFixed(2)) : catalogPrice;
      const stock = Math.max(0, Number(variant.stock || 0));
      return {
        id: variant.id,
        dbId: variant.id,
        name: variant.name || 'Presentación',
        unit: variant.unit || product.unit || 'unidad',
        price: offerPrice,
        originalPrice: hasDailyOffer ? catalogPrice : (discounted ? regularPrice : null),
        offerOriginalPrice: hasDailyOffer ? catalogPrice : null,
        offerPercent: hasDailyOffer ? offerPercent : null,
        priceCup: variant.price_cup == null ? null : Number(variant.price_cup),
        stock,
        available: product.is_available !== false && variant.is_available !== false && variant.active !== false && stock > 0,
        description: typeof variant.description === 'string' ? variant.description : '',
        image: variant.image_url || '',
        isFeatured: variant.is_featured === true,
        quantityMultiplier: variant.quantity_multiplier == null ? null : Number(variant.quantity_multiplier),
        unitsInPresentation: variant.units_in_presentation == null ? null : Number(variant.units_in_presentation),
        active: variant.active !== false,
        sortOrder: Number(variant.sort_order || 0)
      };
    }).sort((a, b) => a.sortOrder - b.sortOrder);

    if (variants.length) {
      const usesUnitMultipliers = variants.every(variant =>
        Number.isInteger(variant.quantityMultiplier) && variant.quantityMultiplier >= 1
      );
      const usesUnitPresentations = variants.every(variant =>
        Number.isInteger(variant.unitsInPresentation) && variant.unitsInPresentation >= 1
      );
      const featured = (usesUnitMultipliers || usesUnitPresentations)
        ? (variants.find(variant => (usesUnitMultipliers ? variant.quantityMultiplier : variant.unitsInPresentation) === 1) || variants[0])
        : (variants.find(variant => variant.isFeatured) || variants[0]);
      mapped.hasVariants = true;
      mapped.usesUnitMultipliers = usesUnitMultipliers;
      mapped.usesUnitPresentations = usesUnitPresentations;
      mapped.variants = variants;
      mapped.featuredVariant = featured;
      if (!usesUnitMultipliers) {
        mapped.price = featured.price;
        mapped.originalPrice = featured.originalPrice;
        mapped.oldPrice = featured.originalPrice;
        mapped.offerOriginalPrice = featured.offerOriginalPrice;
        mapped.offerPercent = featured.offerPercent;
        mapped.priceCup = featured.priceCup;
        mapped.unit = featured.unit;
        mapped.image = featured.image || mapped.image;
        mapped.description = featured.description || mapped.description;
      }
      mapped.stock = variants.reduce((total, variant) => total + variant.stock, 0);
      mapped.available = variants.some(variant => variant.available);
      mapped.allowInCombo = false;
    } else {
      mapped.hasVariants = false;
      mapped.variants = [];
    }
    return mapped;
  }


  function ensureCatalogStylesheet() {
    if (document.querySelector('link[data-mv-catalog-styles]')) return;
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = 'css/catalog-grid.css?v=20261226-variant-pills1';
    stylesheet.dataset.mvCatalogStyles = 'true';
    document.head.appendChild(stylesheet);
  }

  function installCatalogBehavior() {
    ensureCatalogStylesheet();
    const grid = document.getElementById('productsGrid');
    const controls = document.querySelector('.catalog__controls');
    if (!grid || !controls) return;

    function applyCatalogFilters() {
      const searchInput = document.getElementById('catalogSearch');
      const query = (searchInput ? searchInput.value : '').trim().toLocaleLowerCase('es');
      const resultsBox = document.getElementById('catalogSearchResults');
      const products = window.MV_PUBLIC_PRODUCTS || [];
      const normalize = value => String(value || '').toLocaleLowerCase('es').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '');
      const term = normalize(query);
      const matches = term ? products.filter(product =>
        normalize(product.name).includes(term) ||
        normalize(product.description).includes(term) ||
        normalize(product.category).includes(term)
      ) : [];

      const count = document.getElementById('catalogCount');
      if (count && query) count.textContent = matches.length + ' producto' + (matches.length === 1 ? '' : 's') +
        ' encontrado' + (matches.length === 1 ? '' : 's');

      if (resultsBox) {
        if (!term) {
          resultsBox.hidden = true;
          resultsBox.innerHTML = '';
        } else if (!matches.length) {
          resultsBox.hidden = false;
          resultsBox.innerHTML = '<p class="catalog-search__empty">No se encontraron productos para esta búsqueda.</p>';
        } else {
          resultsBox.hidden = false;
          resultsBox.innerHTML = matches.map(product => {
            const image = product.image || (Array.isArray(product.images) ? product.images[0] : '') || '';
            const category = product.categoryName || product.category || 'Producto';
            const price = Number(product.price || 0).toFixed(2);
            return `<button type="button" class="catalog-search__result" data-product-id="${String(product.id).replace(/"/g, '&quot;')}">
              <img class="catalog-search__image" src="${image}" alt="" loading="lazy">
              <span class="catalog-search__info"><strong>${product.name || 'Producto'}</strong><small>${category}</small></span>
              <span class="catalog-search__price">USD ${price}</span>
            </button>`;
          }).join('');
        }
      }

      // El buscador funciona como una lista de resultados debajo del campo,
      // sin ocultar ni desordenar las tarjetas del catálogo.
      document.querySelectorAll('#catalogo .product-card').forEach(card => { card.hidden = false; });
      const empty = document.getElementById('catalogEmpty');
      if (empty) empty.style.display = 'none';
    }

    if (!document.getElementById('catalogSearch')) {
      const search = document.createElement('input');
      search.id = 'catalogSearch';
      search.className = 'catalog__search';
      search.type = 'search';
      search.placeholder = 'Buscar productos…';
      search.setAttribute('aria-label', 'Buscar productos en el catálogo');

      const wrapper = document.createElement('div');
      wrapper.className = 'catalog-search';
      controls.prepend(wrapper);
      wrapper.appendChild(search);
      const results = document.createElement('div');
      results.id = 'catalogSearchResults';
      results.className = 'catalog-search__results';
      results.hidden = true;
      wrapper.appendChild(results);
      search.addEventListener('input', applyCatalogFilters);

      results.addEventListener('click', event => {
        const result = event.target.closest('.catalog-search__result');
        if (!result) return;
        const productId = result.dataset.productId;
        search.value = '';
        applyCatalogFilters();
        window.requestAnimationFrame(() => {
          const card = Array.from(document.querySelectorAll('#catalogo .product-card')).find(item =>
            String(item.dataset.id || item.querySelector('[data-product-id]')?.dataset.productId || '') === String(productId)
          );
          if (card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.classList.add('is-search-target');
            window.setTimeout(() => card.classList.remove('is-search-target'), 1800);
          }
        });
      });
    }
    function decorateCards() {
      const products = window.MV_PUBLIC_PRODUCTS || [];
      document.querySelectorAll('#catalogo .product-card').forEach(card => {
        const id = card.dataset.id || card.querySelector('[data-product-id]')?.dataset.productId;
        const product = products.find(item => String(item.id) === String(id));
        if (!product || product.available !== false) return;
        const button = card.querySelector('.product-card__cart-btn');
        if (button) {
          if (!button.disabled) button.disabled = true;
          if (button.getAttribute('aria-disabled') !== 'true') {
            button.setAttribute('aria-disabled', 'true');
          }
          if (button.textContent !== 'No disponible') {
            button.textContent = 'No disponible';
          }
          if (!button.classList.contains('is-unavailable')) {
            button.classList.add('is-unavailable');
          }
        }
        if (!card.querySelector('.availability-badge')) {
          const badge = document.createElement('span');
          badge.className = 'availability-badge';
          badge.textContent = Number(product.stock || 0) <= 0 ? 'Agotado' : 'No disponible';
          card.querySelector('.product-card__image')?.appendChild(badge);
        }
      });
    }

    // Solo observar las tarjetas del grid. El buscador y su lista de resultados
    // viven fuera del grid: observar todo el contenedor del catálogo hacía que
    // cada innerHTML de resultados disparara decorateCards(), que volvía a
    // ejecutar applyCatalogFilters() y generaba un ciclo de mutaciones.
    const cardsObserver = new MutationObserver(() => decorateCards());
    cardsObserver.observe(grid, { childList: true, subtree: true });
    decorateCards();

    grid.addEventListener('click', event => {
      if (event.target.closest('.product-card__cart-btn:disabled')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);
  }

  async function loadCatalog() {
    try {
      // Supabase es la única fuente del catálogo público.
      if (!window.supabase || !window.MV_SUPABASE_URL || !window.MV_SUPABASE_KEY) {
        throw new Error('Supabase no está configurado');
      }

      if (typeof window.MV_getSupabaseClient !== 'function') {
        throw new Error('No está disponible el cliente compartido de Supabase');
      }
      const client = window.MV_getSupabaseClient();
      startLiveUpdates(client);

      let timeoutId;
      const loadProducts = async () => {
        // No enumerar columnas: el esquema de Supabase puede variar entre
        // instalaciones y una sola columna opcional provoca HTTP 400 en PostgREST.
        // Leemos las filas y aplicamos el orden en JavaScript para no depender
        // de que sort_order exista en todas las versiones de la tabla.
        return await client.from('products')
          .select('*')
          .eq('active', true);
      };

      const popularityRequest = client.rpc('get_public_product_sales_popularity')
        .then(result => {
          if (result.error) {
            console.warn('[MV Bichota] No se pudo cargar la popularidad; se usará el orden manual:', result.error.message);
            return [];
          }
          return Array.isArray(result.data) ? result.data : [];
        })
        .catch(error => {
          console.warn('[MV Bichota] RPC de popularidad no disponible; se usará el orden manual:', error.message);
          return [];
        });

      const variantsRequest = client.from('product_variants')
        .select('id,product_id,name,unit,price,price_cup,sale_price,stock,active,is_available,sort_order,description,image_url,is_featured,quantity_multiplier,units_in_presentation')
        .eq('active', true).order('sort_order')
        .then(async result => {
          if (!result.error) return result;
          const missingNewColumns = result.error.code === 'PGRST204' || result.error.code === '42703' || /column .* does not exist|could not find the .* column .* schema cache/i.test(result.error.message || '');
          if (!missingNewColumns) return result;
          const mediaFallback = await client.from('product_variants')
            .select('id,product_id,name,unit,price,price_cup,sale_price,stock,active,is_available,sort_order,description,image_url,is_featured,quantity_multiplier')
            .eq('active', true).order('sort_order');
          if (!mediaFallback.error) return mediaFallback;
          return await client.from('product_variants')
            .select('id,product_id,name,unit,price,price_cup,sale_price,stock,active,is_available,sort_order')
            .eq('active', true).order('sort_order');
        })
        .catch(error => ({ data: [], error }));
      const request = Promise.all([
        loadProducts(),
        client.from('categories').select('*').eq('active', true),
        client.from('store_settings').select('setting_value').eq('setting_key', 'daily_offers').maybeSingle(),
        popularityRequest,
        variantsRequest
      ]);
      const timeout = new Promise((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('Supabase tardó más de 10 segundos en responder')),
          10000
        );
      });

      let productResult;
      let categoryResult;
      let dailyOfferResult;
      let popularityRows = [];
      let variantResult;
      try {
        [productResult, categoryResult, dailyOfferResult, popularityRows, variantResult] = await Promise.race([request, timeout]);
      } finally {
        clearTimeout(timeoutId);
      }

      if (productResult.error) throw productResult.error;

      // Si no hay productos activos, respetamos el resultado de Supabase:
      // no sustituimos un catálogo vacío por datos locales desactualizados.
      const productRows = (productResult.data || []).slice().sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0));
      const categoryRows = !categoryResult.error && Array.isArray(categoryResult.data)
        ? categoryResult.data
        : [];
      let dailyOfferConfig = dailyOfferResult && !dailyOfferResult.error ? dailyOfferResult.data?.setting_value : null;
      if (typeof dailyOfferConfig === 'string') {
        try { dailyOfferConfig = JSON.parse(dailyOfferConfig); } catch (_) { dailyOfferConfig = null; }
      }
      const offerStart = Date.parse(dailyOfferConfig?.startsAt || '') || 0;
      const offerEnd = Date.parse(dailyOfferConfig?.endsAt || '') ||
        (offerStart && Number(dailyOfferConfig?.durationHours) ? offerStart + Number(dailyOfferConfig.durationHours) * 3600000 : 0);
      const offersAreActive = dailyOfferConfig?.active === true && (!offerStart || offerStart <= Date.now()) && offerEnd > Date.now();
      const dailyOfferByProductId = new Map();
      if (offersAreActive && Array.isArray(dailyOfferConfig.products)) {
        dailyOfferConfig.products.forEach(offer => {
          const id = String(offer.productId || offer.product_id || offer.id || '');
          const discount = Number(offer.discount);
          if (id && Number.isFinite(discount) && discount > 0 && discount <= 90) dailyOfferByProductId.set(id, { discount });
        });
      }

      const popularityByProductId = new Map((popularityRows || []).map(row => [String(row.product_id), Number(row.units_sold || 0)]));
      let variantRows = [];
      if (variantResult?.error) {
        const missingVariantTable = variantResult.error.code === 'PGRST205' ||
          variantResult.error.code === '42P01' ||
          /product_variants.*(does not exist|schema cache|not found)|relation .*product_variants.*does not exist/i.test(variantResult.error.message || '');
        if (missingVariantTable) {
          console.warn('[MV Bichota] La tabla de presentaciones aún no está instalada; se usará el catálogo tradicional.');
        } else {
          throw variantResult.error;
        }
      } else {
        variantRows = Array.isArray(variantResult?.data) ? variantResult.data : [];
      }
      const variantRowsByProductId = new Map();
      variantRows.forEach(variant => {
        const key = String(variant.product_id);
        if (!variantRowsByProductId.has(key)) variantRowsByProductId.set(key, []);
        variantRowsByProductId.get(key).push(variant);
      });
      const localDescriptions = new Map();

      const categories = categoryRows.map(mapCategory);
      const categoryIdByDbId = new Map(categoryRows.map(category => [String(category.id), String(category.slug || category.id)]));
      categories.forEach(category => {
        category.parentId = category.parentId ? (categoryIdByDbId.get(String(category.parentId)) || null) : null;
      });
      const categoryById = new Map(categoryRows.map(category => [category.id, category]));
      const products = productRows.map(product => {
        const localDescription = productLookupKeys(product)
          .map(key => localDescriptions.get(key))
          .find(description => typeof description === 'string' && description.trim()) || '';
        const mapped = mapProduct(product, categoryById, localDescription, dailyOfferByProductId.get(String(product.id)), popularityByProductId, variantRowsByProductId);
        const stock = Number(product.stock || 0);
        if (!mapped.hasVariants) {
          mapped.available = product.is_available !== false && stock > 0;
          mapped.stock = stock;
        }
        if (!mapped.category) {
          const category = categoryById.get(product.category_id);
          if (category) mapped.category = category.slug || category.id;
        }
        return mapped;
      });

      categories.forEach(category => {
        category.count = products.filter(product => product.category === category.id).length;
      });

      if (categoryResult.error) throw categoryResult.error;
      return { products, categories, business: {}, source: 'supabase' };
    } catch (error) {
      console.error('[MV Bichota] No se pudo cargar el catálogo desde Supabase:', error);
      throw error;

    }
  }

  function startLiveUpdates(client) {
    if (liveUpdatesStarted) return;
    liveUpdatesStarted = true;

    const refresh = async () => {
      if (refreshInFlight || document.hidden) return;
      refreshInFlight = true;
      try {
        invalidate();
        const data = await load({ forceRefresh: true });
        window.dispatchEvent(new CustomEvent('mv:catalog-updated', {
          detail: copyForConsumer(data)
        }));
      } catch (error) {
        console.warn('[MV Bichota] No se pudo actualizar el catálogo automáticamente:', error.message);
      } finally {
        refreshInFlight = false;
      }
    };

    // Realtime acelera los cambios; el sondeo cubre proyectos donde
    // products/categories aún no están habilitados en la publicación Realtime.
    try {
      client.channel('mv-public-catalog')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, () => {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(refresh, 350);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, () => {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(refresh, 350);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'product_variants' }, () => {
          clearTimeout(refreshTimer);
          refreshTimer = setTimeout(refresh, 350);
        })
        .subscribe();
    } catch (error) {
      console.warn('[MV Bichota] Realtime no está disponible; se usará actualización periódica:', error.message);
    }

    window.setInterval(refresh, 45000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) refresh();
    });
  }

  function copyForConsumer(data) {
    return {
      ...data,
      products: (data.products || []).map(product => ({ ...product })),
      categories: (data.categories || []).map(category => ({ ...category }))
    };
  }

  async function load(options = {}) {
    const forceRefresh = options && options.forceRefresh === true;
    const cacheIsFresh = cachedLoad && Date.now() - cachedAt < CACHE_TTL_MS;

    if (forceRefresh || !cacheIsFresh) {
      cachedAt = Date.now();
      cachedLoad = loadCatalog().catch(error => {
        cachedLoad = null;
        throw error;
      });
    }

    const data = await cachedLoad;
    window.MV_PUBLIC_PRODUCTS = data.products || [];
    return copyForConsumer(data);
  }

  function invalidate() {
    cachedLoad = null;
    cachedAt = 0;
  }

  window.MVStoreData = { load, invalidate };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installCatalogBehavior, { once: true });
  } else {
    installCatalogBehavior();
  }
})();
