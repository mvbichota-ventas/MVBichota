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
    // Combo CTA - real catalog product showcase
    // ================================================
    function renderComboCtaProductShowcase() {
        const collage = document.getElementById('comboCtaProductCollage');
        if (!collage) return;

        const normalizeProductName = value => String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();

        const availableProducts = allProducts.filter(product =>
            product && product.active !== false && product.image
        );

        // Productos solicitados, en el orden exacto indicado para el mosaico.
        const requestedProducts = [
            { name: 'Aceite caja', match: name => name.includes('aceite') && name.includes('caja') },
            { name: 'Cerdo', match: name => name.includes('cerdo') && !name.includes('lomo') },
            { name: 'Lomo de cerdo deshuesado', match: name => name.includes('lomo') && name.includes('cerdo') && name.includes('deshuesado') },
            { name: 'Arroz', match: name => name.includes('arroz') }
        ];

        const selectedProducts = [];
        requestedProducts.forEach(request => {
            const exactName = normalizeProductName(request.name);
            const isUnused = product => !selectedProducts.includes(product);
            const match = availableProducts.find(product =>
                isUnused(product) && normalizeProductName(product.name) === exactName
            ) || availableProducts.find(product =>
                isUnused(product) && request.match(normalizeProductName(product.name))
            );
            if (match) selectedProducts.push(match);
        });

        if (!selectedProducts.length) return;

        const cards = selectedProducts.map((product, index) => {
            const rawImage = String(product.image || '').trim();
            const safeImage = /^(https?:\/\/|\/|\.\.\/|\.\/)/i.test(rawImage)
                ? escapeCatalogText(rawImage)
                : '';
            if (!safeImage) return '';
            return `<div class="combo-cta__product-tile combo-cta__product-tile--${index + 1}">
                <img src="${safeImage}" alt="${escapeCatalogText(product.name || 'Producto de MV Bichota')}" loading="lazy" decoding="async">
            </div>`;
        }).filter(Boolean);

        if (!cards.length) return;
        collage.innerHTML = cards.join('');
        collage.dataset.productsRendered = 'true';
    }

    // ================================================
    // Load Data
    // ================================================
    async function loadData(options = {}) {
        try {
            if (!window.MVStoreData) throw new Error('No está disponible el servicio del catálogo Supabase.');
            const data = await window.MVStoreData.load(options);
            allProducts = Array.isArray(data.products) ? data.products : [];
            storeCategories = Array.isArray(data.categories) ? data.categories : [];
            if (window.mvCart && typeof window.mvCart.syncProductPrices === 'function') {
                window.mvCart.syncProductPrices(allProducts);
            }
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
        renderComboCtaProductShowcase();
        updateCategoryAvailabilityCounts();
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
                // Prioridad manual; los empates se resuelven por ventas históricas y nombre estable.
                products.sort((a, b) =>
                    (Number(a.sortOrder || 0) - Number(b.sortOrder || 0)) ||
                    (Number(b.unitsSold || 0) - Number(a.unitsSold || 0)) ||
                    String(a.name || '').localeCompare(String(b.name || ''), 'es') ||
                    String(a.dbId || a.id || '').localeCompare(String(b.dbId || b.id || ''))
                );
        }

        return products;
    }

    function ensureCatalogSections() {
        let sections = document.getElementById('catalogSections');
        const grid = document.getElementById('productsGrid');
        if (!sections && grid?.parentNode) {
            sections = document.createElement('div');
            sections.id = 'catalogSections';
            sections.className = 'catalog-sections';
            grid.parentNode.insertBefore(sections, grid);
        }
        return sections;
    }

    function getProductsForRootCategory(rootCategory, products) {
        const aliases = new Map();
        (storeCategories || []).forEach(category => {
            [category.id, category.dbId, category.slug].forEach(alias => {
                if (alias != null && String(alias)) aliases.set(String(alias), category);
            });
        });
        const rootId = String(rootCategory.id);
        const categoryIds = new Set([rootId]);
        let changed = true;
        while (changed) {
            changed = false;
            (storeCategories || []).forEach(category => {
                if (category.parentId != null && categoryIds.has(String(category.parentId)) && !categoryIds.has(String(category.id))) {
                    categoryIds.add(String(category.id));
                    changed = true;
                }
            });
        }
        return products.filter(product => {
            const keys = [product.category, product.categoryId, product.category_id]
                .filter(value => value != null && String(value));
            return keys.some(key => {
                let category = aliases.get(String(key));
                const visited = new Set();
                while (category && !visited.has(String(category.id))) {
                    const id = String(category.id);
                    if (categoryIds.has(id)) return true;
                    visited.add(id);
                    category = category.parentId == null ? null : aliases.get(String(category.parentId));
                }
                return categoryIds.has(String(key));
            });
        });
    }

    function renderProducts() {
        const grid = document.getElementById('productsGrid');
        const countEl = document.getElementById('catalogCount');
        const emptyEl = document.getElementById('catalogEmpty');
        const loadingEl = document.getElementById('catalogLoading');
        const sections = ensureCatalogSections();
        if (!grid) return;
        if (loadingEl) loadingEl.style.display = 'none';

        const products = getFilteredProducts();
        const catalogSearch = document.getElementById('catalogSearch');
        const hasInlineSearch = Boolean(catalogSearch && catalogSearch.value.trim());
        const showCategorySections = currentCategory === 'all' && !currentSearchQuery && !hasInlineSearch;

        if (showCategorySections && sections) {
            const roots = (storeCategories || [])
                .filter(category => category && category.active !== false && !category.parentId)
                .sort((a, b) => (Number(a.sortOrder || 0) - Number(b.sortOrder || 0)) ||
                    String(a.name || '').localeCompare(String(b.name || ''), 'es'));
            const sectionMarkup = roots.map(category => {
                const categoryProducts = getProductsForRootCategory(category, products);
                if (!categoryProducts.length) return '';
                const visibleProducts = categoryProducts.slice(0, 8);
                return `
                    <section class="catalog-category-section" aria-labelledby="catalog-category-${String(category.id).replace(/[^a-zA-Z0-9_-]/g, '')}">
                        <div class="catalog-category-section__heading">
                            <div>
                                <span class="catalog-category-section__eyebrow">EXPLORA POR CATEGORÍA</span>
                                <h3 id="catalog-category-${String(category.id).replace(/[^a-zA-Z0-9_-]/g, '')}">${escapeCatalogText(category.name || 'Categoría')}</h3>
                                <p>${categoryProducts.length} producto${categoryProducts.length === 1 ? '' : 's'}</p>
                            </div>
                            <button type="button" class="catalog-category-section__all" data-view-category="${escapeCatalogText(category.id)}">Ver todos <span aria-hidden="true">→</span></button>
                        </div>
                        <div class="products__grid catalog-category-section__grid">${visibleProducts.map(product => createProductCard(product)).join('')}</div>
                    </section>`;
            }).join('');
            const coveredProductIds = new Set(roots.flatMap(category =>
                getProductsForRootCategory(category, products)
            ).map(product => String(product.dbId || product.id)));
            const uncategorizedProducts = products.filter(product =>
                !coveredProductIds.has(String(product.dbId || product.id))
            );
            const otherMarkup = uncategorizedProducts.length ? `
                <section class="catalog-category-section" aria-labelledby="catalog-category-other">
                    <div class="catalog-category-section__heading">
                        <div>
                            <span class="catalog-category-section__eyebrow">MÁS PARA DESCUBRIR</span>
                            <h3 id="catalog-category-other">Otros productos</h3>
                            <p>${uncategorizedProducts.length} producto${uncategorizedProducts.length === 1 ? '' : 's'}</p>
                        </div>
                    </div>
                    <div class="products__grid catalog-category-section__grid">${uncategorizedProducts.slice(0, 8).map(product => createProductCard(product)).join('')}</div>
                </section>` : '';
            const completeSectionMarkup = sectionMarkup + otherMarkup;
            sections.innerHTML = completeSectionMarkup;
            const hasSections = Boolean(completeSectionMarkup);
            sections.hidden = !hasSections;
            grid.hidden = hasSections;
            if (!hasSections) grid.innerHTML = products.map(product => createProductCard(product)).join('');
            if (emptyEl) emptyEl.style.display = products.length ? 'none' : 'flex';
            if (countEl) countEl.textContent = products.length ? `${products.length} productos en el catálogo` : '';
            sections.querySelectorAll('[data-view-category]').forEach(button => {
                button.addEventListener('click', () => {
                    setCatalogCategory(button.dataset.viewCategory || 'all');
                    document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
            });
            attachProductCardListeners();
            if (typeof lucide !== 'undefined') lucide.createIcons();
            return;
        }

        if (sections) {
            sections.hidden = true;
            sections.innerHTML = '';
        }
        grid.hidden = false;
        if (!products.length) {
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
        grid.innerHTML = products.map(product => createProductCard(product)).join('');
        if (typeof lucide !== 'undefined') lucide.createIcons();
        attachProductCardListeners();
    }

    function escapeCatalogText(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[char]);
    }

    function createProductCard(product) {
        const categoryName = getCategoryName(product.category);
        const variants = product.hasVariants && Array.isArray(product.variants) ? product.variants : [];
        const selected = variants.length ? (product.featuredVariant || variants[0]) : null;
        const usesUnitPresentations = product.usesUnitMultipliers || product.usesUnitPresentations;
        const price = Number(usesUnitPresentations ? product.price : (selected?.price ?? product.price ?? 0));
        const original = Number(usesUnitPresentations ? product.originalPrice : (selected?.originalPrice ?? product.originalPrice ?? 0));
        const cup = selected?.priceCup ?? product.priceCup;
        const image = selected?.image || product.image || '';
        const unit = usesUnitPresentations ? (product.unit || 'unidad') : (selected?.name || product.unit || 'unidad');
        const available = usesUnitPresentations ? variants.some(variant => variant.available) : (selected ? !!selected.available : product.available !== false);
        const hasDiscount = original > price;
        const discount = hasDiscount ? Math.round((1 - price / original) * 100) : 0;
        let badgeHtml = '';
        if (product.featured) badgeHtml = '<div class="product-card__badge new">Popular</div>';
        else if (discount > 0) badgeHtml = `<div class="product-card__badge">-${discount}%</div>`;
        const variantPills = variants.length && !usesUnitPresentations ? `<div class="product-card__variant-pills" aria-label="Elegir presentación">${variants.map(variant => `<button type="button" class="product-card__variant-pill ${String(variant.id)===String(selected?.id)?'is-selected':''}" data-card-variant="${escapeCatalogText(variant.id)}" aria-pressed="${String(variant.id)===String(selected?.id)}">${escapeCatalogText(variant.name)}</button>`).join('')}</div>` : '';
        return `
            <div class="product-card" data-id="${escapeCatalogText(product.id)}" data-category="${escapeCatalogText(product.category)}" data-selected-variant="${escapeCatalogText(selected?.id||'')}">
                <button class="product-card__wishlist" aria-label="Agregar ${escapeCatalogText(product.name)} a favoritos" tabindex="0"><i data-lucide="heart"></i></button>
                <div class="product-card__header">
                    ${badgeHtml}
                    <span class="product-card__category">${escapeCatalogText(categoryName)}</span>
                    <h3 class="product-card__title">${escapeCatalogText(product.name)}</h3>
                    <p class="product-card__presentation">${escapeCatalogText(unit)}</p>
                </div>
                <div class="product-card__image"><img data-card-image src="${escapeCatalogText(image)}" alt="${escapeCatalogText(product.name)}" loading="lazy" decoding="async" width="300" height="300"></div>
                ${variantPills}
                <div class="product-card__footer">
                    <div class="product-card__price" data-card-price>
                        ${hasDiscount ? `<span class="price-original">USD ${original.toFixed(2)}</span>` : ''}
                        <span class="price-current">USD ${price.toFixed(2)}</span>
                        ${cup != null ? `<span class="price-cup">CUP ${Number(cup).toFixed(2)}</span>` : ''}
                    </div>
                    <button class="product-card__cart-btn" data-product-id="${escapeCatalogText(product.id)}" data-selected-variant="${escapeCatalogText(selected?.id||'')}" ${available?'':'disabled'} aria-label="${usesUnitPresentations?'Elegir presentación de ':'Agregar '}${escapeCatalogText(product.name)} al carrito">
                        <i data-lucide="shopping-cart"></i>${usesUnitPresentations?'Elegir presentación':(available?'Agregar':'No disponible')}
                    </button>
                </div>
            </div>`;
    }



    // ================================================
    // Premium product detail dialog
    // ================================================
    function escapeDetailHTML(value) {
        return String(value ?? '').replace(/[&<>"']/g, char => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[char]);
    }

    function ensureProductDetailDialog() {
        let dialog = document.getElementById('mvProductDetailDialog');
        if (dialog) return dialog;
        dialog = document.createElement('dialog');
        dialog.id = 'mvProductDetailDialog';
        dialog.className = 'mv-product-detail-dialog';
        dialog.setAttribute('aria-label', 'Detalle del producto');
        dialog.innerHTML = `
            <div class="mv-detail-shell">
                <header class="mv-detail-topbar">
                    <button type="button" class="mv-detail-back" data-detail-close>← <span>Volver al catálogo</span></button>
                    <button type="button" class="mv-detail-close" data-detail-close aria-label="Cerrar">×</button>
                </header>
                <div class="mv-detail-content" id="mvDetailContent"></div>
                <div class="mv-detail-buy-dock" id="mvDetailBuyDock" aria-label="Controles de compra"></div>
            </div>
        `;
        dialog.addEventListener('close', () => {
            document.body.classList.remove('mv-detail-open');
        });
        dialog.addEventListener('click', event => {
            if (event.target === dialog || event.target.closest('[data-detail-close]')) {
                if (typeof dialog.close === 'function' && dialog.open) dialog.close();
                else {
                    dialog.removeAttribute('open');
                    document.body.classList.remove('mv-detail-open');
                }
            }
        });
        dialog.addEventListener('change', event => {
            if (event.target.id !== 'mvDetailVariant') return;
            const product = allProducts.find(item => String(item.id) === String(event.target.dataset.productId));
            if (!product || !Array.isArray(product.variants)) return;
            const variant = product.variants.find(item => String(item.dbId || item.id) === String(event.target.value));
            if (!variant) return;
            const price = dialog.querySelector('#mvDetailPrice');
            const availability = dialog.querySelector('#mvDetailAvailability');
            const unit = dialog.querySelector('#mvDetailUnit');
            const quantity = dialog.querySelector('#mvDetailQuantity');
            const add = dialog.querySelector('[data-detail-add]');
            const detailImage = dialog.querySelector('#mvDetailImage');
            const detailDescription = dialog.querySelector('#mvDetailDescription');
            const detailTitle = dialog.querySelector('#mvDetailTitle');
            if (detailTitle) detailTitle.textContent = (product.usesUnitMultipliers || product.usesUnitPresentations) ? (product.name + ' · ' + variant.name) : product.name;
            const hotBadge = dialog.querySelector('#mvDetailHotBadge');
            if (hotBadge) hotBadge.hidden = !variant.isFeatured;
            if (detailImage) detailImage.src = variant.image || product.image || '';
            if (detailDescription) detailDescription.textContent = variant.description || product.description || '';
            const original = Number(variant.originalPrice || 0);
            dialog.querySelectorAll('[data-detail-variant]').forEach(button => {
                const selected = String(button.dataset.detailVariant) === String(variant.dbId || variant.id);
                button.classList.toggle('is-selected', selected);
                button.setAttribute('aria-pressed', selected ? 'true' : 'false');
            });
            if (price) price.innerHTML = (original > Number(variant.price) ? '<del>USD ' + original.toFixed(2) + '</del>' : '') +
                '<strong>USD ' + Number(variant.price).toFixed(2) + '</strong>' +
                (variant.priceCup != null ? '<span>CUP ' + Number(variant.priceCup).toFixed(2) + '</span>' : '');
            if (availability) {
                availability.classList.toggle('is-available', !!variant.available);
                availability.classList.toggle('is-unavailable', !variant.available);
                availability.innerHTML = '<span aria-hidden="true"></span>' + (variant.available ? 'Disponible' : 'Agotado / No disponible');
            }
            if (unit) unit.innerHTML = 'Presentación: <strong>' + escapeDetailHTML(variant.name) + '</strong>' +
                (Number(variant.unitsInPresentation) > 0 ? ' · Contiene ' + Number(variant.unitsInPresentation) + ' unidades' : '') +
                (Number(variant.stock) > 0 ? ' · Existencias: ' + Number(variant.stock) : '');
            if (quantity) { quantity.value = '1'; quantity.max = String(Math.max(1, Math.min(99, Number(variant.stock) || 1))); }
            if (add) {
                add.disabled = !variant.available;
                add.innerHTML = '<span aria-hidden="true">🛒</span> ' + (variant.available ? 'Agregar al carrito' : 'No disponible');
            }
        });
        dialog.addEventListener('click', event => {
            const variantButton = event.target.closest('[data-detail-variant]');
            if (variantButton) {
                const variantInput = dialog.querySelector('#mvDetailVariant');
                if (variantInput) {
                    variantInput.value = variantButton.dataset.detailVariant || '';
                    variantInput.dispatchEvent(new Event('change', { bubbles: true }));
                }
                return;
            }
            const qtyButton = event.target.closest('[data-detail-qty]');
            if (qtyButton) {
                const input = dialog.querySelector('#mvDetailQuantity');
                const max = Math.max(1, Math.min(99, Number(input?.max || 99)));
                const next = Math.max(1, Math.min(max, Number(input?.value || 1) + Number(qtyButton.dataset.detailQty)));
                if (input) input.value = String(next);
            }
            const addButton = event.target.closest('[data-detail-add]');
            if (addButton) {
                event.preventDefault();
                event.stopPropagation();
                const product = allProducts.find(item => String(item.id) === String(addButton.dataset.detailAdd));
                if (!product) return;
                if (!window.mvCart || typeof window.mvCart.addItem !== 'function') {
                    showNotification('El carrito todavía se está cargando. Inténtalo de nuevo.', 'error');
                    return;
                }
                const variantSelect = dialog.querySelector('#mvDetailVariant');
                if (product.hasVariants && String(variantSelect?.dataset.productId || '') !== String(product.id)) {
                    openProductDetail(product.id);
                    return;
                }
                const variant = product.hasVariants ? product.variants?.find(item => String(item.dbId || item.id) === String(variantSelect?.value || '')) : null;
                if (product.hasVariants && (!variant || !variant.available)) return;
                if (!product.hasVariants && product.available === false) return;
                const isSuggestion = !!addButton.closest('.mv-detail-suggestions');
                const quantityInput = dialog.querySelector('#mvDetailQuantity');
                const quantity = isSuggestion ? 1 : Math.max(1, Math.min(99, Number(quantityInput?.value || 1), Number(variant?.stock || product.stock || 99)));
                const added = window.mvCart.addItem({
                    id: product.id, dbId: product.dbId, name: product.name,
                    variantDbId: variant?.dbId || variant?.id || null,
                    variantName: variant?.name || null,
                    hasVariants: product.hasVariants === true,
                    available: variant ? variant.available : product.available,
                    stock: variant ? Number(variant.stock || 0) : Number(product.stock || 0),
                    price: variant?.price ?? product.price, priceCup: variant?.priceCup ?? product.priceCup,
                    offerOriginalPrice: variant?.offerOriginalPrice ?? product.offerOriginalPrice,
                    offerPercent: variant?.offerPercent ?? product.offerPercent,
                    image: variant?.image || product.image, category: getCategoryName(product.category),
                    unit: variant?.unit || product.unit || 'unidad', unitsPerSale: variant?.unitsInPresentation || product.unitsPerSale || 1
                }, quantity);
                if (added === false) return;
                if (typeof dialog.close === 'function' && dialog.open) dialog.close();
                else {
                    dialog.removeAttribute('open');
                    document.body.classList.remove('mv-detail-open');
                }
            }
            const related = event.target.closest('[data-detail-product]');
            if (related) openProductDetail(related.dataset.detailProduct);
        });
        document.body.appendChild(dialog);
        return dialog;
    }

    function initSuggestionCarouselHint(dialog) {
        const viewport = dialog.querySelector('.mv-detail-suggestions-viewport');
        const track = viewport?.querySelector('.mv-detail-suggestions-grid');
        const hint = viewport?.querySelector('.mv-detail-suggestions-hint');
        if (!viewport || !track || !hint) return null;

        const update = () => {
            const maxScroll = track.scrollWidth - track.clientWidth;
            const hasMoreToRight = maxScroll > 2;
            const reachedEnd = track.scrollLeft >= maxScroll - 2;
            hint.classList.toggle('is-visible', hasMoreToRight && !reachedEnd);
        };

        track.addEventListener('scroll', update, { passive: true });

        if (typeof ResizeObserver !== 'undefined') {
            const observer = new ResizeObserver(update);
            observer.observe(viewport);
            observer.observe(track);
            viewport._mvSuggestionResizeObserver = observer;
        }

        track.querySelectorAll('img').forEach(image => {
            image.addEventListener('load', update, { once: true });
        });

        return update;
    }

    function openProductDetail(productId) {
        const product = allProducts.find(item => String(item.id) === String(productId));
        if (!product) return;
        const dialog = ensureProductDetailDialog();
        const content = dialog.querySelector('#mvDetailContent');
        const name = escapeDetailHTML(product.name);
        const image = escapeDetailHTML(product.image || '');
        const variants = Array.isArray(product.variants) ? product.variants : [];
        const hasVariants = product.hasVariants === true && variants.length > 0;
        const selectedVariant = hasVariants ? (product.featuredVariant || variants[0]) : null;
        const unit = escapeDetailHTML(selectedVariant?.unit || product.unit || 'unidad');
        const usesUnitPresentations = product.usesUnitMultipliers || product.usesUnitPresentations;
        const unitsPerSale = Math.max(1, Math.floor(Number(product.unitsPerSale) || 1));
        const category = escapeDetailHTML(getCategoryName(product.category) || 'Producto');
        const price = Number(selectedVariant?.price ?? product.price ?? 0);
        const oldPrice = Number(selectedVariant?.originalPrice ?? product.originalPrice ?? 0);
        const available = hasVariants ? !!selectedVariant?.available : product.available !== false && Number(product.stock || 0) > 0;
        const stock = hasVariants ? Number(selectedVariant?.stock || 0) : Number(product.stock || 0);
        const priceMarkup = variant => {
            const currentPrice = Number(variant?.price ?? product.price ?? 0);
            const original = Number(variant?.originalPrice ?? product.originalPrice ?? 0);
            const cup = variant?.priceCup ?? product.priceCup;
            return (original > currentPrice ? '<del>USD ' + original.toFixed(2) + '</del>' : '') +
                '<strong>USD ' + currentPrice.toFixed(2) + '</strong>' +
                (cup != null ? '<span>CUP ' + Number(cup).toFixed(2) + '</span>' : '');
        };
        const availableMarkup = variant => {
            const ok = hasVariants ? !!variant?.available : available;
            return '<span aria-hidden="true"></span>' + (ok ? 'Disponible' : 'Agotado / No disponible');
        };
        const unitMarkup = variant => {
            const variantStock = hasVariants ? Number(variant?.stock || 0) : Number(product.stock || 0);
            const presentation = hasVariants ? variant?.name : (product.unit || 'unidad');
            return 'Presentación: <strong>' + escapeDetailHTML(presentation || 'unidad') + '</strong>' +
                (hasVariants && Number(variant?.unitsInPresentation) > 0 ? ' · Contiene ' + Number(variant.unitsInPresentation) + ' unidades' : '') +
                (hasVariants && variant?.unit ? ' · Unidad: ' + escapeDetailHTML(variant.unit) : '') +
                (!hasVariants && unitsPerSale > 1 ? ' · Contiene ' + unitsPerSale + ' unidades' : '') +
                (variantStock > 0 ? ' · Existencias: ' + variantStock : '');
        };
        const related = allProducts.filter(item => String(item.id) !== String(product.id) && item.available !== false &&
            (item.category && item.category === product.category)).slice(0, 4);
        const suggestions = related.length ? related : allProducts.filter(item =>
            String(item.id) !== String(product.id) && item.available !== false).slice(0, 4);
        content.innerHTML = `
          <section class="mv-detail-product" aria-labelledby="mvDetailTitle">
            <figure class="mv-detail-gallery"><img id="mvDetailImage" src="${escapeDetailHTML(selectedVariant?.image || image)}" alt="${name}" decoding="async"></figure>
            <div class="mv-detail-info">
              <p class="mv-detail-category">${category}</p>
              <h2 id="mvDetailTitle">${name}${usesUnitPresentations && selectedVariant ? ' · ' + escapeDetailHTML(selectedVariant.name) : ''}</h2>
              <p class="mv-detail-description" id="mvDetailDescription">${escapeDetailHTML(selectedVariant?.description || product.description || '')}</p>
              ${hasVariants ? '<div class="mv-detail-variant-picker"><span class="mv-detail-variant-label">Presentaciones disponibles</span><input type="hidden" id="mvDetailVariant" data-product-id="' + escapeDetailHTML(product.id) + '" value="' + escapeDetailHTML(selectedVariant?.dbId || selectedVariant?.id || '') + '"><div class="mv-detail-variant-options" role="group" aria-label="Seleccionar presentación">' + variants.map(variant => '<button type="button" class="mv-detail-variant-option ' + (String(variant.dbId || variant.id) === String(selectedVariant?.dbId || selectedVariant?.id) ? 'is-selected' : '') + (variant.available ? '' : ' is-unavailable') + '" data-detail-variant="' + escapeDetailHTML(variant.dbId || variant.id) + '" aria-pressed="' + (String(variant.dbId || variant.id) === String(selectedVariant?.dbId || selectedVariant?.id) ? 'true' : 'false') + '"><span class="mv-detail-variant-option__name">' + (variant.isFeatured ? '<span class="mv-detail-variant-option__hot">HOT</span> ' : '') + escapeDetailHTML(variant.name) + '</span><strong>USD ' + Number(variant.price || 0).toFixed(2) + '</strong>' + (variant.priceCup != null ? '<small>CUP ' + Number(variant.priceCup).toFixed(2) + '</small>' : '') + (variant.available ? '' : '<em>Agotado</em>') + '</button>').join('') + '</div><span class="mv-detail-hot-badge" id="mvDetailHotBadge" ' + (selectedVariant?.isFeatured ? '' : 'hidden') + '>HOT · Más vendido</span><small>' + (product.usesUnitMultipliers ? 'El precio de cada opción se calcula automáticamente a partir del precio de una unidad.' : 'Elige la presentación que deseas comprar.') + '</small></div>' : ''}
              <div class="mv-detail-price" id="mvDetailPrice">${priceMarkup(selectedVariant)}</div>
              <p class="mv-detail-availability ${available ? 'is-available' : 'is-unavailable'}" id="mvDetailAvailability">${availableMarkup(selectedVariant)}</p>
              <p class="mv-detail-unit" id="mvDetailUnit">${unitMarkup(selectedVariant)}</p>
              <div class="mv-product-help" role="group" aria-label="Atención al cliente por WhatsApp">
                <span class="mv-product-help__icon" aria-hidden="true"><i data-lucide="message-circle"></i></span>
                <div class="mv-product-help__body">
                  <strong>¿Necesitas más información?</strong>
                  <p>Te orientamos sobre las características, disponibilidad y detalles de compra de este producto.</p>
                  <a class="mv-product-help__link" href="https://wa.me/5354658602?text=${encodeURIComponent('Hola, MV Bichota. Quisiera información sobre: ' + String(product.name || 'este producto'))}" target="_blank" rel="noopener noreferrer">
                    <i data-lucide="message-circle" aria-hidden="true"></i>
                    Consultar por WhatsApp
                    <i data-lucide="arrow-up-right" aria-hidden="true"></i>
                  </a>
                </div>
              </div>
              <div class="mv-detail-buy">
                <div class="mv-detail-quantity" aria-label="Cantidad">
                  <button type="button" data-detail-qty="-1" aria-label="Disminuir cantidad">−</button>
                  <input id="mvDetailQuantity" type="number" min="1" max="${Math.max(1,Math.min(99,stock||99))}" value="1" inputmode="numeric" aria-label="Cantidad a comprar">
                  <button type="button" data-detail-qty="1" aria-label="Aumentar cantidad">+</button>
                </div>
                <button type="button" class="mv-detail-add" data-detail-add="${escapeDetailHTML(product.id)}" ${available ? '' : 'disabled'}><span aria-hidden="true">🛒</span> ${available ? 'Agregar al carrito' : 'No disponible'}</button>
              </div>
              ${product.description ? '<section class="mv-detail-description"><h3>Descripción</h3><p>' + escapeDetailHTML(product.description) + '</p></section>' : ''}
            </div>
          </section>
          <section class="mv-detail-suggestions" aria-labelledby="mvDetailSuggestionsTitle">
            <div class="mv-detail-suggestions-heading"><div><span>OTROS PRODUCTOS PARA DESCUBRIR</span><h3 id="mvDetailSuggestionsTitle">También te puede interesar</h3></div></div>
            ${suggestions.length ? '<div class="mv-detail-suggestions-viewport"><div class="mv-detail-suggestions-grid">' + suggestions.map(item => `
              <article class="mv-detail-suggestion">
                <button type="button" class="mv-detail-suggestion-open" data-detail-product="${escapeDetailHTML(item.id)}" aria-label="Ver ${escapeDetailHTML(item.name)}">
                  <img src="${escapeDetailHTML(item.image || '')}" alt="" loading="lazy"><span>${escapeDetailHTML(item.name)}</span>
                </button>
                <strong>${item.hasVariants ? 'Desde ' : ''}USD ${Number(item.price || 0).toFixed(2)}</strong>
                <button type="button" class="mv-detail-suggestion-add" data-detail-add="${escapeDetailHTML(item.id)}">${item.hasVariants ? 'Ver presentaciones' : 'Añadir'}</button>
              </article>`).join('') + '</div><span class="mv-detail-suggestions-hint" aria-hidden="true"><span class="mv-detail-suggestions-hint__arrow"><i data-lucide="chevron-right"></i></span></span></div>' : '<p class="mv-detail-no-suggestions">No hay artículos similares disponibles en este momento.</p>'}
          </section>`;
        // Reubicar los controles originales en la barra inferior persistente.
        // Se conserva un único selector y botón para mantener intacta la lógica del carrito.
        const buyBar = content.querySelector('.mv-detail-buy');
        const buyDock = dialog.querySelector('#mvDetailBuyDock');
        if (buyBar && buyDock) buyDock.replaceChildren(buyBar);

        if (typeof lucide !== 'undefined') lucide.createIcons();
        const updateSuggestionHint = initSuggestionCarouselHint(dialog);
        if (!dialog.open) {
            try {
                if (typeof dialog.showModal === 'function') dialog.showModal();
                else dialog.setAttribute('open', '');
            } catch (error) {
                console.warn('[MV Bichota] No se pudo abrir como modal nativo; usando apertura alternativa.', error);
                dialog.setAttribute('open', '');
            }
        }
        document.body.classList.add('mv-detail-open');
        if (updateSuggestionHint) window.requestAnimationFrame(updateSuggestionHint);
    }

    window.MV_openProductDetail = openProductDetail;

    function updateProductCardVariant(card, variantId) {
        const product = allProducts.find(item => String(item.id) === String(card.dataset.id));
        const variant = product?.variants?.find(item => String(item.id) === String(variantId));
        if (!product || !variant) return;
        card.dataset.selectedVariant = String(variant.id);
        const image = card.querySelector('[data-card-image]');
        if (image) image.src = variant.image || product.image || '';
        const presentation = card.querySelector('.product-card__presentation');
        if (presentation) presentation.textContent = variant.name || variant.unit || product.unit || 'unidad';
        const price = card.querySelector('[data-card-price]');
        if (price) {
            const original = Number(variant.originalPrice || 0), current = Number(variant.price || 0);
            price.innerHTML = (original > current ? '<span class="price-original">USD ' + original.toFixed(2) + '</span>' : '') +
                '<span class="price-current">USD ' + current.toFixed(2) + '</span>' +
                (variant.priceCup != null ? '<span class="price-cup">CUP ' + Number(variant.priceCup).toFixed(2) + '</span>' : '');
        }
        card.querySelectorAll('[data-card-variant]').forEach(button => {
            const selected = String(button.dataset.cardVariant) === String(variant.id);
            button.classList.toggle('is-selected', selected);
            button.setAttribute('aria-pressed', String(selected));
        });
        const add = card.querySelector('.product-card__cart-btn');
        if (add) {
            add.dataset.selectedVariant = String(variant.id);
            add.disabled = !variant.available;
            add.innerHTML = '<i data-lucide="shopping-cart"></i>' + (variant.available ? 'Agregar' : 'No disponible');
            if (typeof lucide !== 'undefined') lucide.createIcons();
        }
    }

    function attachProductCardListeners() {
        // Product card opens its detail; cart and wishlist controls retain their own actions.
        document.querySelectorAll('.product-card').forEach(card => {
            if (card.dataset.mvDetailBound === 'true') return;
            card.dataset.mvDetailBound = 'true';
            // Un único listener delegado: imagen, título y cualquier zona no interactiva abren la ficha.
            // Los controles internos (carrito/favoritos) conservan sus propios eventos.
            card.addEventListener('pointerover', event => {
                if (event.pointerType === 'touch') return;
                const pill = event.target.closest('[data-card-variant]');
                if (!pill) return;
                const product = allProducts.find(item => String(item.id) === String(card.dataset.id));
                const variant = product?.variants?.find(item => String(item.id) === String(pill.dataset.cardVariant));
                const image = card.querySelector('[data-card-image]');
                if (image && variant) image.src = variant.image || product.image || '';
            });
            card.addEventListener('pointerout', event => {
                if (event.pointerType === 'touch') return;
                const pill = event.target.closest('[data-card-variant]');
                if (!pill) return;
                const product = allProducts.find(item => String(item.id) === String(card.dataset.id));
                const selected = product?.variants?.find(item => String(item.id) === String(card.dataset.selectedVariant));
                const image = card.querySelector('[data-card-image]');
                if (image && product) image.src = selected?.image || product.image || '';
            });
            card.addEventListener('click', event => {
                const pill = event.target.closest('[data-card-variant]');
                if (pill) {
                    event.preventDefault(); event.stopPropagation();
                    updateProductCardVariant(card, pill.dataset.cardVariant);
                    return;
                }
                if (event.target.closest('button, a, input, select, textarea, [data-no-product-detail]')) return;
                openProductDetail(card.dataset.id);
            });
            card.addEventListener('keydown', event => {
                if (event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                openProductDetail(card.dataset.id);
            });
            card.setAttribute('tabindex', '0');
            card.setAttribute('role', 'group');
            card.setAttribute('aria-label', 'Ver detalles de ' + (card.querySelector('.product-card__title')?.textContent?.trim() || 'este producto'));
        });

        // Cart buttons
        document.querySelectorAll('.product-card__cart-btn').forEach(btn => {
            // Remove existing listeners to avoid duplicates
            btn.removeEventListener('click', handleAddToCart);
            btn.addEventListener('click', handleAddToCart);
        });

        // Wishlist buttons
        document.querySelectorAll('.product-card__wishlist').forEach(btn => {
            btn.removeEventListener('click', handleWishlistToggle);
            btn.addEventListener('click', handleWishlistToggle);
        });
    }

    function handleAddToCart(e) {
        e.preventDefault();
        e.stopPropagation();

        const productId = this.dataset.productId || this.closest('.product-card')?.dataset.id;
        if (!productId) return;

        const product = allProducts.find(p => p.id === productId);
        if (!product) return;
        if (product.usesUnitMultipliers || product.usesUnitPresentations) { openProductDetail(product.id); return; }
        const variant = product.hasVariants ? product.variants?.find(item => String(item.id) === String(this.dataset.selectedVariant || this.closest('.product-card')?.dataset.selectedVariant || '')) : null;
        if (product.hasVariants && (!variant || !variant.available)) {
            if (!variant) openProductDetail(product.id);
            return;
        }
        if (!product.hasVariants && product.available === false) return;

        if (!window.mvCart || typeof window.mvCart.addItem !== 'function') {
            showNotification('El carrito todavía se está cargando. Inténtalo de nuevo.', 'error');
            return;
        }
        const added = window.mvCart.addItem({
            id: product.id,
            dbId: product.dbId,
            name: product.name,
            variantDbId: variant?.id || null,
            variantName: variant?.name || null,
            hasVariants: product.hasVariants === true,
            available: variant ? variant.available : product.available,
            stock: variant ? Number(variant.stock || 0) : Number(product.stock || 0),
            price: variant?.price ?? product.price,
            priceCup: variant?.priceCup ?? product.priceCup,
            offerOriginalPrice: variant?.offerOriginalPrice ?? product.offerOriginalPrice,
            offerPercent: variant?.offerPercent ?? product.offerPercent,
            image: variant?.image || product.image,
            category: getCategoryName(product.category),
            unit: variant?.unit || product.unit || 'unidad',
            unitsPerSale: product.unitsPerSale || 1
        });
        if (added !== true) return;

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
    // Public category availability
    // A category is public only if it contains at least one active,
    // explicitly available product with positive stock. Ancestors remain
    // visible when any descendant category has an available product.
    // ================================================
    function getAvailableProducts() {
        return (allProducts || []).filter(product =>
            product &&
            product.active !== false &&
            product.available !== false &&
            product.is_available !== false &&
            Number(product.stock || 0) > 0
        );
    }

    function getVisibleCategories() {
        const activeCategories = (storeCategories || []).filter(category =>
            category && category.active !== false
        );
        const categoryByAlias = new Map();

        activeCategories.forEach(category => {
            [category.id, category.dbId, category.slug].forEach(alias => {
                if (alias != null && String(alias).trim()) {
                    categoryByAlias.set(String(alias), category);
                }
            });
        });

        const visibleIds = new Set();
        getAvailableProducts().forEach(product => {
            const categoryKeys = [product.category, product.categoryId, product.category_id]
                .filter(value => value != null && String(value).trim());
            let category = null;
            for (const key of categoryKeys) {
                category = categoryByAlias.get(String(key));
                if (category) break;
            }

            const visited = new Set();
            while (category && !visited.has(String(category.id))) {
                const id = String(category.id);
                visited.add(id);
                visibleIds.add(id);
                if (category.parentId == null) break;
                category = categoryByAlias.get(String(category.parentId)) || null;
            }
        });

        return activeCategories.filter(category => visibleIds.has(String(category.id)));
    }

    function updateCategoryAvailabilityCounts() {
        const counts = new Map();
        const categoryByAlias = new Map();
        (storeCategories || []).forEach(category => {
            [category.id, category.dbId, category.slug].forEach(alias => {
                if (alias != null) categoryByAlias.set(String(alias), category);
            });
        });

        getAvailableProducts().forEach(product => {
            const keys = [product.category, product.categoryId, product.category_id]
                .filter(value => value != null);
            const category = keys.map(key => categoryByAlias.get(String(key))).find(Boolean);
            if (category) {
                const id = String(category.id);
                counts.set(id, (counts.get(id) || 0) + 1);
            }
        });

        (storeCategories || []).forEach(category => {
            category.count = counts.get(String(category.id)) || 0;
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
        const visibleCategories = getVisibleCategories();
        const availableProducts = getAvailableProducts();

        if (grid) {
            // "Compra por categoría" muestra solo raíces con productos disponibles
            // en ellas o en cualquiera de sus subcategorías.
            const rootCategories = visibleCategories.filter(cat => !cat.parentId);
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
                const productCount = availableProducts.filter(product =>
                    categoryIds.has(String(product.category)) ||
                    categoryIds.has(String(product.categoryId))
                ).length;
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
            const rootCategories = visibleCategories.filter(cat => !cat.parentId);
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
            const selectedCategoryExists = currentCategory === 'all' || visibleCategories.some(cat =>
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
        // Prioriza siempre la imagen configurada en Supabase. Si falta,
        // normaliza slug/nombre para que tildes, espacios o UUID no dejen
        // una categoría sin fotografía temática.
        const images = {
            alimentos: 'https://images.unsplash.com/photo-1542838132-92c53300491e?w=900&h=1100&fit=crop&auto=format&q=85',
            aseo: 'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?w=900&h=1100&fit=crop&auto=format&q=85',
            'aseo-personal': 'https://images.unsplash.com/photo-1556228578-0d85b1a4d571?w=900&h=1100&fit=crop&auto=format&q=85',
            confituras: 'https://images.unsplash.com/photo-1565958011703-44f9829ba187?w=900&h=1100&fit=crop&auto=format&q=85',
            confiteria: 'https://images.unsplash.com/photo-1565958011703-44f9829ba187?w=900&h=1100&fit=crop&auto=format&q=85',
            bebidas: 'https://images.unsplash.com/photo-1544145945-f90425340c7e?w=900&h=1100&fit=crop&auto=format&q=85',
            bufet: 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=900&h=1100&fit=crop&auto=format&q=85',
            'bufet-cumpleanos': 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=900&h=1100&fit=crop&auto=format&q=85',
            electrodomesticos: 'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=900&h=1100&fit=crop&auto=format&q=85'
        };
        const category = (storeCategories || []).find(item =>
            String(item.id) === String(catId) || String(item.dbId) === String(catId)
        );
        const configuredImage = category && (category.image || category.image_url);
        if (configuredImage) return configuredImage;

        const normalize = value => String(value || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '');
        const key = normalize(category?.slug || category?.name || catId);
        if (images[key]) return images[key];
        if (key.includes('aseo')) return images.aseo;
        if (key.includes('confit') || key.includes('dulce')) return images.confituras;
        if (key.includes('bebida')) return images.bebidas;
        if (key.includes('electro')) return images.electrodomesticos;
        if (key.includes('bufet') || key.includes('cumple')) return images.bufet;
        return images.alimentos;
    }

    // ================================================
    // Mobile category accordion
    // ================================================
    function renderMobileCategoryTree() {
        const tree = document.getElementById('mobileCategoryTree');
        if (!tree) return;
        const categories = getVisibleCategories();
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
        const nav = document.querySelector('.mobile-bottom-nav');
        const navItems = nav ? nav.querySelectorAll('.mobile-nav-item') : [];
        const sections = document.querySelectorAll('section[id]');

        function updateActiveItem() {
            const scrollPos = window.scrollY + 200;
            let currentId = 'inicio';

            sections.forEach(section => {
                if (scrollPos >= section.offsetTop) {
                    currentId = section.getAttribute('id');
                }
            });

            navItems.forEach(item => {
                const href = item.getAttribute('href');
                const isCombo = item.id === 'comboNavBtn';
                const isCart = item.id === 'mobileCartBtn';
                const isContact = item.getAttribute('aria-label') === 'Contactar por WhatsApp';

                const isActive = isCart
                    ? document.body.classList.contains('cart-open')
                    : isCombo
                        ? currentId === 'combos'
                        : isContact
                            ? currentId === 'contacto'
                            : href === `#${currentId}`;

                item.classList.toggle('active', isActive);
                if (isActive) item.setAttribute('aria-current', 'location');
                else item.removeAttribute('aria-current');
            });
        }

        window.addEventListener('scroll', updateActiveItem, { passive: true });
        window.addEventListener('resize', updateActiveItem);
        document.addEventListener('click', event => {
            if (event.target.closest('#mobileCartBtn, #cartBtn')) {
                window.requestAnimationFrame(updateActiveItem);
            }
        });
        const cartObserver = new MutationObserver(updateActiveItem);
        cartObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        updateActiveItem();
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
            if (window.mvCart && typeof window.mvCart.syncProductPrices === 'function') {
                window.mvCart.syncProductPrices(allProducts);
            }
            storeBusiness = data.business || EMBEDDED_BUSINESS;
            window.MV_STORE_CATALOG_SOURCE = data.source || 'supabase';
            updateCategoryAvailabilityCounts();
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
