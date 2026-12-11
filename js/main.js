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
                <button class="mv-product-detail__close" type="button" aria-label="Cerrar ficha" data-detail-close><i data-lucide="x"></i></button>
                <button type="button" class="mv-product-detail__back" id="mvDetailBack"><i data-lucide="arrow-left"></i><span>Regresar</span></button>
                <div class="mv-product-detail__layout">
                    <div class="mv-product-detail__gallery">
                        <div class="mv-product-detail__main-image"><img id="mvDetailImage" src="" alt=""></div>
                        <div class="mv-product-detail__thumbs" id="mvDetailThumbs"></div>
                    </div>
                    <div class="mv-product-detail__info">
                        <span class="mv-product-detail__category" id="mvDetailCategory"></span>
                        <h2 id="mvDetailTitle"></h2>
                        <div class="mv-product-detail__status" id="mvDetailStatus"></div>
                        <p class="mv-product-detail__description" id="mvDetailDescription"></p>
                        <div class="mv-product-detail__prices" id="mvDetailPrices"></div>
                        <p class="mv-product-detail__unit" id="mvDetailUnit"></p>
                        <div class="mv-product-detail__purchase">
                            <div class="mv-product-detail__quantity" aria-label="Cantidad">
                                <button type="button" id="mvDetailMinus" aria-label="Disminuir cantidad">−</button>
                                <output id="mvDetailQuantity">1</output>
                                <button type="button" id="mvDetailPlus" aria-label="Aumentar cantidad">+</button>
                            </div>
                            <button type="button" class="mv-product-detail__add" id="mvDetailAdd"><i data-lucide="shopping-cart"></i> Agregar al carrito</button>
                        </div>

                    </div>
                                            <section class="mv-detail-recommendations" aria-labelledby="mvDetailRecommendationsTitle">
                            <h3 id="mvDetailRecommendationsTitle">Comprados juntos habitualmente</h3>
                            <div class="mv-detail-recommendations__grid" id="mvDetailRecommendations"></div>
                        </section>
                </div>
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

        // La ficha muestra únicamente la imagen principal del producto.
        // Algunas filas contienen una imagen genérica en images[1]; no mostrar
        // miniaturas ni imágenes secundarias evita que aparezcan como foto del producto.
        const images = product.image ? [product.image] : [];
        const mainImage = document.getElementById('mvDetailImage');
        mainImage.src = images[0] || '';
        mainImage.alt = product.name;
        const categoryLabel = product.category_name || product.categoryName || getCategoryName(product.category);
        const categoryElement = document.getElementById('mvDetailCategory');
        categoryElement.textContent = categoryLabel || '';
        categoryElement.hidden = !categoryLabel;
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
        // Sugerencias relacionadas: priorizar productos de la misma categoría,
        // excluir el producto actual y mostrar solo productos activos/disponibles.
        const recommendations = document.getElementById('mvDetailRecommendations');
        const relatedProducts = allProducts
            .filter(item => String(item.id) !== String(product.id) && item.active !== false &&
                item.available !== false && item.is_available !== false &&
                !(item.stock != null && Number(item.stock) <= 0))
            .sort((a, b) => {
                const sameA = String(a.category || a.category_id || '') === String(product.category || '');
                const sameB = String(b.category || b.category_id || '') === String(product.category || '');
                return Number(sameB) - Number(sameA);
            })
            .slice(0, 4);
        recommendations.innerHTML = relatedProducts.map(item => {
            const image = item.image || item.image_url || (Array.isArray(item.images) ? item.images[0] : '');
            return `<button type="button" class="mv-detail-recommendation" data-recommendation-id="${escapeProductText(item.id)}">
                <img src="${escapeProductText(image)}" alt="${escapeProductText(item.name)}" loading="lazy">
                <span class="mv-detail-recommendation__name">${escapeProductText(item.name)}</span>
                <strong>USD ${Number(item.price || item.sale_price || 0).toFixed(2)}</strong>
            </button>`;
        }).join('') || '<p class="mv-detail-recommendations__empty">No hay sugerencias disponibles en este momento.</p>';
        recommendations.querySelectorAll('[data-recommendation-id]').forEach(button => {
            button.addEventListener('click', () => openProductDetail(button.dataset.recommendationId));
        });

        const thumbs = document.getElementById('mvDetailThumbs');
        thumbs.innerHTML = '';
        thumbs.hidden = true;

        if (!document.getElementById('mvDetailExtraStyles')) {
            const extraStyles = document.createElement('style');
            extraStyles.id = 'mvDetailExtraStyles';
            extraStyles.textContent = `
                .mv-product-detail__back { display:inline-flex; align-items:center; gap:8px; margin:0 0 14px; padding:9px 14px; border:1px solid #8f0000; border-radius:9px; background:#fff; color:#8f0000; font-weight:700; cursor:pointer; }
                .mv-product-detail__back svg { width:18px; height:18px; }
                .mv-detail-recommendations { grid-column:1/-1; width:100%; min-width:0; margin-top:8px; padding-top:18px; border-top:1px solid #eee; }
                .mv-detail-recommendations h3 { margin:0 0 12px; font-size:1.05rem; color:#252525; }
                .mv-detail-recommendations__grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:10px; }
                .mv-detail-recommendation { min-width:0; padding:9px; border:1px solid #eee; border-radius:10px; background:#fff; color:#222; text-align:left; cursor:pointer; display:flex; flex-direction:column; gap:6px; }
                .mv-detail-recommendation img { width:100%; aspect-ratio:1/1; object-fit:cover; border-radius:7px; background:#f5f5f5; }
                .mv-detail-recommendation__name { font-size:.82rem; line-height:1.25; min-height:2.1em; }
                .mv-detail-recommendation strong { color:#8f0000; font-size:.82rem; }
                .mv-detail-recommendations__empty { color:#777; font-size:.9rem; }
                @media(max-width:600px) {
                    .mv-detail-recommendations { margin-top:4px; padding-top:16px; }
                    .mv-detail-recommendations h3 {
                        margin:0 0 12px;
                        font-size:clamp(1.1rem, 4vw, 1.3rem);
                        line-height:1.25;
                        font-weight:800;
                    }
                    .mv-detail-recommendations__grid {
                        display:flex;
                        flex-wrap:nowrap;
                        gap:12px;
                        overflow-x:auto;
                        overflow-y:hidden;
                        padding:2px 2px 10px;
                        margin-right:-2px;
                        scroll-snap-type:x mandatory;
                        -webkit-overflow-scrolling:touch;
                        overscroll-behavior-x:contain;
                        scrollbar-width:thin;
                    }
                    .mv-detail-recommendation {
                        flex:0 0 142px;
                        width:142px;
                        min-width:142px;
                        padding:8px;
                        gap:7px;
                        border-radius:12px;
                        scroll-snap-align:start;
                    }
                    .mv-detail-recommendation img {
                        width:100%;
                        height:104px;
                        min-height:104px;
                        aspect-ratio:auto;
                        object-fit:contain;
                        padding:4px;
                        box-sizing:border-box;
                    }
                    .mv-detail-recommendation__name {
                        min-height:2.5em;
                        font-size:.78rem;
                        line-height:1.25;
                        display:-webkit-box;
                        -webkit-box-orient:vertical;
                        -webkit-line-clamp:2;
                        overflow:hidden;
                    }
                    .mv-detail-recommendation strong { font-size:.8rem; }
                }
            `;
            document.head.appendChild(extraStyles);
        }
        modal.classList.add('is-open');
        modal.setAttribute('aria-hidden', 'false');
        document.body.classList.add('mv-detail-open');
        if (typeof lucide !== 'undefined') lucide.createIcons();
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
        const catalogInput = document.getElementById('catalogSearchInput');
        const catalogClear = document.getElementById('catalogSearchClear');
        if (catalogInput && catalogInput.dataset.mvSearchBound !== 'true') {
            catalogInput.dataset.mvSearchBound = 'true';
            catalogInput.addEventListener('input', function () {
                currentSearchQuery = this.value.trim();
                if (catalogClear) catalogClear.hidden = !currentSearchQuery;
                renderProducts();
            });
            if (catalogClear) catalogClear.addEventListener('click', function () {
                catalogInput.value = '';
                currentSearchQuery = '';
                catalogClear.hidden = true;
                renderProducts();
                catalogInput.focus();
            });
        }

        const toggle = document.getElementById('searchToggle');
        const overlay = document.getElementById('searchOverlay');
        const closeBtn = document.getElementById('searchClose');
        const input = document.getElementById('searchInput');

        if (!toggle || !overlay || !input) return;
        if (toggle.dataset.mvSearchBound === 'true') return;
        toggle.dataset.mvSearchBound = 'true';

        toggle.addEventListener('click', function() {
            overlay.classList.add('active');
            overlay.setAttribute('aria-hidden', 'false');
            setTimeout(() => input.focus(), 300);
        });

        if (closeBtn) {
            closeBtn.addEventListener('click', function() {
                overlay.classList.remove('active');
                overlay.setAttribute('aria-hidden', 'true');
                input.value = '';
                renderSearchResults('');
            });
        }

        // Close on overlay click
        overlay.addEventListener('click', function(e) {
            if (e.target === overlay) {
                overlay.classList.remove('active');
                overlay.setAttribute('aria-hidden', 'true');
                input.value = '';
            }
        });

        // Close on Escape
        document.addEventListener('keydown', function(e) {
            if (e.key === 'Escape' && overlay.classList.contains('active')) {
                overlay.classList.remove('active');
                overlay.setAttribute('aria-hidden', 'true');
                input.value = '';
            }
        });

        // Search input
        let searchTimeout;
        input.addEventListener('input', function() {
            clearTimeout(searchTimeout);
            searchTimeout = setTimeout(() => {
                renderSearchResults(this.value.trim());
            }, 200);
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

                // Close search overlay
                const overlay = document.getElementById('searchOverlay');
                if (overlay) {
                    overlay.classList.remove('active');
                    overlay.setAttribute('aria-hidden', 'true');
                }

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
