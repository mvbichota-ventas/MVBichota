/**
 * MV Bichota - Shopping Cart System
 * Uses localStorage for persistence
 */

// Global cart instance
let mvCart = null;

function mvFormatQuantityUnit(quantity, unit) {
    const value = String(unit || 'unidad').trim().toLowerCase();
    const count = Number(quantity) || 0;
    const names = { unidad:['unidad','unidades'], libra:['libra','libras'], lb:['libra','libras'], lbs:['libra','libras'], kg:['kilogramo','kilogramos'], kilogramo:['kilogramo','kilogramos'], gramo:['gramo','gramos'], g:['gramo','gramos'], gr:['gramo','gramos'], litro:['litro','litros'], l:['litro','litros'], ml:['mililitro','mililitros'], pieza:['pieza','piezas'], paquete:['paquete','paquetes'], caja:['caja','cajas'], botella:['botella','botellas'], cubeta:['cubeta','cubetas'], saco:['saco','sacos'], bolsa:['bolsa','bolsas'], docena:['docena','docenas'], galón:['galón','galones'], galon:['galón','galones'], metro:['metro','metros'], par:['par','pares'] };
    const pair = names[value] || [value, value.endsWith('s') ? value : value + 's'];
    return count + ' ' + (count === 1 ? pair[0] : pair[1]);
}

class MVCart {
    constructor() {
        this.storageKey = 'mvbichota_cart';
        this.cart = this.loadCart();
        this.sidebar = null;
        
        // Create sidebar immediately
        this.createCartSidebar();
        
        // Setup event listeners
        this.setupEventListeners();
        
        // Update displays
        this.updateCartCount();
        this.updateCartDisplay();
    }

    loadCart() {
        const emptyCart = () => ({ items: [], combos: [] });
        let saved;
        try {
            saved = localStorage.getItem(this.storageKey);
        } catch (error) {
            console.warn('[MV Bichota] El navegador no permite leer el carrito guardado:', error);
            return emptyCart();
        }
        if (!saved) return emptyCart();
        try {
            const parsed = JSON.parse(saved);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                console.warn('[MV Bichota] El carrito guardado no tiene el formato esperado; se iniciará uno nuevo.');
                return emptyCart();
            }
            const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
            const items = Array.isArray(parsed.items) ? parsed.items.filter(isRecord) : [];
            const combos = Array.isArray(parsed.combos)
                ? parsed.combos.filter(isRecord).map(combo => ({
                    ...combo,
                    items: Array.isArray(combo.items) ? combo.items.filter(isRecord) : []
                }))
                : [];
            return { ...parsed, items, combos };
        } catch (error) {
            console.warn('[MV Bichota] No se pudo interpretar el carrito guardado; se iniciará uno nuevo:', error);
            return emptyCart();
        }
    }

    saveCart() {
        this.cart = {
            ...(this.cart && typeof this.cart === 'object' ? this.cart : {}),
            items: Array.isArray(this.cart?.items) ? this.cart.items : [],
            combos: Array.isArray(this.cart?.combos) ? this.cart.combos : []
        };
        let persisted = false;
        try {
            localStorage.setItem(this.storageKey, JSON.stringify(this.cart));
            persisted = true;
        } catch (error) {
            console.warn('[MV Bichota] No se pudo persistir el carrito; se conservará en memoria durante esta sesión:', error);
        }
        try {
            this.updateCartCount();
            this.updateCartDisplay();
            window.dispatchEvent(new CustomEvent('mvbichota:cart-updated', {
                detail: { cart: this.cart }
            }));
        } catch (error) {
            console.error('[MV Bichota] No se pudo actualizar la interfaz del carrito:', error);
        }
        return persisted;
    }

    // ================================================
    // Items Management
    // ================================================
    addItem(product, quantity = 1) {
        const sourceProduct = (window.MV_PUBLIC_PRODUCTS || []).find(item =>
            String(item.id) === String(product.id) ||
            (product.dbId && String(item.dbId) === String(product.dbId))
        );
        const hasVariants = product.hasVariants === true ||
            (Array.isArray(product.variants) && product.variants.length > 0) ||
            sourceProduct?.hasVariants === true;
        if (hasVariants && !product.variantDbId) {
            const targetId = sourceProduct?.id || product.id;
            this.showNotification('Selecciona una presentación antes de agregar este producto.', 'info');
            if (typeof window.MV_openProductDetail === 'function') window.MV_openProductDetail(targetId);
            return false;
        }

        if (product.variantDbId && product.available === false) {
            this.showNotification('Esa presentación no está disponible.', 'error');
            return false;
        }
        const safeQuantity = Math.max(1, Math.min(99, Math.floor(Number(quantity) || 1)));
        if (product.variantDbId && product.available === false) {
            this.showNotification('Esta presentación no está disponible actualmente.', 'error');
            return false;
        }
        const maxStock = product.variantDbId ? Math.max(0, Number(product.stock || 0)) : null;
        if (maxStock !== null && (maxStock <= 0 || safeQuantity > maxStock)) {
            this.showNotification('No hay existencias suficientes para esa presentación.', 'error');
            return false;
        }
        const itemId = product.variantDbId
            ? String(product.id) + '::variant:' + String(product.variantDbId)
            : product.id;
        const existingIndex = this.cart.items.findIndex(item => String(item.id) === String(itemId));

        if (existingIndex > -1) {
            const existing = this.cart.items[existingIndex];
            const nextQuantity = existing.quantity + safeQuantity;
            if (existing.variantDbId && Number(existing.stock || 0) > 0 && nextQuantity > Number(existing.stock)) {
                this.showNotification('No hay existencias suficientes para esa presentación.', 'error');
                return false;
            }
            existing.quantity = nextQuantity;
            existing.price = Number(product.price || 0);
            existing.offerOriginalPrice = product.offerOriginalPrice == null ? null : Number(product.offerOriginalPrice);
            existing.offerPercent = product.offerPercent == null ? null : Number(product.offerPercent);
            if (product.dbId) existing.dbId = String(product.dbId);
            existing.priceCup = product.priceCup == null ? null : Number(product.priceCup);
            if (product.unit) existing.unit = product.unit;
            if (product.unitsPerSale != null) existing.unitsPerSale = Math.max(1, Number(product.unitsPerSale) || 1);
            if (product.image) existing.image = product.image;
            existing.stock = product.stock == null ? existing.stock : Number(product.stock);
        } else {
            this.cart.items.push({
                id: itemId,
                productId: product.id,
                dbId: product.dbId ? String(product.dbId) : null,
                variantDbId: product.variantDbId ? String(product.variantDbId) : null,
                variantName: product.variantName || null,
                hasVariants,
                available: product.available !== false,
                stock: product.stock == null ? null : Number(product.stock),
                name: product.name,
                price: Number(product.price || 0),
                offerOriginalPrice: product.offerOriginalPrice == null ? null : Number(product.offerOriginalPrice),
                offerPercent: product.offerPercent == null ? null : Number(product.offerPercent),
                priceCup: product.priceCup == null ? null : Number(product.priceCup),
                unit: product.unit || 'unidad',
                unitsPerSale: Math.max(1, Number(product.unitsPerSale) || 1),
                image: product.image,
                quantity: safeQuantity,
                category: product.category
            });
        }

        this.saveCart();
        this.showNotification((product.name || 'Producto') + (product.variantName ? ' · ' + product.variantName : '') + ' agregado al carrito');
        this.openCart();
        return true;
    }

    removeItem(productId) {
        const item = this.cart.items.find(i => i.id === productId);
        this.cart.items = this.cart.items.filter(item => item.id !== productId);
        this.saveCart();
        if (item) {
            this.showNotification(`${item.name} eliminado del carrito`, 'info');
        }
    }

    updateItemQuantity(productId, quantity) {
        const item = this.cart.items.find(item => item.id === productId);
        if (item) {
            if (quantity <= 0) {
                this.removeItem(productId);
            } else {
                if (item.variantDbId && quantity > Math.max(0, Number(item.stock || 0))) {
                    this.showNotification('No hay existencias suficientes para esa presentación.', 'error');
                    return;
                }
                item.quantity = quantity;
                this.saveCart();
            }
        }
    }

    syncProductPrices(products) {
        if (!Array.isArray(products) || !products.length) return;
        const byId = new Map(products.map(product => [String(product.id), product]));
        const byDbId = new Map(products.filter(product => product.dbId).map(product => [String(product.dbId), product]));
        let changed = false;
        const sync = item => {
            const product = byId.get(String(item.productId || item.id)) || byDbId.get(String(item.dbId || ''));
            if (!product) return;
            const variant = item.variantDbId
                ? (product.variants || []).find(candidate => String(candidate.dbId || candidate.id) === String(item.variantDbId))
                : null;
            if (product.hasVariants && !item.variantDbId) {
                if (item.available !== false || item.needsVariantSelection !== true) changed = true;
                item.available = false;
                item.needsVariantSelection = true;
                return;
            }
            if (item.variantDbId && !variant) {
                if (item.available !== false || item.needsVariantSelection !== false) changed = true;
                item.available = false;
                item.stock = 0;
                item.needsVariantSelection = false;
                return;
            }
            item.needsVariantSelection = false;
            const source = variant || product;
            const nextPrice = Number(source.price || 0);
            const nextOriginal = source.offerOriginalPrice == null ? null : Number(source.offerOriginalPrice);
            const nextPercent = source.offerPercent == null ? null : Number(source.offerPercent);
            const nextPriceCup = source.priceCup == null ? null : Number(source.priceCup);
            const nextDbId = product.dbId ? String(product.dbId) : null;
            const nextVariantName = variant?.name || null;
            const nextUnit = source.unit || product.unit || 'unidad';
            const nextStock = source.stock == null ? null : Number(source.stock);
            const nextAvailable = source.available !== false &&
                (!variant || Number(item.quantity || 0) <= Number(nextStock || 0));
            if (String(item.dbId || '') !== String(nextDbId || '') ||
                Number(item.price || 0) !== nextPrice ||
                String(item.variantName || '') !== String(nextVariantName || '') ||
                String(item.unit || '') !== String(nextUnit || '') ||
                (item.stock == null ? null : Number(item.stock)) !== nextStock ||
                (item.offerOriginalPrice == null ? null : Number(item.offerOriginalPrice)) !== nextOriginal ||
                (item.offerPercent == null ? null : Number(item.offerPercent)) !== nextPercent ||
                (item.priceCup == null ? null : Number(item.priceCup)) !== nextPriceCup ||
                item.available !== nextAvailable) changed = true;
            item.price = nextPrice;
            item.offerOriginalPrice = nextOriginal;
            item.offerPercent = nextPercent;
            item.priceCup = nextPriceCup;
            item.dbId = nextDbId;
            item.variantName = nextVariantName;
            item.stock = nextStock;
            item.available = nextAvailable;
            item.hasVariants = product.hasVariants === true;
            if (product.name) item.name = product.name;
            if (product.image) item.image = product.image;
            item.unit = nextUnit;
            if (product.unitsPerSale != null) item.unitsPerSale = Math.max(1, Number(product.unitsPerSale) || 1);
        };
        this.cart.items.forEach(sync);
        this.cart.combos.forEach(combo => (Array.isArray(combo.items) ? combo.items : []).forEach(sync));
        if (changed) this.saveCart();
    }

    // ================================================
    // Combos Management
    // ================================================
    addCombo(combo) {
        const comboId = 'combo-' + Date.now();
        const newCombo = {
            id: comboId,
            name: combo.name || 'Combo Personalizado',
            type: combo.type,
            budget: combo.budget,
            people: combo.people,
            items: Array.isArray(combo.items) ? combo.items : []
        };

        // Los importes del navegador son orientativos; se normalizan para la interfaz.
        newCombo.subtotal = this.getComboSubtotal(newCombo);
        newCombo.discount = this.getComboDiscount(newCombo);
        newCombo.total = this.getComboTotal(newCombo);
        this.cart.combos.push(newCombo);

        this.saveCart();
        this.showNotification('Combo agregado al carrito');
        this.openCart();
    }

    removeComboItem(comboId, productId) {
        const combo = this.cart.combos.find(item => item.id === comboId);
        if (!combo || !Array.isArray(combo.items)) return;

        const product = combo.items.find(item => String(item.id) === String(productId));
        if (!product) return;

        combo.items = combo.items.filter(item => String(item.id) !== String(productId));
        // Recalcular subtotal, descuento y total sin conservar importes antiguos.
        combo.subtotal = this.getComboSubtotal(combo);
        combo.discount = this.getComboDiscount(combo);
        combo.total = this.getComboTotal(combo);

        if (combo.items.length === 0) {
            this.removeCombo(comboId);
            return;
        }

        this.saveCart();
        this.showNotification(`${product.name} eliminado del combo`, 'info');
    }

    removeCombo(comboId) {
        const combo = this.cart.combos.find(c => c.id === comboId);
        this.cart.combos = this.cart.combos.filter(combo => combo.id !== comboId);
        this.saveCart();
        if (combo) {
            this.showNotification(`${combo.name} eliminado del carrito`, 'info');
        }
    }

    clearCart() {
        this.cart = { items: [], combos: [] };
        this.saveCart();
        this.showNotification('Carrito vaciado', 'info');
    }

    // ================================================
    // Calculations
    // ================================================
    // ================================================
    // Pricing calculations (client display only; Supabase is authoritative)
    // ================================================
    getItemBasePrice(item) {
        const price = Number(item?.price) || 0;
        const offerOriginalPrice = Number(item?.offerOriginalPrice);
        return Number.isFinite(offerOriginalPrice) && offerOriginalPrice > price ? offerOriginalPrice : price;
    }

    getItemOfferDiscount(item) {
        return Math.max(0, this.getItemBasePrice(item) - (Number(item?.price) || 0));
    }

    getComboSubtotal(combo) {
        if (!Array.isArray(combo?.items)) return 0;
        return combo.items.reduce((sum, item) => sum + this.getItemBasePrice(item) * (Number(item.quantity) || 0), 0);
    }

    getComboDiscount(combo) {
        if (!Array.isArray(combo?.items)) return 0;
        // En los combos solo se aplican descuentos de ofertas vigentes de cada producto.
        return combo.items.reduce(
            (sum, item) => sum + this.getItemOfferDiscount(item) * (Number(item.quantity) || 0),
            0
        );
    }

    getComboTotal(combo) {
        return this.getComboSubtotal(combo) - this.getComboDiscount(combo);
    }

    getSubtotal() {
        let subtotal = 0;

        this.cart.items.forEach(item => {
            subtotal += this.getItemBasePrice(item) * (Number(item.quantity) || 0);
        });

        // Sumar componentes del combo, nunca su total ya descontado.
        this.cart.combos.forEach(combo => {
            subtotal += this.getComboSubtotal(combo);
        });

        return subtotal;
    }

    getDiscount() {
        const productDiscount = this.cart.items.reduce((sum, item) => {
            return sum + this.getItemOfferDiscount(item) * (Number(item.quantity) || 0);
        }, 0);
        const comboDiscount = this.cart.combos.reduce((sum, combo) => sum + this.getComboDiscount(combo), 0);
        return productDiscount + comboDiscount;
    }

    getDeliveryFee() {
        // MV Bichota no cobra tarifa de entrega en los pedidos.
        return 0;
    }

    getServiceFee() {
        // Cargo fijo por servicio aplicado a cada pedido con artículos.
        return this.getItemCount() > 0 ? 5.00 : 0;
    }

    getSurcharge(paymentMethodId) {
        // Zelle, efectivo USD y tarjeta clásica tienen recargo cero.
        return 0;
    }

    getTotal(paymentMethodId = 'efectivo_usd') {
        return this.getSubtotal()
            - this.getDiscount()
            + this.getDeliveryFee()
            + this.getServiceFee()
            + this.getSurcharge(paymentMethodId);
    }

    getItemCount() {
        let count = 0;
        
        this.cart.items.forEach(item => {
            count += item.quantity;
        });
        
        this.cart.combos.forEach(combo => {
            combo.items.forEach(item => {
                count += item.quantity;
            });
        });
        
        return count;
    }

    // ================================================
    // Cart UI
    // ================================================
    createCartSidebar() {
        // Remove existing sidebar if any
        const existing = document.getElementById('cartSidebar');
        if (existing) {
            existing.remove();
        }

        // Create sidebar
        this.sidebar = document.createElement('div');
        this.sidebar.id = 'cartSidebar';
        this.sidebar.className = 'cart-sidebar';
        this.sidebar.innerHTML = `
            <div class="cart-sidebar__header">
                <div class="cart-sidebar__header-main">
                    <h3>Mi Carrito</h3>
                    <button type="button" class="cart-home-btn" aria-label="Volver al menú principal">
                        <i data-lucide="arrow-left"></i><span>Menú principal</span>
                    </button>
                </div>
                <button class="close-cart" aria-label="Cerrar carrito">
                    <i data-lucide="x"></i>
                </button>
            </div>
            <div class="cart-items" id="cartItemsContainer">
                <div class="cart-empty">
                    <i data-lucide="shopping-cart"></i>
                    <p>Tu carrito está vacío</p>
                    <p style="font-size: 0.8rem; margin-top: 10px;">Agrega productos para comenzar</p>
                </div>
            </div>
            <div class="cart-summary" id="cartSummary" style="display: none;">
                <div class="cart-summary__row">
                    <span>Subtotal</span>
                    <span id="cartSubtotal">$0.00</span>
                </div>
                <div class="cart-summary__row cart-summary__discount" id="cartDiscountRow" style="display: none;">
                    <span>Descuentos de ofertas</span>
                    <span id="cartDiscount">-$0.00</span>
                </div>
                <div class="cart-summary__row">
                    <span>Entrega</span>
                    <span id="cartDelivery">$5.00</span>
                </div>
                <div class="cart-summary__row">
                    <span>Cargo por servicio</span>
                    <span id="cartServiceFee">$5.00</span>
                </div>
                <div class="cart-summary__total">
                    <span>Total</span>
                    <span id="cartTotal">$0.00</span>
                </div>
                <div class="cart-summary__actions">
                    <a href="checkout.html" class="btn btn-primary btn-block cart-checkout-btn">
                        <i data-lucide="credit-card"></i>
                        Ir a Pagar
                    </a>
                    <button type="button" class="cart-continue-shopping" id="cartContinueShopping">
                        <i data-lucide="arrow-left"></i><span>Seguir comprando</span>
                    </button>
                    <button type="button" class="cart-clear-link" id="clearCartBtn">Vaciar carrito</button>
                </div>
            </div>
        `;

        document.body.appendChild(this.sidebar);

        // Initialize icons
        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    }

    setupEventListeners() {
        // Close button - try both class names
        const closeBtn = this.sidebar.querySelector('.close-cart-btn') || this.sidebar.querySelector('.close-cart');
        if (closeBtn) {
            closeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.closeCart();
            });
        }

        // Mobile shortcut: close cart and return to the storefront home section.
        const homeBtn = this.sidebar.querySelector('.cart-home-btn');
        if (homeBtn) {
            homeBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.closeCart();
                const home = document.getElementById('inicio');
                if (home) {
                    history.replaceState(null, '', '#inicio');
                    home.scrollIntoView({ behavior: 'smooth', block: 'start' });
                } else {
                    window.location.hash = 'inicio';
                }
            });
        }

        // Seguir comprando: cerrar el lateral y volver al catálogo.
        this.sidebar.querySelector('#cartContinueShopping').addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.closeCart();
            window.location.hash = 'catalogo';
            document.getElementById('catalogo')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });

        // Clear cart button
        this.sidebar.querySelector('#clearCartBtn').addEventListener('click', (e) => {
            e.preventDefault();
            this.clearCart();
        });

        // Cart buttons in header and mobile nav
        document.querySelectorAll('.cart-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleCart();
            });
        });

        // Click outside to close
        document.addEventListener('click', (e) => {
            // Algunos controles actualizan el carrito y reconstruyen su contenido
            // antes de que el evento llegue al documento. composedPath conserva
            // la ruta original y evita interpretar ese clic interno como externo.
            const eventPath = typeof e.composedPath === 'function' ? e.composedPath() : [];
            const clickedInsideSidebar = eventPath.includes(this.sidebar) || this.sidebar.contains(e.target);
            const clickedCartButton = e.target instanceof Element && e.target.closest('.cart-btn');
            // El clic de agregar abre el panel dentro del mismo ciclo; no debe cerrarlo luego.
            const addControls = '.product-card__cart-btn, .carousel-card__cart-btn, [data-detail-add], [data-offer-product], #comboPanelAddBtn, #selectorAddToCartBtn, #addToCartBtn';
            const clickedAddControl = eventPath.some(node =>
                node instanceof Element && node.matches(addControls)
            );
            if (this.sidebar.classList.contains('open') && !clickedInsideSidebar && !clickedCartButton && !clickedAddControl) {
                this.closeCart();
            }
        });

        // Escape key to close
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.sidebar.classList.contains('open')) {
                this.closeCart();
            }
        });
    }

    openCart() {
        if (this.sidebar) {
            this.sidebar.classList.add('open');
            document.body.classList.add('cart-open');
            document.body.style.overflow = 'hidden';
            
            // Refresh icons
            if (typeof lucide !== 'undefined') {
                setTimeout(() => lucide.createIcons(), 100);
            }
        }
    }

    closeCart() {
        if (this.sidebar) {
            this.sidebar.classList.remove('open');
            document.body.classList.remove('cart-open');
            document.body.style.overflow = document.body.classList.contains('combo-overlay-open') ? 'hidden' : '';
        }
    }

    toggleCart() {
        if (this.sidebar.classList.contains('open')) {
            this.closeCart();
        } else {
            this.openCart();
        }
    }

    // ================================================
    // UI Updates
    // ================================================
    updateCartCount() {
        const count = this.getItemCount();
        document.querySelectorAll('.cart-count').forEach(el => {
            el.textContent = count;
            el.style.display = count > 0 ? 'flex' : 'none';
        });
    }

    updateCartDisplay() {
        const itemsContainer = document.getElementById('cartItemsContainer');
        const summary = document.getElementById('cartSummary');
        const emptyMsg = this.sidebar.querySelector('.cart-empty');
        
        if (!itemsContainer) return;

        const hasItems = this.cart.items.length > 0 || this.cart.combos.length > 0;

        // Show/hide empty message
        if (emptyMsg) {
            emptyMsg.style.display = hasItems ? 'none' : 'flex';
        }
        
        // Show/hide summary
        if (summary) {
            summary.style.display = hasItems ? 'block' : 'none';
        }

        // Clear and rebuild items
        itemsContainer.innerHTML = '';

        if (!hasItems) {
            itemsContainer.innerHTML = `
                <div class="cart-empty">
                    <i data-lucide="shopping-cart"></i>
                    <p>Tu carrito está vacío</p>
                    <p style="font-size: 0.8rem; margin-top: 10px;">Agrega productos para comenzar</p>
                </div>
            `;
        } else {
            // Grupo 1: productos individuales añadidos al carrito
            if (this.cart.items.length > 0) {
                const productsSection = document.createElement('section');
                productsSection.className = 'cart-section cart-section--products';
                productsSection.innerHTML = '<h4 class="cart-section__title">Productos añadidos</h4>';
                this.cart.items.forEach(item => {
                    productsSection.appendChild(this.createCartItemHTML(item));
                });
                itemsContainer.appendChild(productsSection);
            }

            // Grupo 2: combos personalizados, separados y con miniaturas
            if (this.cart.combos.length > 0) {
                const combosSection = document.createElement('section');
                combosSection.className = 'cart-section cart-section--combos';
                combosSection.innerHTML = '<h4 class="cart-section__title">Combos personalizados</h4>';
                this.cart.combos.forEach(combo => {
                    combosSection.appendChild(this.createComboItemHTML(combo));
                });
                itemsContainer.appendChild(combosSection);
            }
        }

        // Update summary
        this.updateSummary();

        // Refresh icons
        if (typeof lucide !== 'undefined') {
            setTimeout(() => lucide.createIcons(), 50);
        }
    }

    createCartItemHTML(item) {
        const div = document.createElement('div');
        div.className = 'cart-item';
        div.innerHTML = `
            <img src="${item.image}" alt="${item.name}" class="cart-item__image" onerror="this.src='https://via.placeholder.com/60?text=Producto'">
            <div class="cart-item__info">
                <h4 class="cart-item__name">${item.name}</h4>
                ${item.variantName ? '<p class="cart-item__variant">Presentación: ' + item.variantName + '</p>' : ''}
                ${item.needsVariantSelection ? '<p class="cart-item__variant cart-item__variant--warning">Este producto ahora tiene presentaciones. Elimínalo y vuelve a elegir una desde su ficha.</p>' : ''}
                ${item.variantDbId && item.available === false ? '<p class="cart-item__variant cart-item__variant--warning">Esta presentación está agotada o no tiene existencias suficientes.</p>' : ''}
                <p class="cart-item__price">USD ${Number(item.price || 0).toFixed(2)}${item.variantName ? ' / presentación' : ' / '+item.unit}${!item.variantName && Number(item.unitsPerSale||1)>1 ? ' · '+Number(item.unitsPerSale)+' unidades por '+item.unit : ''}${item.priceCup != null ? `<span class=\"cart-item__cup-price\">CUP ${Number(item.priceCup).toFixed(2)}</span>` : ''}</p>
                <div class="cart-item__quantity">
                    <button type="button" class="qty-btn qty-minus" data-id="${item.id}" aria-label="Disminuir cantidad de ${item.name}">−</button>
                    <span class="qty-value" aria-live="polite">${item.quantity}</span>
                    <button type="button" class="qty-btn qty-plus" data-id="${item.id}" aria-label="Aumentar cantidad de ${item.name}">+</button>
                </div>
            </div>
            <button type="button" class="cart-item__remove" data-id="${item.id}" aria-label="Eliminar ${item.name}" title="Eliminar producto">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"/></svg>
            </button>
        `;

        // Event listeners
        div.querySelector('.qty-minus').addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.updateItemQuantity(item.id, item.quantity - 1);
        });

        div.querySelector('.qty-plus').addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.updateItemQuantity(item.id, item.quantity + 1);
        });

        div.querySelector('.cart-item__remove').addEventListener('click', () => {
            this.removeItem(item.id);
        });

        return div;
    }

    createComboItemHTML(combo) {
        const div = document.createElement('div');
        div.className = 'cart-item cart-combo';

        const comboItems = Array.isArray(combo.items) ? combo.items : [];
        const itemsList = comboItems.map(item =>
            `${item.name} x${item.quantity}`
        ).join(', ');

        const thumbnails = comboItems.map(item => `
            <div class="cart-combo__product" title="${item.name} · cantidad ${item.quantity}">
                <a class="cart-combo__product-link" href="#catalogo" data-product-id="${item.id}" aria-label="Ver ${item.name} en el catálogo">
                    <img class="cart-combo__product-image" src="${item.image || ''}" alt="${item.name}" loading="lazy" onerror="this.style.visibility='hidden'">
                    <span class="cart-combo__product-name">${item.name}</span>
                </a>
                <span class="cart-combo__product-quantity">x${item.quantity}</span>
                <button type="button" class="cart-combo__product-remove" data-product-id="${item.id}" aria-label="Eliminar ${item.name} del combo" title="Eliminar producto">
                    <i data-lucide="x"></i>
                </button>
            </div>
        `).join('');

        div.innerHTML = `
            <div class="cart-item__info cart-combo__info">
                <h4 class="cart-item__name">${combo.name}</h4>
                <div class="cart-combo__products">${thumbnails || '<span class="cart-item__combo-items">Combo personalizado</span>'}</div>
                <p class="cart-item__price">USD ${this.getComboTotal(combo).toFixed(2)}</p>
            </div>
            <button class="cart-item__remove combo-remove" data-combo-id="${combo.id}" aria-label="Eliminar combo">
                <i data-lucide="trash-2"></i>
                <span>Eliminar</span>
            </button>
        `;

        div.querySelector('.combo-remove').addEventListener('click', () => {
            this.removeCombo(combo.id);
        });

        // La papelera elimina únicamente ese producto del combo.
        div.querySelectorAll('.cart-combo__product-remove').forEach(button => {
            button.addEventListener('click', event => {
                event.preventDefault();
                event.stopPropagation();
                this.removeComboItem(combo.id, button.dataset.productId);
            });
        });

        // Al seleccionar un producto del combo, cerrar el carrito y llevar al producto en el catálogo.
        div.querySelectorAll('.cart-combo__product-link').forEach(link => {
            link.addEventListener('click', event => {
                event.preventDefault();
                const productId = link.dataset.productId;
                this.closeCart();
                window.location.hash = 'catalogo';
                window.requestAnimationFrame(() => {
                    const card = document.querySelector(`.product-card[data-id="${CSS.escape(String(productId))}"]`);
                    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
            });
        });

        return div;
    }

    updateSummary() {
        const subtotal = this.getSubtotal();
        const discount = this.getDiscount();
        const delivery = this.getDeliveryFee();
        const serviceFee = this.getServiceFee();
        const total = this.getTotal();

        const subtotalEl = document.getElementById('cartSubtotal');
        const discountEl = document.getElementById('cartDiscount');
        const discountRow = document.getElementById('cartDiscountRow');
        const deliveryEl = document.getElementById('cartDelivery');
        const serviceFeeEl = document.getElementById('cartServiceFee');
        const totalEl = document.getElementById('cartTotal');

        if (subtotalEl) subtotalEl.textContent = `USD ${subtotal.toFixed(2)}`;
        if (discountEl) discountEl.textContent = `-USD ${discount.toFixed(2)}`;
        if (discountRow) discountRow.style.display = discount > 0 ? 'flex' : 'none';
        if (deliveryEl) deliveryEl.textContent = delivery === 0 ? 'Gratis' : `USD ${delivery.toFixed(2)}`;
        if (serviceFeeEl) serviceFeeEl.textContent = `USD ${serviceFee.toFixed(2)}`;
        if (totalEl) totalEl.textContent = `USD ${total.toFixed(2)}`;
    }

    // ================================================
    // Notifications
    // ================================================
    showNotification(message, type = 'success') {
        // Remove existing notification
        const existing = document.querySelector('.mv-notification');
        if (existing) existing.remove();

        const notification = document.createElement('div');
        notification.className = 'mv-notification';
        
        // Set icon and color based on type
        let icon = '✅';
        let bgColor = '#10B981';
        
        if (type === 'error') {
            icon = '❌';
            bgColor = '#EF4444';
        } else if (type === 'info') {
            icon = 'ℹ️';
            bgColor = '#3B82F6';
        }
        
        notification.innerHTML = `<span>${icon} ${message}</span>`;
        
        // Add styles
        notification.style.cssText = `
            position: fixed;
            bottom: 100px;
            right: 20px;
            background: ${bgColor};
            color: white;
            padding: 16px 24px;
            border-radius: 12px;
            font-weight: 500;
            z-index: 100000;
            animation: slideInRight 0.3s ease;
            box-shadow: 0 4px 20px rgba(0,0,0,0.2);
        `;
        
        document.body.appendChild(notification);
        
        setTimeout(() => {
            notification.style.animation = 'slideOutRight 0.3s ease forwards';
            setTimeout(() => notification.remove(), 300);
        }, 2000);
    }

    // ================================================
    // WhatsApp Integration
    // ================================================
    generateWhatsAppMessage(customerInfo = {}) {
        let message = `Hola, quiero realizar un pedido en MV Bichota.\n\n`;
        message += `*PEDIDO:*\n`;
        if (customerInfo.orderNumber) message += `Número de pedido: #${customerInfo.orderNumber}\n`;
        if (Array.isArray(customerInfo.validatedItems)) {
            message += `\n*Artículos validados por Supabase:*\n`;
            customerInfo.validatedItems.forEach(item => {
                if (item.item_type === 'combo') {
                    message += `\n📦 ${item.product_name}:\n`;
                    return;
                }
                const prefix = item.item_type === 'combo_item' ? '  - ' : '- ';
                const quantity = item.variant_name
                    ? (Number(item.quantity || 0) + ' × ' + item.variant_name)
                    : mvFormatQuantityUnit(item.quantity, item.unit);
                const lineTotal = Number(item.line_total || 0).toFixed(2);
                message += `${prefix}${item.product_name}: ${quantity} (${lineTotal})\n`;
            });
        } else {
            if (this.cart.items.length > 0) {
                message += `\n*Productos:*\n`;
                this.cart.items.forEach(item => {
                    const quantity = item.variantName ? (Number(item.quantity || 0) + ' × ' + item.variantName) : mvFormatQuantityUnit(item.quantity, item.unit);
                    message += `- ${item.name}: ${quantity} (${(item.price * item.quantity).toFixed(2)})\n`;
                });
            }
            if (this.cart.combos.length > 0) {
                message += `\n*Combos:*\n`;
                this.cart.combos.forEach(combo => {
                    message += `\n📦 ${combo.name}:\n`;
                    combo.items.forEach(item => { message += `  - ${item.name}: ${mvFormatQuantityUnit(item.quantity, item.unit)}\n`; });
                    message += `  Total del combo: $${this.getComboTotal(combo).toFixed(2)}\n`;
                });
            }
        }
        message += `\n*RESUMEN:*\n`;
        message += `Subtotal: $${Number(customerInfo.subtotal ?? this.getSubtotal()).toFixed(2)}\n`;
        const discount = Number(customerInfo.discount ?? this.getDiscount());
        if (discount > 0) message += `Descuento de ofertas: -$${discount.toFixed(2)}\n`;
        const deliveryFee = Number(customerInfo.deliveryFee ?? this.getDeliveryFee());
        message += `Entrega: ${deliveryFee === 0 ? 'Gratis' : '$' + deliveryFee.toFixed(2)}\n`;
        const serviceFee = Number(customerInfo.serviceFee ?? this.getServiceFee());
        message += `Cargo por servicio: $${serviceFee.toFixed(2)}\n`;
        message += `*TOTAL: $${Number(customerInfo.total ?? this.getTotal()).toFixed(2)}*\n`;
        if (customerInfo.name) {
            message += `\n*CLIENTE:*\n`;
            message += `Nombre: ${customerInfo.name}\n`;
            message += `WhatsApp: ${customerInfo.phone}\n`;
            if (customerInfo.recipientName) message += `\n*PERSONA QUE RECIBE:*\nNombre y apellido: ${customerInfo.recipientName}\nTeléfono: ${customerInfo.recipientPhone}\n`;
            message += `Municipio: ${customerInfo.municipality}\n`;
            message += `Dirección: ${customerInfo.address}\n`;
            if (customerInfo.reference) message += `Referencia: ${customerInfo.reference}\n`;
            message += `Método de pago: ${customerInfo.paymentMethod}\n`;
            if (customerInfo.comments) message += `Comentarios: ${customerInfo.comments}\n`;
            if (customerInfo.deliveryDate) message += `Fecha de entrega: ${customerInfo.deliveryDate}\n`;
            if (customerInfo.deliveryTime) message += `Horario preferido: ${customerInfo.deliveryTime}\n`;
        }
        return message;
    }
    sendToWhatsApp(customerInfo = {}) {
        const message = this.generateWhatsAppMessage(customerInfo);
        const encodedMessage = encodeURIComponent(message);
        const whatsappUrl = `https://wa.me/5354658602?text=${encodedMessage}`;
        
        window.open(whatsappUrl, '_blank');
    }
}

// ================================================
// Initialize cart when DOM is ready
// ================================================
function initializeMVCart() {
    const comboThumbStyles = document.createElement('style');
    comboThumbStyles.textContent = "\n/* Miniaturas de productos dentro de combos del carrito */\n.cart-combo__product { position: relative; }\n.cart-combo__product-link { display: flex; flex-direction: column; align-items: center; color: inherit; text-decoration: none; cursor: pointer; }\n.cart-combo__product-link:focus-visible { outline: 2px solid #8f0000; outline-offset: 3px; border-radius: 8px; }\n.cart-combo__product-remove { position: absolute; top: 4px; right: 4px; z-index: 2; display: flex; align-items: center; justify-content: center; width: 25px; height: 25px; padding: 0; border: 0; border-radius: 50%; background: #8f0000; color: #fff; box-shadow: 0 2px 7px rgba(0,0,0,.22); cursor: pointer; }\n.cart-combo__product-remove:hover { background: #6f0000; }\n.cart-combo__product-remove svg { width: 14px; height: 14px; stroke: currentColor; }\n";
    comboThumbStyles.textContent += "\n.cart-continue-shopping { display:flex; align-items:center; justify-content:center; gap:9px; width:100%; max-width:100%; box-sizing:border-box; margin:8px 0; padding:12px 16px; border:1px solid #8f0000; border-radius:10px; background:#fff; color:#8f0000; font-weight:700; cursor:pointer; }\n.cart-continue-shopping:hover { background:#fff5f5; }\n.cart-continue-shopping svg { width:18px; height:18px; }\n";
    document.head.appendChild(comboThumbStyles);

    if (window.mvCart) return;
    mvCart = new MVCart();
    window.mvCart = mvCart;
    
    // Add animation keyframes
    const style = document.createElement('style');
    style.textContent = `
        @keyframes slideInRight {
            from { opacity: 0; transform: translateX(100px); }
            to { opacity: 1; transform: translateX(0); }
        }
        @keyframes slideOutRight {
            from { opacity: 1; transform: translateX(0); }
            to { opacity: 0; transform: translateX(100px); }
        }
    `;
    document.head.appendChild(style);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeMVCart, { once: true });
} else {
    initializeMVCart();
}
