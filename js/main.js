/**
 * MV Bichota - Main Application Controller
 * Dynamic product loading, search, catalog, categories, interactions
 */

(function() {
    'use strict';

    // ================================================
    // Global State
    // ================================================
    let allProducts = [];
    let storeCategories = [];
    let storeBusiness = {};
    let currentCategory = 'all';
    let currentSearchQuery = '';
    let currentSort = 'default';
    const expandedCategoryIds = new Set();

    // ================================================
    // Embedded products fallback (for file:// protocol)
    // ================================================
    const EMBEDDED_BUSINESS = {
        name: "MV Bichota",
        tagline: "Todo lo que necesitas, en un solo lugar",
        whatsapp: "+5354658602",
        freeDeliveryMin: 50.00
    };

    // ================================================
    // Load Data
    // ================================================
    async function loadData(options = {}) {
        try {
            if (!window.MVStoreData) throw new Error('No está disponible el servicio del catálogo Supabase.');
            const data = await window.MVStoreData.load(options);
            allProducts = Array.isArray(data.products) ? data.products : [];
            storeCategories = Array.isArray(data.categories) ? data.categories : [];
            storeBusiness = data.business || {};
            window.MV_STORE_CATALOG_SOURCE = 'supabase';
        } catch (e) {
            console.error('[MV Bichota] No se pudo cargar el catálogo desde Supabase:', e);
            allProducts = [];
            storeCategories = [];
            storeBusiness = {};
            window.MV_STORE_CATALOG_SOURCE = 'unavailable';
        }
        allProducts = allProducts.filter(p => p.active !== false);
        storeCategories.forEach(cat => {
            cat.count = allProducts.filter(p => p.category === cat.id).length;
        });
        initCatalog();
        initCategories();
        initSearch();
        if (!allProducts.length) {
            const grid = document.querySelector('#productsGrid, #products-grid, .products-grid');
            if (grid) grid.innerHTML = '<div class="empty-state"><h3>Catálogo temporalmente no disponible</h3><p>No se pudieron cargar los productos desde Supabase. Intenta actualizar la página más tarde.</p></div>';
        }
    }

    // ================================================
    // Catalog - Product Grid
    // ================================================
    function initCatalog() {
        renderProducts();
        setupSortListener();
    }

    function getFilteredProducts() {
        let products = [...allProducts];

        // Filter by category
        if (currentCategory !== 'all') {
            // Aceptar tanto el slug usado por el catálogo como el UUID de Supabase.
            const selected = new Set();
            const queue = [String(currentCategory)];
            const visited = new Set();
            while (queue.length) {
                const parentKey = queue.shift();
                if (visited.has(parentKey)) continue;
                visited.add(parentKey);
                const parent = storeCategories.find(category =>
                    [category.id, category.dbId, category.slug]
                        .filter(value => value != null && value !== '')
                        .some(value => String(value) === parentKey)
                );
                if (parent) {
                    [parent.id, parent.dbId, parent.slug].forEach(value => {
                        if (value != null && value !== '') selected.add(String(value));
                    });
                    storeCategories.filter(category =>
                        category.parentId != null &&
                        [parent.id, parent.dbId, parent.slug].some(value =>
                            value != null && String(value) === String(category.parentId)
                        )
                    ).forEach(child => {
                        [child.id, child.dbId, child.slug].forEach(value => {
                            if (value != null && value !== '') queue.push(String(value));
                        });
                    });
                } else {
                    selected.add(parentKey);
                }
            }
            products = products.filter(product =>
                [product.category, product.categoryId, product.category_id]
                    .filter(value => value != null && value !== '')
                    .some(value => selected.has(String(value)))
            );
        }

        // Búsqueda integrada debajo de las categorías.
        if (currentSearchQuery) {
            const query = currentSearchQuery.toLocaleLowerCase();
            products = products.filter(product => [
                product.name,
                product.description,
                getCategoryName(product.category),
                product.brand,
                product.unit
            ].some(value => String(value || '').toLocaleLowerCase().includes(query)));
        }

        // Sort
        switch (currentSort) {
            case 'price-asc':
                products.sort((a, b) => a.price - b.price);
                break;
            case 'price-desc':
                products.sort((a, b) => b.price - a.price);
                break;
            case 'name-asc':
                products.sort((a, b) => a.name.localeCompare(b.name));
                break;
            case 'featured':
                products.sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0));
                break;
            default:
                // Keep original order (comboOrder)
                products.sort((a, b) => a.comboOrder - b.comboOrder);
        }

        return products;
    }

    function renderProducts() {
        const grid = document.getElementById('productsGrid');
        const countEl = document.getElementById('catalogCount');
        const emptyEl = document.getElementById('catalogEmpty');
        const loadingEl = document.getElementById('catalogLoading');

        if (!grid) return;

        // Hide loading
        if (loadingEl) loadingEl.style.display = 'none';

        const products = getFilteredProducts();

        if (products.length === 0) {
            grid.innerHTML = '';
            if (emptyEl) emptyEl.style.display = 'flex';
            if (countEl) countEl.textContent = '';
            return;
        }

        if (emptyEl) emptyEl.style.display = 'none';
        if (countEl) {
            const catName = currentCategory === 'all' ? '' : ` en ${getCategoryName(currentCategory)}`;
            countEl.textContent = `${products.length} producto${products.length !== 1 ? 's' : ''}${catName}`;
        }

        grid.innerHTML = products.map(p => createProductCard(p)).join('');

        // Re-init Lucide icons for new elements
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }

        // Attach event listeners to new cards
        attachProductCardListeners();
    }

    function createProductCard(product) {
        const categoryName = getCategoryName(product.category);
        const hasDiscount = product.originalPrice && product.originalPrice > product.price;
        const discount = hasDiscount ? Math.round((1 - product.price / product.originalPrice) * 100) : 0;

        let badgeHtml = '';
        if (product.featured) {
            badgeHtml = '<div class="product-card__badge new">Popular</div>';
        } else if (discount > 0) {
            badgeHtml = `<div class="product-card__badge">-${discount}%</div>`;
        }

        return `
            <div class="product-card" data-id="${product.id}" data-category="${product.category}">
                <button class="product-card__wishlist" aria-label="Agregar ${product.name} a favoritos" tabindex="0">
                    <i data-lucide="heart"></i>
                </button>
                <div class="product-card__header">
                    ${badgeHtml}
                    <span class="product-card__category">${categoryName}</span>
                    <h3 class="product-card__title">${product.name}</h3>
                </div>
                <div class="product-card__image" data-product-detail="${product.id}" role="button" tabindex="0" aria-label="Abrir ficha de ${product.name}">
                    <img src="${product.image}" alt="${product.name}" loading="lazy" decoding="async" width="300" height="300">
                </div>
                <div class="product-card__footer">
                    <div class="product-card__price">
                        ${hasDiscount ? `<span class="price-original">USD ${product.originalPrice.toFixed(2)}</span>` : ''}
                        <span class="price-current">USD ${Number(product.price || 0).toFixed(2)}</span>
                        ${product.priceCup != null ? `<span class="price-cup">CUP ${Number(product.priceCup).toFixed(2)}</span>` : ''}
                    </div>
                    <button class="product-card__cart-btn" data-product-id="${product.id}" aria-label="Agregar ${product.name} al carrito">
                        <i data-lucide="shopping-cart"></i>
                        Agregar
                    </button>
                </div>
            </div>
        `;
    }


    // Ficha individual reutilizable para cualquier producto del catálogo.
    function escapeProductText(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[char]));
    }

    function ensureProductDetailModal() {
        let modal = document.getElementById('mvProductDetailModal');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'mvProductDetailModal';
        modal.className = 'mv-product-detail';
        modal.setAttribute('aria-hidden', 'true');
        modal.innerHTML = `
            <div class="mv-product-detail__backdrop" data-detail-close></div>
            <section class="mv-product-detail__dialog" role="dialog" aria-modal="true" aria-labelledby="mvDetailTitle">
                <div class="mv-product-detail__toolbar">
                    <button type="button" class="mv-product-detail__back" id="mvDetailBack"><i data-lucide="arrow-left"></i><span>Regresar</span></button>
                    <span class="mv-product-detail__brand">MV BICHOTA <small>Tu supermercado premium</small></span>
                    <button class="mv-product-detail__close" type="button" aria-label="Cerrar ficha" data-detail-close><i data-lucide="x"></i></button>
                </div>
                <div class="mv-product-detail__breadcrumb"><span>Inicio</span><i data-lucide="chevron-right"></i><span id="mvDetailBreadcrumbCategory">Catálogo</span><i data-lucide="chevron-right"></i><strong id="mvDetailBreadcrumbName">Producto</strong></div>
                <div class="mv-product-detail__layout">
                    <div class="mv-product-detail__primary">
                        <div class="mv-product-detail__gallery">
                            <div class="mv-product-detail__main-image"><span class="mv-product-detail__image-badge">Calidad seleccionada</span><img id="mvDetailImage" src="" alt=""><div class="mv-product-detail__image-fallback" id="mvDetailImageFallback" hidden><span aria-hidden="true">▧</span><strong>Imagen no disponible</strong><small>Este producto todavía no tiene una fotografía válida.</small></div></div>
                            <div class="mv-product-detail__thumbs" id="mvDetailThumbs"></div>
                        </div>
                        <div class="mv-product-detail__info">
                            <span class="mv-product-detail__category" id="mvDetailCategory"></span>
                            <h2 id="mvDetailTitle"></h2>
                            <div class="mv-product-detail__rating" id="mvDetailRating" hidden><span aria-hidden="true">★★★★★</span><small id="mvDetailRatingText"></small></div>
                            <div class="mv-product-detail__prices" id="mvDetailPrices"></div>
                            <p class="mv-product-detail__description" id="mvDetailDescription"></p>
                            <div class="mv-product-detail__purchase-meta">
                                <p class="mv-product-detail__unit" id="mvDetailUnit"></p>
                                <div class="mv-product-detail__status" id="mvDetailStatus"></div>
                            </div>
                            <div class="mv-product-detail__purchase">
                                <div class="mv-product-detail__quantity" aria-label="Cantidad">
                                    <button type="button" id="mvDetailMinus" aria-label="Disminuir cantidad">−</button>
                                    <output id="mvDetailQuantity">1</output>
                                    <button type="button" id="mvDetailPlus" aria-label="Aumentar cantidad">+</button>
                                </div>
                                <button type="button" class="mv-product-detail__add" id="mvDetailAdd"><i data-lucide="shopping-cart"></i> Agregar al carrito</button>
                            </div>
                            <button type="button" class="mv-product-detail__favorite" id="mvDetailFavorite"><i data-lucide="heart"></i><span>Agregar a favoritos</span></button>
                            <div class="mv-product-detail__service"><span><i data-lucide="truck"></i><b>Envíos</b><small>Coordinados contigo</small></span><span><i data-lucide="shield-check"></i><b>Compra segura</b><small>Atención personalizada</small></span><span><i data-lucide="headset"></i><b>Te ayudamos</b><small>Por WhatsApp</small></span></div>
                        </div>
                    </div>
                    <section class="mv-product-detail__details" aria-label="Información del producto">
                        <div class="mv-product-detail__tabs" role="tablist" aria-label="Información">
                            <button type="button" class="is-active" role="tab" aria-selected="true" data-detail-tab="description">Descripción</button>
                            <button type="button" role="tab" aria-selected="false" data-detail-tab="features">Características</button>
                            <button type="button" role="tab" aria-selected="false" data-detail-tab="reviews">Opiniones</button>
                            <button type="button" role="tab" aria-selected="false" data-detail-tab="faq">Preguntas frecuentes</button>
                        </div>
                        <div class="mv-product-detail__tab-panel" data-detail-panel="description"><h3>Descripción del producto</h3><p id="mvDetailLongDescription"></p></div>
                        <div class="mv-product-detail__tab-panel" data-detail-panel="features" hidden><h3>Características</h3><dl id="mvDetailFeatures"></dl></div>
                        <div class="mv-product-detail__tab-panel" data-detail-panel="reviews" hidden><h3>Opiniones de clientes</h3><p class="mv-product-detail__empty-note">Todavía no hay opiniones publicadas para este producto.</p></div>
                        <div class="mv-product-detail__tab-panel" data-detail-panel="faq" hidden><h3>Preguntas frecuentes</h3><details><summary>¿Cómo puedo comprar este producto?</summary><p>Selecciona la cantidad y pulsa «Agregar al carrito» para continuar con tu pedido.</p></details><details><summary>¿Cómo confirmo la disponibilidad?</summary><p>La disponibilidad mostrada corresponde a la información actual del catálogo. Puedes consultarnos por WhatsApp.</p></details></div>
                    </section>
                    <section class="mv-detail-recommendations" aria-labelledby="mvDetailRecommendationsTitle">
                        <div class="mv-detail-recommendations__header"><div><span>COMPLEMENTA TU COMPRA</span><h3 id="mvDetailRecommendationsTitle">También te puede interesar</h3></div><p>Productos relacionados</p></div>
                        <div class="mv-detail-recommendations__grid" id="mvDetailRecommendations" aria-live="polite"></div>
                    </section>
                </div>
                <div class="mv-detail-sticky-buy" id="mvDetailStickyBuy" aria-label="Compra rápida"><div class="mv-detail-sticky-buy__price" id="mvDetailStickyPrice"></div><button type="button" id="mvDetailStickyAdd"><i data-lucide="shopping-cart"></i><span>Agregar</span></button></div>
            </section>`;
        document.body.appendChild(modal);

        const close = () => {
            modal.classList.remove('is-open');
            modal.setAttribute('aria-hidden', 'true');
            document.body.classList.remove('mv-detail-open');
        };
        modal.querySelectorAll('[data-detail-close]').forEach(el => el.addEventListener('click', close));
        modal.querySelector('#mvDetailBack').addEventListener('click', close);
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && modal.classList.contains('is-open')) close();
        });
        modal.querySelectorAll('[data-detail-tab]').forEach(tab => {
            tab.addEventListener('click', () => {
                const selected = tab.dataset.detailTab;
                modal.querySelectorAll('[data-detail-tab]').forEach(item => {
                    const active = item === tab;
                    item.classList.toggle('is-active', active);
                    item.setAttribute('aria-selected', active ? 'true' : 'false');
                });
                modal.querySelectorAll('[data-detail-panel]').forEach(panel => {
                    panel.hidden = panel.dataset.detailPanel !== selected;
                });
            });
        });
        modal.querySelector('#mvDetailFavorite').addEventListener('click', () => {
            const product = modal._product;
            if (!product) return;
            const button = modal.querySelector('#mvDetailFavorite');
            let favorites = [];
            try { favorites = JSON.parse(localStorage.getItem('mv_bichota_favorites') || '[]'); } catch (_) {}
            const id = String(product.id || product.dbId || product.slug || '');
            const exists = favorites.some(item => String(item.id) === id);
            favorites = exists
                ? favorites.filter(item => String(item.id) !== id)
                : [...favorites, { id, name: product.name, image: product.image, price: product.price }];
            try { localStorage.setItem('mv_bichota_favorites', JSON.stringify(favorites)); } catch (_) {}
            button.classList.toggle('is-favorite', !exists);
            button.querySelector('span').textContent = exists ? 'Agregar a favoritos' : 'Agregado a favoritos';
        });
        modal._close = close;
        modal._quantity = 1;
        modal._product = null;

        document.getElementById('mvDetailMinus').addEventListener('click', () => {
            modal._quantity = Math.max(1, modal._quantity - 1);
            document.getElementById('mvDetailQuantity').textContent = modal._quantity;
        });
        document.getElementById('mvDetailPlus').addEventListener('click', () => {
            const product = modal._product;
            const max = Number(product && product.stock) > 0 ? Number(product.stock) : 99;
            modal._quantity = Math.min(max, modal._quantity + 1);
            document.getElementById('mvDetailQuantity').textContent = modal._quantity;
        });
        document.getElementById('mvDetailAdd').addEventListener('click', () => {
            const product = modal._product;
            if (!product || product.available === false || (Number(product.stock) === 0 && product.stock != null)) return;
            if (window.mvCart) window.mvCart.addItem({
                id: product.id, name: product.name, price: product.price,
                priceCup: product.priceCup, image: product.image,
                category: getCategoryName(product.category), unit: product.unit || 'unidad'
            }, modal._quantity);
            modal._close();
        });
        modal.querySelector('#mvDetailStickyAdd').addEventListener('click', () => {
            modal.querySelector('#mvDetailAdd').click();
        });
        const dialog = modal.querySelector('.mv-product-detail__dialog');
        const updateStickyBuy = () => {
            const purchase = modal.querySelector('.mv-product-detail__purchase');
            const sticky = modal.querySelector('#mvDetailStickyBuy');
            if (!purchase || !sticky || !modal.classList.contains('is-open')) return;
            const bounds = purchase.getBoundingClientRect();
            const viewport = dialog.getBoundingClientRect();
            const visible = bounds.bottom > viewport.top + 8 && bounds.top < viewport.bottom - 8;
            sticky.classList.toggle('is-visible', !visible);
        };
        dialog.addEventListener('scroll', updateStickyBuy, { passive: true });
        window.addEventListener('resize', updateStickyBuy, { passive: true });
        modal._updateStickyBuy = updateStickyBuy;
        return modal;
    }

    function openProductDetail(productOrId) {
        const input = productOrId && typeof productOrId === 'object' ? productOrId : null;
        const lookupId = input
            ? (input.dbId || input.id || input.legacy_id || input.slug)
            : productOrId;
        // Si la ficha se abre desde ofertas/destacados, recuperar también el
        // registro completo del catálogo (incluida su descripción).
        const catalogProduct = allProducts.find(item =>
            [item.id, item.dbId, item.legacyId, item.legacy_id, item.slug]
                .filter(value => value != null)
                .some(value => String(value) === String(lookupId))
        );
        const source = input
            ? { ...(catalogProduct || {}), ...input }
            : catalogProduct;
        if (!source) return;

        const description = [
            input && input.description,
            catalogProduct && catalogProduct.description,
            source.description,
            source.product_description,
            source.short_description,
            source.details,
            source.descripcion
        ].find(value => typeof value === 'string' && value.trim()) || '';

        // Unifica productos normalizados del catálogo y registros crudos de Supabase.
        const product = {
            ...source,
            id: source.id || (catalogProduct && catalogProduct.id),
            name: source.name || source.product_name || 'Producto',
            category: source.category || source.category_id || '',
            description,
            image: source.image || source.image_url || (Array.isArray(source.images) ? source.images[0] : ''),
            images: Array.isArray(source.images) ? source.images : [],
            price: source.price != null ? source.price : (source.sale_price || 0),
            priceCup: source.priceCup != null ? source.priceCup : source.price_cup,
            originalPrice: source.originalPrice != null ? source.originalPrice : source.original_price,
            available: source.available !== false && source.is_available !== false,
            stock: source.stock,
            unit: source.unit || 'unidad'
        };
        const modal = ensureProductDetailModal();
        modal._product = product;
        modal._quantity = 1;

        // Galería: conserva la imagen principal y añade las URLs válidas
        // procedentes del registro del producto en Supabase.
        const images = [...new Set([product.image, ...product.images]
            .filter(image => typeof image === 'string' && image.trim())
            .map(image => image.trim()))];
        const mainImage = document.getElementById('mvDetailImage');
        const thumbs = document.getElementById('mvDetailThumbs');
        const imageFallback = document.getElementById('mvDetailImageFallback');
        const showImageFallback = () => {
            mainImage.hidden = true;
            imageFallback.hidden = false;
        };
        const showMainImage = image => {
            imageFallback.hidden = true;
            mainImage.hidden = false;
            mainImage.classList.remove('is-zoomed');
            if (image) mainImage.src = image;
            else {
                mainImage.removeAttribute('src');
                showImageFallback();
            }
        };
        mainImage.onload = () => {
            mainImage.hidden = false;
            imageFallback.hidden = true;
        };
        mainImage.onerror = showImageFallback;
        mainImage.alt = product.name;
        showMainImage(images[0]);
        thumbs.innerHTML = '';
        thumbs.hidden = images.length < 2;
        images.forEach((image, index) => {
            const thumb = document.createElement('button');
            thumb.type = 'button';
            thumb.className = 'mv-product-detail__thumb' + (index === 0 ? ' active' : '');
            thumb.setAttribute('aria-label', 'Ver fotografía ' + (index + 1));
            thumb.setAttribute('aria-pressed', index === 0 ? 'true' : 'false');
            const preview = document.createElement('img');
            preview.src = image;
            preview.alt = '';
            preview.loading = 'lazy';
            thumb.appendChild(preview);
            thumb.addEventListener('click', () => {
                showMainImage(image);
                thumbs.querySelectorAll('.mv-product-detail__thumb').forEach(button => {
                    const active = button === thumb;
                    button.classList.toggle('active', active);
                    button.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
            });
            thumbs.appendChild(thumb);
        });
        mainImage.onclick = () => mainImage.classList.toggle('is-zoomed');
        const categoryLabel = product.category_name || product.categoryName || getCategoryName(product.category);
        const categoryElement = document.getElementById('mvDetailCategory');
        categoryElement.textContent = categoryLabel || '';
        categoryElement.hidden = !categoryLabel;
        document.getElementById('mvDetailBreadcrumbCategory').textContent = categoryLabel || 'Catálogo';
        document.getElementById('mvDetailBreadcrumbName').textContent = product.name;
        const favoriteButton = document.getElementById('mvDetailFavorite');
        let savedFavorites = [];
        try { savedFavorites = JSON.parse(localStorage.getItem('mv_bichota_favorites') || '[]'); } catch (_) {}
        const isFavorite = savedFavorites.some(item => String(item.id) === String(product.id || product.dbId || product.slug || ''));
        favoriteButton.classList.toggle('is-favorite', isFavorite);
        favoriteButton.querySelector('span').textContent = isFavorite ? 'Agregado a favoritos' : 'Agregar a favoritos';
        modal.querySelectorAll('[data-detail-tab]').forEach(tab => {
            const active = tab.dataset.detailTab === 'description';
            tab.classList.toggle('is-active', active);
            tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        modal.querySelectorAll('[data-detail-panel]').forEach(panel => { panel.hidden = panel.dataset.detailPanel !== 'description'; });
        document.getElementById('mvDetailLongDescription').textContent = product.description || 'Consulta con nuestro equipo si necesitas más información sobre este producto.';
        const featureRows = [
            ['Categoría', categoryLabel || 'Catálogo'],
            ['Presentación', product.unit || 'Unidad'],
            ['Disponibilidad', product.available && !(product.stock != null && Number(product.stock) <= 0) ? 'Disponible' : 'No disponible']
        ];
        document.getElementById('mvDetailFeatures').innerHTML = featureRows.map(([label, value]) =>
            '<div><dt>' + escapeProductText(label) + '</dt><dd>' + escapeProductText(value) + '</dd></div>'
        ).join('');
        document.getElementById('mvDetailTitle').textContent = product.name;
        const descriptionElement = document.getElementById('mvDetailDescription');
        descriptionElement.textContent = product.description || '';
        descriptionElement.hidden = !product.description;
        document.getElementById('mvDetailUnit').textContent = product.unit ? 'Unidad de venta: ' + product.unit : '';
        document.getElementById('mvDetailQuantity').textContent = '1';

        const available = product.available && !(product.stock != null && Number(product.stock) <= 0);
        const status = document.getElementById('mvDetailStatus');
        status.textContent = available ? 'Disponible' : (Number(product.stock) <= 0 ? 'Agotado' : 'No disponible');
        status.className = 'mv-product-detail__status ' + (available ? 'is-available' : 'is-unavailable');
        const prices = document.getElementById('mvDetailPrices');
        prices.innerHTML = `<strong>USD ${Number(product.price || 0).toFixed(2)}</strong>` +
            (product.originalPrice && Number(product.originalPrice) > Number(product.price) ? `<del>USD ${Number(product.originalPrice).toFixed(2)}</del>` : '') +
            (product.priceCup != null ? `<span>CUP ${Number(product.priceCup).toFixed(2)}</span>` : '');
        const add = document.getElementById('mvDetailAdd');
        add.disabled = !available;
        add.innerHTML = available ? '<i data-lucide="shopping-cart"></i> Agregar al carrito' : 'No disponible';
        const stickyAdd = document.getElementById('mvDetailStickyAdd');
        stickyAdd.disabled = !available;
        stickyAdd.querySelector('span').textContent = available ? 'Agregar al carrito' : 'No disponible';
        document.getElementById('mvDetailStickyPrice').textContent = 'USD ' + Number(product.price || 0).toFixed(2);
        // Sugerencias: priorizar la categoría actual y excluir productos ocultos o agotados.
        const recommendations = document.getElementById('mvDetailRecommendations');
        const currentCategory = String(product.category || product.category_id || '');
        const currentId = String(product.id || product.dbId || product.legacy_id || product.slug || '');
        const relatedProducts = allProducts.filter(item => {
            const id = String(item.id || item.dbId || item.legacyId || item.legacy_id || item.slug || '');
            return id && id !== currentId && item.active !== false && item.is_active !== false &&
                item.available !== false && item.is_available !== false && (item.stock == null || Number(item.stock) > 0);
        }).sort((a, b) => {
            const ca = String(a.category || a.category_id || ''), cb = String(b.category || b.category_id || '');
            return Number(cb === currentCategory) - Number(ca === currentCategory);
        }).slice(0, 8);
        recommendations.innerHTML = relatedProducts.map(item => {
            const image = item.image || item.image_url || (Array.isArray(item.images) ? item.images[0] : '');
            const name = escapeProductText(item.name || item.product_name || 'Producto');
            const id = item.id || item.dbId || item.legacyId || item.legacy_id || item.slug;
            const price = Number(item.price != null ? item.price : item.sale_price) || 0;
            return '<button type="button" class="mv-detail-recommendation' + (image ? '' : ' has-no-image') + '" data-recommendation-id="' + escapeProductText(id) + '" aria-label="Ver producto: ' + name + '">' +
                '<span class="mv-detail-recommendation__image-placeholder" aria-hidden="true">Imagen no disponible</span>' +
                (image ? '<img src="' + escapeProductText(image) + '" alt="" loading="lazy" aria-hidden="true">' : '') +
                '<span class="mv-detail-recommendation__name">' + name + '</span>' +
                '<span class="mv-detail-recommendation__footer"><strong>USD ' + price.toFixed(2) + '</strong><span class="mv-detail-recommendation__plus" aria-hidden="true">+</span></span></button>';
        }).join('') || '<p class="mv-detail-recommendations__empty">No hay sugerencias disponibles en este momento.</p>';
        recommendations.querySelectorAll('.mv-detail-recommendation img').forEach(image => {
            image.addEventListener('error', () => {
                image.hidden = true;
                image.closest('.mv-detail-recommendation')?.classList.add('has-no-image');
            }, { once: true });
        });
        recommendations.onclick = event => {
            const button = event.target.closest('[data-recommendation-id]');
            if (button) openProductDetail(button.dataset.recommendationId);
        };
        const dialog = modal.querySelector('.mv-product-detail__dialog');
        if (dialog) dialog.scrollTop = 0;

        modal.classList.add('is-open');
        modal.setAttribute('aria-hidden', 'false');
        document.body.classList.add('mv-detail-open');
        if (typeof lucide !== 'undefined') lucide.createIcons();
        if (modal._updateStickyBuy) requestAnimationFrame(modal._updateStickyBuy);
    }

    // API compartida por las tarjetas del catálogo, ofertas y destacados.
    window.MV_openProductDetail = openProductDetail;

    function attachProductCardListeners() {
        // Cart buttons
        document.querySelectorAll('.product-card__cart-btn').forEach(btn => {
            // Remove existing listeners to avoid duplicates
            btn.removeEventListener('click', handleAddToCart);
            btn.addEventListener('click', handleAddToCart);
        });

        // Abrir ficha completa del producto seleccionado.
        document.querySelectorAll(".product-card__details-btn").forEach(btn => {
            btn.removeEventListener("click", handleOpenProductDetail);
            btn.addEventListener("click", handleOpenProductDetail);
        });

        // Imagen de cada producto abre su ficha, también con teclado.
        document.querySelectorAll(".product-card__image[data-product-detail]").forEach(image => {
            image.removeEventListener("click", handleOpenProductDetail);
            image.addEventListener("click", handleOpenProductDetail);
            image.removeEventListener("keydown", handleProductImageKeydown);
            image.addEventListener("keydown", handleProductImageKeydown);
        });

        // Wishlist buttons
        document.querySelectorAll('.product-card__wishlist').forEach(btn => {
            btn.removeEventListener('click', handleWishlistToggle);
            btn.addEventListener('click', handleWishlistToggle);
        });
    }

    function handleProductImageKeydown(e) {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        e.stopPropagation();
        openProductDetail(this.dataset.productDetail);
    }

    function handleOpenProductDetail(e) {
        e.preventDefault();
        e.stopPropagation();
        openProductDetail(this.dataset.productDetail);
    }

    function handleAddToCart(e) {
        e.preventDefault();
        e.stopPropagation();

        const productId = this.dataset.productId || this.closest('.product-card')?.dataset.id;
        if (!productId) return;

        const product = allProducts.find(p => p.id === productId);
        if (!product) return;

        if (window.mvCart) {
            window.mvCart.addItem({
                id: product.id,
                name: product.name,
                price: product.price,
                priceCup: product.priceCup,
                image: product.image,
                category: getCategoryName(product.category),
                unit: product.unit || 'unidad'
            });
        }

        // Button animation
        this.style.transform = 'scale(0.95)';
        this.innerHTML = '<i data-lucide="check"></i> Agregado';
        this.style.background = '#10B981';

        setTimeout(() => {
            this.style.transform = '';
            this.innerHTML = '<i data-lucide="shopping-cart"></i> + Agregar';
            this.style.background = '';
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }, 1200);
    }

    function handleWishlistToggle(e) {
        e.preventDefault();
        e.stopPropagation();
        this.classList.toggle('active');
        const icon = this.querySelector('i');
        if (this.classList.contains('active')) {
            icon.style.fill = 'currentColor';
        } else {
            icon.style.fill = 'none';
        }
    }

    function setupSortListener() {
        const sortSelect = document.getElementById('sortSelect');
        if (!sortSelect) return;
        if (sortSelect.dataset.mvSortBound === 'true') return;
        sortSelect.dataset.mvSortBound = 'true';
        sortSelect.addEventListener('change', function() {
            currentSort = this.value;
            renderProducts();
        });
    }

    // ================================================
    // Categories
    // ================================================
    function initCategories() {
        const grid = document.getElementById('categoriesGrid');
        const filtersContainer = document.getElementById('catalogFilters');

        // Deduplicate by stable category ID/slug before drawing either section.
        const unique = new Map();
        (storeCategories || []).filter(cat => cat && cat.active !== false).forEach(cat => {
            const key = String(cat.id || cat.slug || cat.name || '').trim();
            if (key && !unique.has(key)) unique.set(key, cat);
        });
        storeCategories = Array.from(unique.values());

        if (grid) {
            // "Compra por categoría" muestra solo categorías raíz.
            // Las subcategorías siguen disponibles en el menú lateral y en los filtros.
            const rootCategories = storeCategories.filter(cat => !cat.parentId);
            const getCategoryTreeIds = rootId => {
                const ids = new Set([String(rootId)]);
                const queue = [String(rootId)];
                while (queue.length) {
                    const parentId = queue.shift();
                    storeCategories.forEach(category => {
                        if (String(category.parentId || '') === parentId && !ids.has(String(category.id))) {
                            ids.add(String(category.id));
                            queue.push(String(category.id));
                        }
                    });
                }
                return ids;
            };

            grid.innerHTML = rootCategories.map(cat => {
                const categoryIds = getCategoryTreeIds(cat.id);
                const productCount = allProducts.filter(product => categoryIds.has(String(product.category))).length;
                return `
                <a href="#catalogo" class="category-card" data-category="${cat.id}" aria-label="Ver productos de ${cat.name}">
                    <div class="category-card__image">
                        <img src="${getCategoryImage(cat.id)}" alt="${cat.name}" loading="lazy" decoding="async" width="400" height="500">
                        <div class="category-card__overlay">
                            <h3 class="category-card__name">${cat.name}</h3>
                            <span class="category-card__count">${productCount} producto${productCount !== 1 ? 's' : ''}</span>
                        </div>
                    </div>
                </a>
            `;
            }).join('');

            grid.querySelectorAll('.category-card').forEach(card => {
                card.addEventListener('click', function(e) {
                    e.preventDefault();
                    const catId = this.dataset.category;
                    setCatalogCategory(catId);
                    document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth' });
                });
            });
        }

        if (filtersContainer) {
            const rootCategories = storeCategories.filter(cat => !cat.parentId);
            const allButton = filtersContainer.querySelector('[data-category="all"]') || (() => {
                const button = document.createElement('button');
                button.className = 'catalog__filter active';
                button.dataset.category = 'all';
                button.setAttribute('role', 'tab');
                button.setAttribute('aria-selected', 'true');
                button.textContent = 'Todos';
                return button;
            })();

            // La barra del catálogo muestra solo categorías principales.
            // Las subcategorías se siguen seleccionando desde el menú lateral.
            filtersContainer.replaceChildren(allButton);
            rootCategories.forEach(cat => {
                const btn = document.createElement('button');
                btn.className = 'catalog__filter';
                btn.dataset.category = cat.id;
                btn.setAttribute('role', 'tab');
                btn.setAttribute('aria-selected', 'false');
                btn.textContent = cat.name;
                filtersContainer.appendChild(btn);
            });

            if (filtersContainer.dataset.mvCategoryBound !== 'true') {
                filtersContainer.dataset.mvCategoryBound = 'true';
                filtersContainer.addEventListener('click', function(event) {
                    const button = event.target.closest('.catalog__filter');
                    if (!button || !filtersContainer.contains(button)) return;
                    currentCategory = button.dataset.category || 'all';
                    syncCatalogFilterState();
                    renderProducts();
                });
            }

            // Mantener el filtro de subcategoría aunque no tenga botón propio.
            const selectedCategoryExists = currentCategory === 'all' || storeCategories.some(cat =>
                [cat.id, cat.dbId, cat.slug].some(value => value != null && String(value) === String(currentCategory))
            );
            if (!selectedCategoryExists) currentCategory = 'all';
            syncCatalogFilterState();
        }
        renderMobileCategoryTree();
    }

    function getRootCategoryId(categoryId) {
        let category = storeCategories.find(cat =>
            [cat.id, cat.dbId, cat.slug].some(value => value != null && String(value) === String(categoryId))
        );
        const visited = new Set();
        while (category && category.parentId != null && !visited.has(String(category.id))) {
            visited.add(String(category.id));
            const parent = storeCategories.find(cat =>
                [cat.id, cat.dbId, cat.slug].some(value => value != null && String(value) === String(category.parentId))
            );
            if (!parent) break;
            category = parent;
        }
        return category ? String(category.id) : String(categoryId);
    }

    function syncCatalogFilterState() {
        const filtersContainer = document.getElementById('catalogFilters');
        if (!filtersContainer) return;
        const activeCategory = currentCategory === 'all' ? 'all' : getRootCategoryId(currentCategory);
        filtersContainer.querySelectorAll('.catalog__filter').forEach(button => {
            const active = button.dataset.category === activeCategory;
            button.classList.toggle('active', active);
            button.setAttribute('aria-selected', active ? 'true' : 'false');
        });
    }

    function setCatalogCategory(catId) {
        currentCategory = catId;
        syncCatalogFilterState();
        renderProducts();
    }

    function getCategoryName(catId) {
        if (catId == null || catId === '') return '';
        const raw = typeof catId === 'object' ? (catId.name || catId.slug || catId.id || '') : String(catId);
        if (!raw) return '';
        const cat = (storeCategories || []).find(c => String(c.id) === String(raw) || String(c.slug || '').toLowerCase() === String(raw).toLowerCase() || String(c.name || '').toLowerCase() === String(raw).toLowerCase());
        if (cat && cat.name) return cat.name;
        const names = { alimentos: 'Alimentos', aseo: 'Aseo Personal', confituras: 'Confituras', bebidas: 'Bebidas', bufet: 'Bufet Cumpleaños', electrodomesticos: 'Electrodomésticos' };
        const isUuid = new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$', 'i').test(raw);
        return names[String(raw).toLowerCase()] || (isUuid ? '' : raw);
    }
    function getCategoryImage(catId) {
        // Fotografías temáticas propias de cada categoría; se prioriza una imagen
        // configurada en Supabase y se usa esta selección como respaldo.
        const images = {
            alimentos: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=900&h=1100&fit=crop&auto=format&q=85',
            aseo: 'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?w=900&h=1100&fit=crop&auto=format&q=85',
            confituras: 'https://images.unsplash.com/photo-1565958011703-44f9829ba187?w=900&h=1100&fit=crop&auto=format&q=85',
            bebidas: 'https://images.unsplash.com/photo-1544145945-f90425340c7e?w=900&h=1100&fit=crop&auto=format&q=85',
            bufet: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=900&h=1100&fit=crop&auto=format&q=85',
            electrodomesticos: 'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=900&h=1100&fit=crop&auto=format&q=85'
        };
        const category = (storeCategories || []).find(item => String(item.id) === String(catId));
        const configuredImage = category && (category.image_url || category.image);
        return configuredImage || images[catId] || images.alimentos;
    }

    // ================================================
    // Mobile category accordion
    // ================================================
    function renderMobileCategoryTree() {
        const tree = document.getElementById('mobileCategoryTree');
        if (!tree) return;
        const categories = (storeCategories || []).filter(category => category && category.active !== false);
        const childrenByParent = new Map();
        categories.forEach(category => {
            const parentKey = category.parentId == null ? '' : String(category.parentId);
            if (!childrenByParent.has(parentKey)) childrenByParent.set(parentKey, []);
            childrenByParent.get(parentKey).push(category);
        });
        childrenByParent.forEach(items => items.sort((a, b) =>
            (Number(a.sortOrder || 0) - Number(b.sortOrder || 0)) ||
            String(a.name || '').localeCompare(String(b.name || ''), 'es')
        ));
        tree.replaceChildren();
        if (!categories.length) {
            const empty = document.createElement('p');
            empty.className = 'mobile-nav__category-empty';
            empty.textContent = 'No hay categorías disponibles.';
            tree.appendChild(empty);
            return;
        }
        const buildLevel = (items, depth) => {
            const list = document.createElement('div');
            list.className = 'mobile-nav__category-level';
            items.forEach(category => {
                const id = String(category.id);
                const children = childrenByParent.get(id) || [];
                const hasChildren = children.length > 0;
                const isExpanded = expandedCategoryIds.has(id);
                const item = document.createElement('div');
                item.className = 'mobile-nav__category-item';
                item.style.setProperty('--category-depth', String(Math.min(depth, 6)));
                const row = document.createElement('div');
                row.className = 'mobile-nav__category-row';
                const label = document.createElement('button');
                label.type = 'button';
                label.className = 'mobile-nav__category-label';
                label.dataset.categoryAction = hasChildren ? 'toggle' : 'select';
                label.dataset.categoryId = id;
                const icon = document.createElement('i');
                icon.setAttribute('data-lucide', category.icon || (hasChildren ? 'folder' : 'shopping-bag'));
                icon.setAttribute('aria-hidden', 'true');
                const name = document.createElement('span');
                name.textContent = category.name || 'Categoría';
                label.append(icon, name);
                row.appendChild(label);
                if (hasChildren) {
                    const toggle = document.createElement('button');
                    toggle.type = 'button';
                    toggle.className = 'mobile-nav__category-toggle' + (isExpanded ? ' is-open' : '');
                    toggle.dataset.categoryAction = 'toggle';
                    toggle.dataset.categoryId = id;
                    toggle.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
                    toggle.setAttribute('aria-label', (isExpanded ? 'Contraer ' : 'Expandir ') + (category.name || 'categoría'));
                    toggle.textContent = isExpanded ? '−' : '+';
                    row.appendChild(toggle);
                } else {
                    const arrow = document.createElement('span');
                    arrow.className = 'mobile-nav__category-leaf-mark';
                    arrow.setAttribute('aria-hidden', 'true');
                    arrow.textContent = '›';
                    row.appendChild(arrow);
                }
                item.appendChild(row);
                if (hasChildren && isExpanded) {
                    const childWrap = document.createElement('div');
                    childWrap.className = 'mobile-nav__category-children';
                    childWrap.appendChild(buildLevel(children, depth + 1));
                    item.appendChild(childWrap);
                }
                list.appendChild(item);
            });
            return list;
        };
        tree.appendChild(buildLevel(childrenByParent.get('') || [], 0));
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    // ================================================
    // Search
    // ================================================
    function initSearch() {
        const toggle = document.getElementById('searchToggle');
        const overlay = document.getElementById('searchOverlay');
        const closeBtn = document.getElementById('searchClose');
        const input = document.getElementById('searchInput');
        if (!toggle || !overlay || !input || toggle.dataset.mvSearchBound === 'true') return;
        const openSearch = () => { overlay.classList.add('active'); overlay.setAttribute('aria-hidden', 'false'); window.setTimeout(() => input.focus(), 50); };
        const closeSearch = () => { overlay.classList.remove('active'); overlay.setAttribute('aria-hidden', 'true'); };
        toggle.dataset.mvSearchBound = 'true';
        toggle.addEventListener('click', openSearch);
        closeBtn?.addEventListener('click', closeSearch);
        overlay.addEventListener('click', event => { if (event.target === overlay) closeSearch(); });
        input.addEventListener('input', () => renderSearchResults(input.value.trim()));
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && overlay.classList.contains('active')) closeSearch();
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); openSearch(); }
        });
    }
    function renderSearchResults(query) {
        const container = document.getElementById('searchResults');
        if (!container) return;

        if (!query || query.length < 2) {
            container.innerHTML = '<p class="search-overlay__hint">Escribe al menos 2 caracteres para buscar</p>';
            return;
        }

        const lowerQuery = query.toLowerCase();
        const results = allProducts.filter(p =>
            p.name.toLowerCase().includes(lowerQuery) ||
            p.description.toLowerCase().includes(lowerQuery) ||
            getCategoryName(p.category).toLowerCase().includes(lowerQuery)
        );

        if (results.length === 0) {
            container.innerHTML = `
                <div class="search-overlay__empty">
                    <i data-lucide="search-x"></i>
                    <p>No se encontraron productos para "${query}"</p>
                </div>
            `;
            if (typeof lucide !== 'undefined') lucide.createIcons();
            return;
        }

        container.innerHTML = `
            <p class="search-overlay__count">${results.length} resultado${results.length !== 1 ? 's' : ''}</p>
            <div class="search-overlay__list">
                ${results.map(p => `
                    <a href="#catalogo" class="search-result-item" data-product-id="${p.id}" data-category="${p.category}">
                        <img src="${p.image}" alt="${p.name}" class="search-result-item__img" width="50" height="50" loading="lazy">
                        <div class="search-result-item__info">
                            <span class="search-result-item__name">${p.name}</span>
                            <span class="search-result-item__category">${getCategoryName(p.category)}</span>
                        </div>
                        <span class="search-result-item__price">USD ${Number(p.price || 0).toFixed(2)}${p.priceCup != null ? `<small class=\"search-result-item__cup\">CUP ${Number(p.priceCup).toFixed(2)}</small>` : ''}</span>
                    </a>
                `).join('')}
            </div>
        `;
        if (typeof lucide !== 'undefined') lucide.createIcons();

        // Click handlers for search results
        container.querySelectorAll('.search-result-item').forEach(item => {
            item.addEventListener('click', function(e) {
                e.preventDefault();
                const catId = this.dataset.category;
                const productId = this.dataset.productId;

                // Close search overlay and clear previous category-search state.
                const overlay = document.getElementById('searchOverlay');
                if (overlay) { overlay.classList.remove('active'); overlay.setAttribute('aria-hidden', 'true'); }
                currentSearchQuery = '';

                // Apply category, then scroll to the exact matching product card.
                setCatalogCategory(catId);
                window.requestAnimationFrame(() => {
                    const target = Array.from(document.querySelectorAll('.product-card[data-id]'))
                        .find(card => card.dataset.id === productId);
                    if (target) {
                        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        target.classList.add('is-search-target');
                        window.setTimeout(() => target.classList.remove('is-search-target'), 1800);
                    } else {
                        document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth' });
                    }
                });
            });
        });
    }

    // ================================================
    // Header & Navigation
    // ================================================
    function initHeader() {
        const header = document.getElementById('header');
        const hamburger = document.getElementById('hamburgerBtn');
        const mobileNav = document.getElementById('mobileNav');
        const backToTop = document.getElementById('backToTop');

        // Sticky header
        let lastScroll = 0;
        window.addEventListener('scroll', function() {
            const current = window.scrollY;
            if (header) {
                header.classList.toggle('scrolled', current > 50);
            }
            if (backToTop) {
                backToTop.classList.toggle('visible', current > 500);
            }
            lastScroll = current;
        }, { passive: true });

        // Back to top
        if (backToTop) {
            backToTop.addEventListener('click', function() {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            });
        }

        // Hamburger
        if (hamburger && mobileNav) {
            const closeMobileNav = () => {
                hamburger.classList.remove('active');
                mobileNav.classList.remove('active');
                hamburger.setAttribute('aria-expanded', 'false');
                mobileNav.setAttribute('aria-hidden', 'true');
                document.body.style.overflow = '';
            };
            const openMobileNav = () => {
                hamburger.classList.add('active');
                mobileNav.classList.add('active');
                hamburger.setAttribute('aria-expanded', 'true');
                mobileNav.setAttribute('aria-hidden', 'false');
                document.body.style.overflow = 'hidden';
            };
            hamburger.addEventListener('click', function() {
                mobileNav.classList.contains('active') ? closeMobileNav() : openMobileNav();
            });
            const closeButton = document.getElementById('mobileNavClose');
            if (closeButton) closeButton.addEventListener('click', closeMobileNav);
            const categoryTrigger = document.getElementById('mobileCategoriesTrigger');
            const categoryView = document.getElementById('mobileCategoryView');
            const categoryBack = document.getElementById('mobileCategoryBack');
            const categoryClose = document.getElementById('mobileCategoryClose');
            const categoryTree = document.getElementById('mobileCategoryTree');
            const openCategoryView = () => {
                if (!categoryView) return;
                categoryView.hidden = false;
                categoryTrigger?.setAttribute('aria-expanded', 'true');
                renderMobileCategoryTree();
            };
            const closeCategoryView = () => {
                if (!categoryView) return;
                categoryView.hidden = true;
                categoryTrigger?.setAttribute('aria-expanded', 'false');
            };
            categoryTrigger?.addEventListener('click', openCategoryView);
            categoryBack?.addEventListener('click', closeCategoryView);
            categoryClose?.addEventListener('click', closeMobileNav);
            categoryTree?.addEventListener('click', event => {
                const actionButton = event.target.closest('[data-category-action]');
                if (!actionButton || !categoryTree.contains(actionButton)) return;
                const categoryId = actionButton.dataset.categoryId;
                if (!categoryId) return;
                if (actionButton.dataset.categoryAction === 'toggle') {
                    expandedCategoryIds.has(categoryId) ? expandedCategoryIds.delete(categoryId) : expandedCategoryIds.add(categoryId);
                    renderMobileCategoryTree();
                    return;
                }
                setCatalogCategory(categoryId);
                closeMobileNav();
                document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth' });
            });
            mobileNav.addEventListener('click', function(event) {
                if (event.target === mobileNav) closeMobileNav();
            });
            mobileNav.querySelectorAll('.mobile-nav__link:not(.mobile-nav__categories-trigger)').forEach(link => {
                link.addEventListener('click', closeMobileNav);
            });
            document.addEventListener('keydown', event => {
                if (event.key === 'Escape' && mobileNav.classList.contains('active')) closeMobileNav();
            });
        }

        // Active nav link on scroll
        const sections = document.querySelectorAll('section[id]');
        const navLinks = document.querySelectorAll('.nav-link');
        const mobileLinks = document.querySelectorAll('.mobile-nav__link');

        window.addEventListener('scroll', function() {
            const scrollPos = window.scrollY + 150;
            sections.forEach(section => {
                const top = section.offsetTop;
                const height = section.offsetHeight;
                const id = section.getAttribute('id');
                if (scrollPos >= top && scrollPos < top + height) {
                    navLinks.forEach(l => l.classList.toggle('active', l.getAttribute('href') === `#${id}`));
                    mobileLinks.forEach(l => l.classList.toggle('active', l.getAttribute('href') === `#${id}`));
                }
            });
        }, { passive: true });

        // Smooth scroll for anchor links
        document.querySelectorAll('a[href^="#"]').forEach(anchor => {
            anchor.addEventListener('click', function(e) {
                const targetId = this.getAttribute('href');
                if (targetId === '#') return;
                const target = document.querySelector(targetId);
                if (target) {
                    e.preventDefault();
                    const offset = header ? header.offsetHeight : 0;
                    const targetPos = target.getBoundingClientRect().top + window.scrollY - offset;
                    window.scrollTo({
                        top: targetPos,
                        behavior: 'smooth'
                    });
                }
            });
        });
    }

    // ================================================
    // Mobile Bottom Nav
    // ================================================
    function initMobileBottomNav() {
        // Active state on scroll
        const navItems = document.querySelectorAll('.mobile-nav-item');
        const sections = document.querySelectorAll('section[id]');

        window.addEventListener('scroll', function() {
            const scrollPos = window.scrollY + 200;
            let currentId = 'inicio';
            sections.forEach(section => {
                if (scrollPos >= section.offsetTop) {
                    currentId = section.getAttribute('id');
                }
            });

            navItems.forEach(item => {
                const href = item.getAttribute('href');
                if (href) {
                    item.classList.toggle('active', href === `#${currentId}`);
                }
            });
        }, { passive: true });
    }

    // ================================================
    // Hero Combo Button
    // ================================================
    function initHeroComboBtn() {
        const heroBtn = document.getElementById('heroComboBtn');

        function openCombo() {
            // The combo FAB is created dynamically by combo-bar.js
            // Clicking it calls toggleSelector() which uses the '.open' class
            const comboFab = document.getElementById('comboFab');
            if (comboFab) {
                comboFab.click();
            }
        }

        if (heroBtn) heroBtn.addEventListener('click', openCombo);

        // All "open-combo-btn" buttons
        document.querySelectorAll('.open-combo-btn').forEach(btn => {
            btn.addEventListener('click', openCombo);
        });
    }

    // ================================================
    // Scroll Reveal
    // ================================================
    function initScrollReveal() {
        const revealElements = document.querySelectorAll('.benefit, .category-card, .product-card, .feature, .testimonial-card, .combo-cta, .promo-banner');
        if (!revealElements.length) return;

        const observer = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('reveal', 'active');
                    observer.unobserve(entry.target);
                }
            });
        }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });

        revealElements.forEach(el => {
            el.classList.add('reveal');
            observer.observe(el);
        });
    }

    // ================================================
    // Notification System
    // ================================================
    function showNotification(message, type) {
        const notification = document.createElement('div');
        notification.className = `notification ${type || ''}`;
        notification.innerHTML = `
            <i data-lucide="check-circle"></i>
            <span>${message}</span>
        `;
        document.body.appendChild(notification);
        if (typeof lucide !== 'undefined') lucide.createIcons();

        notification.style.cssText = `
            position: fixed;
            bottom: 100px;
            right: 30px;
            background: ${type === 'info' ? '#3B82F6' : '#10B981'};
            color: white;
            padding: 16px 24px;
            border-radius: 12px;
            display: flex;
            align-items: center;
            gap: 10px;
            box-shadow: 0 4px 20px rgba(0,0,0,0.2);
            z-index: 1000;
            animation: slideInRight 0.3s ease;
            font-weight: 500;
            font-family: var(--font-sans);
        `;

        if (!document.querySelector('#notificationStyles')) {
            const style = document.createElement('style');
            style.id = 'notificationStyles';
            style.textContent = `
                @keyframes slideInRight { from { opacity:0; transform:translateX(100px); } to { opacity:1; transform:translateX(0); } }
                @keyframes slideOutRight { from { opacity:1; transform:translateX(0); } to { opacity:0; transform:translateX(100px); } }
            `;
            document.head.appendChild(style);
        }

        setTimeout(() => {
            notification.style.animation = 'slideOutRight 0.3s ease forwards';
            setTimeout(() => notification.remove(), 300);
        }, 3000);
    }

    // ================================================
    // Initialize
    // ================================================
    document.addEventListener('DOMContentLoaded', function() {
        // Initialize Lucide icons
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }

        // Load data and initialize
        loadData();

        // Refrescar el catálogo cuando Supabase notifique cambios o el sondeo detecte novedades.
        window.addEventListener('mv:catalog-updated', function(event) {
            const data = event.detail || {};
            allProducts = (data.products || []).filter(p => p.active !== false);
            storeCategories = data.categories || [];
            storeBusiness = data.business || EMBEDDED_BUSINESS;
            window.MV_STORE_CATALOG_SOURCE = data.source || 'supabase';
            storeCategories.forEach(cat => {
                cat.count = allProducts.filter(p => p.category === cat.id).length;
            });
            initCatalog();
            initCategories();
            initSearch();
        });

        // Initialize UI
        initHeader();
        initMobileBottomNav();
        initHeroComboBtn();
        initScrollReveal();

        // Add loaded class
        document.body.classList.add('loaded');
        console.log('MV Bichota initialized successfully');
    });

})();
