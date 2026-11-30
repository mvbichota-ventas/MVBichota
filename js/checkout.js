/**
 * MV Bichota - Checkout System
 */

class Checkout {
    constructor() {
        this.selectedPaymentMethod = null;
        this.paymentMethods = [];
        
        this.init();
    }

    async init() {
        // Render immediately from the cart already restored by cart.js.
        this.bindCartUpdates();
        this.renderOrderSummary();

        // Load payment methods without delaying the first invoice render.
        await this.loadPaymentMethods();

        // Initialize payment methods UI and form.
        this.initPaymentMethods();
        this.initForm();
        this.updateTotals();

        if (typeof lucide !== 'undefined') {
            lucide.createIcons();
        }
    }

    syncCartFromStorage() {
        // Ensure the checkout uses the same persisted cart as the storefront.
        // This also recovers products when the in-memory instance is empty/stale.
        let cart = window.mvCart;
        if (!cart && typeof MVCart === 'function') {
            cart = new MVCart();
            window.mvCart = cart;
        }
        if (!cart) return null;

        try {
            const raw = localStorage.getItem('mvbichota_cart');
            if (raw) {
                const saved = JSON.parse(raw);
                const savedItems = Array.isArray(saved?.items) ? saved.items : [];
                const savedCombos = Array.isArray(saved?.combos) ? saved.combos : [];
                const currentItems = Array.isArray(cart.cart?.items) ? cart.cart.items : [];
                const currentCombos = Array.isArray(cart.cart?.combos) ? cart.cart.combos : [];

                // Restore from persistent storage when the checkout instance has no
                // products, without replacing a non-empty live cart.
                if ((!currentItems.length && !currentCombos.length) &&
                    (savedItems.length || savedCombos.length)) {
                    cart.cart = { ...saved, items: savedItems, combos: savedCombos };
                }
            }
        } catch (error) {
            console.error('[MV Bichota] No se pudo recuperar el carrito guardado:', error);
        }

        if (!cart.cart || typeof cart.cart !== 'object') cart.cart = { items: [], combos: [] };
        if (!Array.isArray(cart.cart.items)) cart.cart.items = [];
        if (!Array.isArray(cart.cart.combos)) cart.cart.combos = [];
        return cart;
    }

    bindCartUpdates() {
        // Updates made from the cart drawer must be reflected in the invoice.
        window.addEventListener('mvbichota:cart-updated', () => {
            this.renderOrderSummary();
        });

        // Also refresh when returning to this tab or restoring the page from cache.
        window.addEventListener('pageshow', () => {
            this.renderOrderSummary();
        });

        window.addEventListener('storage', (event) => {
            if (event.key === 'mvbichota_cart') {
                if (window.mvCart && typeof window.mvCart.loadCart === 'function') {
                    window.mvCart.cart = window.mvCart.loadCart();
                }
                this.renderOrderSummary();
            }
        });
    }

    async loadPaymentMethods() {
        try {
            const response = await fetch('data/products.json?v=20261129-recipient-payment1');
            const data = await response.json();
            this.paymentMethods = data.paymentMethods.filter(m => m.active);
        } catch (error) {
            console.error('Error loading payment methods:', error);
            this.paymentMethods = [
                { id: 'zelle', name: 'Zelle', instructions: 'Envía el pago a través de Zelle.', surchargePercent: 0 },
                { id: 'efectivo_usd', name: 'Efectivo en USD', instructions: 'Pago en efectivo en USD al momento de la entrega.', surchargePercent: 0 },
                { id: 'tarjeta_clasica', name: 'Tarjeta clásica', instructions: 'La forma de pago se confirmará al coordinar el pedido por WhatsApp.', surchargePercent: 0 },            ];
        }
    }

    renderOrderSummary() {
        const cart = this.syncCartFromStorage();
        const itemsContainer = document.getElementById('orderItems');
        if (!itemsContainer) return;

        itemsContainer.innerHTML = '';
        if (!cart) {
            itemsContainer.innerHTML = '<p class="order-summary__empty">No se pudo cargar el carrito. Vuelve a la tienda e inténtalo de nuevo.</p>';
            return;
        }

        // Render individual items
        cart.cart.items.forEach(item => {
            const itemEl = document.createElement('div');
            itemEl.className = 'order-item';
            itemEl.innerHTML = `
                <img src="${item.image}" alt="${item.name}" class="order-item__image">
                <div class="order-item__info">
                    <h4 class="order-item__name">${item.name}</h4>
                    <p class="order-item__quantity">Cantidad: ${item.quantity}</p>
                </div>
                <span class="order-item__price">$${(item.price * item.quantity).toFixed(2)}</span>
            `;
            itemsContainer.appendChild(itemEl);
        });

        // Render personalized combos with every selected component visible.
        (cart.cart.combos || []).forEach(combo => {
            const comboEl = document.createElement('div');
            comboEl.className = 'order-item order-item--combo';

            const components = Array.isArray(combo.items) ? combo.items : [];
            const firstImage = components.find(item => item.image || item.image_url)?.image || components.find(item => item.image_url)?.image_url || '';
            const thumb = document.createElement('div');
            thumb.className = 'order-item__combo-thumb';
            if (firstImage) {
                const image = document.createElement('img');
                image.className = 'order-item__image';
                image.src = firstImage;
                image.alt = combo.name || 'Combo personalizado';
                image.loading = 'lazy';
                image.onerror = () => { image.remove(); thumb.textContent = 'Combo'; };
                thumb.appendChild(image);
            } else {
                thumb.textContent = 'Combo';
            }

            const info = document.createElement('div');
            info.className = 'order-item__info order-item__info--combo';
            const heading = document.createElement('h4');
            heading.className = 'order-item__name';
            heading.textContent = combo.name || 'Combo personalizado';
            info.appendChild(heading);

            const list = document.createElement('ul');
            list.className = 'order-item__combo-list';
            components.forEach(component => {
                const entry = document.createElement('li');
                const label = document.createElement('span');
                label.textContent = component.name || 'Producto';
                const quantity = document.createElement('strong');
                quantity.textContent = '× ' + Math.max(1, Number(component.quantity) || 1);
                entry.append(label, quantity);
                list.appendChild(entry);
            });
            if (!components.length) {
                const empty = document.createElement('p');
                empty.className = 'order-item__combo-items';
                empty.textContent = 'No hay productos detallados en este combo.';
                info.appendChild(empty);
            } else {
                info.appendChild(list);
            }

            const price = document.createElement('span');
            price.className = 'order-item__price';
            price.textContent = '$' + (Number(combo.total) || 0).toFixed(2);
            comboEl.append(thumb, info, price);
            itemsContainer.appendChild(comboEl);
        });

        this.updateTotals();
    }

    updateTotals() {
        const cart = this.syncCartFromStorage();
        if (!cart) return;

        const subtotal = cart.getSubtotal();
        const discount = cart.getDiscount();
        const delivery = cart.getDeliveryFee();
        const surcharge = cart.getSurcharge(this.selectedPaymentMethod);
        const total = cart.getTotal(this.selectedPaymentMethod);

        document.getElementById('summarySubtotal').textContent = `$${subtotal.toFixed(2)}`;
        
        // Discount
        const discountRow = document.getElementById('summaryDiscountRow');
        if (discount > 0) {
            discountRow.style.display = 'flex';
            document.getElementById('summaryDiscount').textContent = `-$${discount.toFixed(2)}`;
        } else {
            discountRow.style.display = 'none';
        }
        
        // Delivery
        document.getElementById('summaryDelivery').textContent = delivery === 0 ? 'Gratis' : `$${delivery.toFixed(2)}`;
        
        // Surcharge
        const surchargeRow = document.getElementById('summarySurchargeRow');
        const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
        if (surcharge > 0 && method) {
            surchargeRow.style.display = 'flex';
            document.getElementById('surchargePercent').textContent = method.surchargePercent;
            document.getElementById('summarySurcharge').textContent = `$${surcharge.toFixed(2)}`;
        } else {
            surchargeRow.style.display = 'none';
        }
        
        // Total
        document.getElementById('summaryTotal').textContent = `$${total.toFixed(2)}`;
    }

    initPaymentMethods() {
        const container = document.getElementById('paymentMethods');
        if (!container) return;

        container.innerHTML = this.paymentMethods.map(method => `
            <div class="payment-method" data-id="${method.id}">
                <div class="payment-method__radio"></div>
                <div class="payment-method__icon">
                    <i data-lucide="${method.id === 'zelle' ? 'smartphone' : method.id.startsWith('efectivo') ? 'banknote' : method.id === 'tarjeta_clasica' ? 'credit-card' : 'building-2'}"></i>
                </div>
                <div class="payment-method__info">
                    <h4 class="payment-method__name">${method.name}</h4>
                    ${method.surchargePercent > 0 ? `<p class="payment-method__surcharge">+${method.surchargePercent}% de recargo</p>` : ''}
                </div>
            </div>
        `).join('');

        // Add click handlers
        container.querySelectorAll('.payment-method').forEach(el => {
            el.addEventListener('click', () => {
                container.querySelectorAll('.payment-method').forEach(m => m.classList.remove('selected'));
                el.classList.add('selected');
                
                this.selectedPaymentMethod = el.dataset.id;
                
                // Show instructions
                const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
                const instructionsEl = document.getElementById('paymentInstructions');
                const instructionsText = document.getElementById('paymentInstructionsText');
                
                if (method && method.instructions) {
                    instructionsEl.style.display = 'block';
                    instructionsText.textContent = method.instructions;
                } else {
                    instructionsEl.style.display = 'none';
                }
                
                this.updateTotals();
                
                if (typeof lucide !== 'undefined') {
                    lucide.createIcons();
                }
            });
        });

        // Select first method by default
        if (this.paymentMethods.length > 0) {
            container.querySelector('.payment-method').click();
        }
    }

    initForm() {
        const form = document.getElementById('checkoutForm');
        if (!form) return;

        // Set minimum date to today
        const dateInput = document.getElementById('deliveryDate');
        if (dateInput) {
            const today = new Date().toISOString().split('T')[0];
            dateInput.min = today;
        }

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            this.submitOrder();
        });
    }

    async submitOrder() {
        const form=document.getElementById('checkoutForm');
        if(!form.checkValidity()){form.reportValidity();return;}
        if(!window.mvCart||(!window.mvCart.cart.items.length&&!window.mvCart.cart.combos.length)){alert('Tu carrito está vacío.');return;}
        const button=document.getElementById('submitOrder');if(button?.disabled)return;
        const waWindow=window.open('about:blank','_blank');
        if(waWindow){try{waWindow.document.write('<p style="font-family:Arial;padding:24px">Guardando tu pedido…</p>')}catch(_){}}
        if(button){button.disabled=true;button.dataset.originalText=button.textContent;button.textContent='Guardando pedido…';}
        let cart=null,customerInfo=null;
        try{
            const fd=new FormData(form);cart=window.mvCart;
            customerInfo={name:String(fd.get('name')||'').trim(),phone:String(fd.get('phone')||'').trim(),
                recipientName:String(fd.get('recipientName')||'').trim(),recipientPhone:String(fd.get('recipientPhone')||'').trim(),
                municipality:String(fd.get('municipality')||'').trim(),address:String(fd.get('address')||'').trim(),
                reference:String(fd.get('reference')||'').trim(),
                paymentMethod:this.paymentMethods.find(m=>m.id===this.selectedPaymentMethod)?.name||this.selectedPaymentMethod||'No especificado',
                comments:String(fd.get('comments')||'').trim(),deliveryDate:String(fd.get('deliveryDate')||''),deliveryTime:String(fd.get('deliveryTime')||'')};
            if(typeof window.MV_getSupabaseClient!=='function')throw new Error('No está disponible la conexión con Supabase.');
            const sb=window.MV_getSupabaseClient(),subtotal=cart.getSubtotal(),total=cart.getTotal(this.selectedPaymentMethod);
            customerInfo.subtotal=subtotal;customerInfo.total=total;customerInfo.discount=cart.getDiscount();customerInfo.deliveryFee=cart.getDeliveryFee();
            const notes=['Persona que recibe: '+customerInfo.recipientName,'Teléfono de quien recibe: '+customerInfo.recipientPhone,
                'Municipio: '+customerInfo.municipality,'Referencia: '+(customerInfo.reference||'No indicada'),
                'Método de pago: '+customerInfo.paymentMethod,'Fecha de entrega: '+customerInfo.deliveryDate,
                'Horario: '+(customerInfo.deliveryTime||'No especificado'),'Entrega: '+(cart.getDeliveryFee()===0?'Gratis':'$'+cart.getDeliveryFee().toFixed(2)),
                'Descuento: $'+cart.getDiscount().toFixed(2),'Recargo de pago: $'+cart.getSurcharge(this.selectedPaymentMethod).toFixed(2),
                'Comentarios: '+(customerInfo.comments||'Ninguno')].join('\n');
            const orderItems=cart.cart.items.map(item=>({product_id:String(item.id??''),product_name:String(item.name||'Producto'),
                product_image:item.image||null,quantity:Math.max(1,Number(item.quantity)||1),unit_price:Number(item.price)||0,
                line_total:(Number(item.price)||0)*(Number(item.quantity)||1),item_type:'product'}));
            cart.cart.combos.forEach(combo=>{
                orderItems.push({product_id:String(combo.id||''),product_name:String(combo.name||'Combo personalizado'),product_image:null,
                    quantity:1,unit_price:Number(combo.total)||0,line_total:Number(combo.total)||0,item_type:'combo'});
                (combo.items||[]).forEach(component=>orderItems.push({product_id:String(component.id||''),
                    product_name:'↳ '+String(component.name||'Artículo del combo'),product_image:component.image||component.image_url||null,
                    quantity:Math.max(1,Number(component.quantity)||1),unit_price:0,line_total:0,item_type:'combo_item'}));
            });
            const {data,error}=await sb.rpc('create_public_order',{p_order:{customer_name:customerInfo.name,phone:customerInfo.phone,
                address:customerInfo.address,notes,subtotal,total},p_items:orderItems});
            if(error){console.error('[MV Bichota][Supabase RPC create_public_order]',{message:error.message,details:error.details,hint:error.hint,code:error.code,status:error.status});throw error;}
            const result=Array.isArray(data)?data[0]:data;
            if(!result?.success||!result?.order_number)throw new Error('Supabase respondió sin success=true y order_number. Respuesta: '+JSON.stringify(data));
            customerInfo.orderNumber=result.order_number;
            const url='https://wa.me/5354658602?text='+encodeURIComponent(cart.generateWhatsAppMessage(customerInfo));
            if(waWindow&&!waWindow.closed)waWindow.location.href=url;else window.open(url,'_blank');
            this.showConfirmation(result.order_number);cart.clearCart();form.reset();
        }catch(error){
            console.error('[MV Bichota] Falló el registro del pedido en Supabase:',{
                message:error?.message,code:error?.code,status:error?.status,
                details:error?.details,hint:error?.hint,name:error?.name,error
            });
            const code=String(error?.code||'').toUpperCase();
            const status=Number(error?.status||error?.statusCode||0);
            let reason='No se pudo guardar el pedido en el sistema.';
            if(/Failed to fetch|NetworkError|Load failed|fetch/i.test(String(error?.message||''))||!navigator.onLine){
                reason='No se pudo establecer conexión con el servidor. Comprueba tu conexión a Internet.';
            }else if(/JWT|API key|apikey|unauthorized|invalid.*key/i.test(String(error?.message||''))||status===401){
                reason='La configuración pública de conexión necesita revisión.';
            }else if(status===403||code==='42501'||/permission denied|row-level security| RLS/i.test(String(error?.message||''))){
                reason='El sistema rechazó el registro por permisos de seguridad. El administrador debe revisar Supabase.';
            }else if(status===404||code==='PGRST205'||code==='42P01'||/does not exist|could not find the function|schema cache/i.test(String(error?.message||''))){
                reason='No se encontró la función o tabla necesaria para registrar el pedido.';
            }else if(code.startsWith('22')||code==='23502'||code==='23514'||/invalid input|violates|not-null|check constraint/i.test(String(error?.message||''))){
                reason='Hay datos del pedido que la base de datos no acepta. Revisa la información e inténtalo otra vez.';
            }else if(/timeout|timed out|aborted/i.test(String(error?.message||''))){
                reason='La operación tardó demasiado. No vuelvas a enviar el pedido hasta confirmar si quedó registrado.';
            }
            // Fallback: permitir que el cliente envíe los datos por WhatsApp sin afirmar que
            // el pedido quedó guardado. El carrito se conserva para evitar pérdida de datos.
            const fallbackMessage=cart.generateWhatsAppMessage(customerInfo)+
                '\n\n*AVISO: REGISTRO AUTOMÁTICO PENDIENTE*\n'+
                'La tienda no pudo confirmar el registro automático. Este mensaje permite enviar los datos para revisión manual; todavía no tienes un número de pedido confirmado.';
            const fallbackUrl='https://wa.me/5354658602?text='+encodeURIComponent(fallbackMessage);
            let whatsappOpened=false;
            try{
                if(waWindow&&!waWindow.closed){waWindow.location.href=fallbackUrl;whatsappOpened=true;}
                else{const opened=window.open(fallbackUrl,'_blank');whatsappOpened=!!opened;}
            }catch(openError){console.error('[MV Bichota] No se pudo abrir WhatsApp:',openError);}
            alert('No se pudo confirmar el registro automático. Tu carrito se ha conservado.\\n\\n'+reason+
                (whatsappOpened?'\n\nAbrimos WhatsApp como alternativa para enviar los datos y que puedan revisarlos manualmente.':'\n\nNo se pudo abrir WhatsApp automáticamente. Puedes volver a intentarlo; tu carrito sigue guardado.'));
        }finally{if(button){button.disabled=false;button.textContent=button.dataset.originalText||'Enviar Pedido por WhatsApp';}}
    }
    showConfirmation(orderNumber){
        const modal=document.createElement('div');modal.className='checkout-confirmation';
        modal.innerHTML=`<div class="checkout-confirmation__content"><div class="confirmation-icon">✓</div><h2>¡Pedido registrado!</h2>
            <p>Tu número de pedido es <strong>#${orderNumber}</strong>.</p><p>Se abrió WhatsApp para que puedas enviar los detalles y confirmar tu pedido.</p>
            <p class="confirmation-note">El registro se completó. El envío del mensaje depende de que lo confirmes en WhatsApp.</p>
            <a href="index.html" class="btn btn-primary">Volver a la Tienda</a></div>`;
        document.body.appendChild(modal);const style=document.createElement('style');
        style.textContent=`.checkout-confirmation{position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000}.checkout-confirmation__content{background:white;padding:40px;border-radius:20px;text-align:center;max-width:420px;margin:20px}.confirmation-icon{font-size:4rem;margin-bottom:20px;color:#16834a}.checkout-confirmation__content h2{font-family:var(--font-serif);font-size:1.5rem;margin-bottom:10px}.checkout-confirmation__content p{color:#666;margin-bottom:15px}.confirmation-note{font-size:.875rem;color:#999;margin-bottom:30px}`;
        document.head.appendChild(style);
    }
}

// Initialize checkout when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('.checkout')) {
        new Checkout();
    }
}); + (Number(combo.total) || 0).toFixed(2);
            comboEl.append(thumb, info, price);
            itemsContainer.appendChild(comboEl);
        });

        this.updateTotals();
    }

    updateTotals() {
        if (!window.mvCart) return;

        const subtotal = window.mvCart.getSubtotal();
        const discount = window.mvCart.getDiscount();
        const delivery = window.mvCart.getDeliveryFee();
        const surcharge = window.mvCart.getSurcharge(this.selectedPaymentMethod);
        const total = window.mvCart.getTotal(this.selectedPaymentMethod);

        document.getElementById('summarySubtotal').textContent = `$${subtotal.toFixed(2)}`;
        
        // Discount
        const discountRow = document.getElementById('summaryDiscountRow');
        if (discount > 0) {
            discountRow.style.display = 'flex';
            document.getElementById('summaryDiscount').textContent = `-$${discount.toFixed(2)}`;
        } else {
            discountRow.style.display = 'none';
        }
        
        // Delivery
        document.getElementById('summaryDelivery').textContent = delivery === 0 ? 'Gratis' : `$${delivery.toFixed(2)}`;
        
        // Surcharge
        const surchargeRow = document.getElementById('summarySurchargeRow');
        const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
        if (surcharge > 0 && method) {
            surchargeRow.style.display = 'flex';
            document.getElementById('surchargePercent').textContent = method.surchargePercent;
            document.getElementById('summarySurcharge').textContent = `$${surcharge.toFixed(2)}`;
        } else {
            surchargeRow.style.display = 'none';
        }
        
        // Total
        document.getElementById('summaryTotal').textContent = `$${total.toFixed(2)}`;
    }

    initPaymentMethods() {
        const container = document.getElementById('paymentMethods');
        if (!container) return;

        container.innerHTML = this.paymentMethods.map(method => `
            <div class="payment-method" data-id="${method.id}">
                <div class="payment-method__radio"></div>
                <div class="payment-method__icon">
                    <i data-lucide="${method.id === 'zelle' ? 'smartphone' : method.id.startsWith('efectivo') ? 'banknote' : method.id === 'tarjeta_clasica' ? 'credit-card' : 'building-2'}"></i>
                </div>
                <div class="payment-method__info">
                    <h4 class="payment-method__name">${method.name}</h4>
                    ${method.surchargePercent > 0 ? `<p class="payment-method__surcharge">+${method.surchargePercent}% de recargo</p>` : ''}
                </div>
            </div>
        `).join('');

        // Add click handlers
        container.querySelectorAll('.payment-method').forEach(el => {
            el.addEventListener('click', () => {
                container.querySelectorAll('.payment-method').forEach(m => m.classList.remove('selected'));
                el.classList.add('selected');
                
                this.selectedPaymentMethod = el.dataset.id;
                
                // Show instructions
                const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
                const instructionsEl = document.getElementById('paymentInstructions');
                const instructionsText = document.getElementById('paymentInstructionsText');
                
                if (method && method.instructions) {
                    instructionsEl.style.display = 'block';
                    instructionsText.textContent = method.instructions;
                } else {
                    instructionsEl.style.display = 'none';
                }
                
                this.updateTotals();
                
                if (typeof lucide !== 'undefined') {
                    lucide.createIcons();
                }
            });
        });

        // Select first method by default
        if (this.paymentMethods.length > 0) {
            container.querySelector('.payment-method').click();
        }
    }

    initForm() {
        const form = document.getElementById('checkoutForm');
        if (!form) return;

        // Set minimum date to today
        const dateInput = document.getElementById('deliveryDate');
        if (dateInput) {
            const today = new Date().toISOString().split('T')[0];
            dateInput.min = today;
        }

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            this.submitOrder();
        });
    }

    async submitOrder() {
        const form=document.getElementById('checkoutForm');
        if(!form.checkValidity()){form.reportValidity();return;}
        if(!window.mvCart||(!window.mvCart.cart.items.length&&!window.mvCart.cart.combos.length)){alert('Tu carrito está vacío.');return;}
        const button=document.getElementById('submitOrder');if(button?.disabled)return;
        const waWindow=window.open('about:blank','_blank');
        if(waWindow){try{waWindow.document.write('<p style="font-family:Arial;padding:24px">Guardando tu pedido…</p>')}catch(_){}}
        if(button){button.disabled=true;button.dataset.originalText=button.textContent;button.textContent='Guardando pedido…';}
        let cart=null,customerInfo=null;
        try{
            const fd=new FormData(form);cart=window.mvCart;
            customerInfo={name:String(fd.get('name')||'').trim(),phone:String(fd.get('phone')||'').trim(),
                recipientName:String(fd.get('recipientName')||'').trim(),recipientPhone:String(fd.get('recipientPhone')||'').trim(),
                municipality:String(fd.get('municipality')||'').trim(),address:String(fd.get('address')||'').trim(),
                reference:String(fd.get('reference')||'').trim(),
                paymentMethod:this.paymentMethods.find(m=>m.id===this.selectedPaymentMethod)?.name||this.selectedPaymentMethod||'No especificado',
                comments:String(fd.get('comments')||'').trim(),deliveryDate:String(fd.get('deliveryDate')||''),deliveryTime:String(fd.get('deliveryTime')||'')};
            if(typeof window.MV_getSupabaseClient!=='function')throw new Error('No está disponible la conexión con Supabase.');
            const sb=window.MV_getSupabaseClient(),subtotal=cart.getSubtotal(),total=cart.getTotal(this.selectedPaymentMethod);
            customerInfo.subtotal=subtotal;customerInfo.total=total;customerInfo.discount=cart.getDiscount();customerInfo.deliveryFee=cart.getDeliveryFee();
            const notes=['Persona que recibe: '+customerInfo.recipientName,'Teléfono de quien recibe: '+customerInfo.recipientPhone,
                'Municipio: '+customerInfo.municipality,'Referencia: '+(customerInfo.reference||'No indicada'),
                'Método de pago: '+customerInfo.paymentMethod,'Fecha de entrega: '+customerInfo.deliveryDate,
                'Horario: '+(customerInfo.deliveryTime||'No especificado'),'Entrega: '+(cart.getDeliveryFee()===0?'Gratis':'$'+cart.getDeliveryFee().toFixed(2)),
                'Descuento: $'+cart.getDiscount().toFixed(2),'Recargo de pago: $'+cart.getSurcharge(this.selectedPaymentMethod).toFixed(2),
                'Comentarios: '+(customerInfo.comments||'Ninguno')].join('\n');
            const orderItems=cart.cart.items.map(item=>({product_id:String(item.id??''),product_name:String(item.name||'Producto'),
                product_image:item.image||null,quantity:Math.max(1,Number(item.quantity)||1),unit_price:Number(item.price)||0,
                line_total:(Number(item.price)||0)*(Number(item.quantity)||1),item_type:'product'}));
            cart.cart.combos.forEach(combo=>{
                orderItems.push({product_id:String(combo.id||''),product_name:String(combo.name||'Combo personalizado'),product_image:null,
                    quantity:1,unit_price:Number(combo.total)||0,line_total:Number(combo.total)||0,item_type:'combo'});
                (combo.items||[]).forEach(component=>orderItems.push({product_id:String(component.id||''),
                    product_name:'↳ '+String(component.name||'Artículo del combo'),product_image:component.image||component.image_url||null,
                    quantity:Math.max(1,Number(component.quantity)||1),unit_price:0,line_total:0,item_type:'combo_item'}));
            });
            const {data,error}=await sb.rpc('create_public_order',{p_order:{customer_name:customerInfo.name,phone:customerInfo.phone,
                address:customerInfo.address,notes,subtotal,total},p_items:orderItems});
            if(error){console.error('[MV Bichota][Supabase RPC create_public_order]',{message:error.message,details:error.details,hint:error.hint,code:error.code,status:error.status});throw error;}
            const result=Array.isArray(data)?data[0]:data;
            if(!result?.success||!result?.order_number)throw new Error('Supabase respondió sin success=true y order_number. Respuesta: '+JSON.stringify(data));
            customerInfo.orderNumber=result.order_number;
            const url='https://wa.me/5354658602?text='+encodeURIComponent(cart.generateWhatsAppMessage(customerInfo));
            if(waWindow&&!waWindow.closed)waWindow.location.href=url;else window.open(url,'_blank');
            this.showConfirmation(result.order_number);cart.clearCart();form.reset();
        }catch(error){
            console.error('[MV Bichota] Falló el registro del pedido en Supabase:',{
                message:error?.message,code:error?.code,status:error?.status,
                details:error?.details,hint:error?.hint,name:error?.name,error
            });
            const code=String(error?.code||'').toUpperCase();
            const status=Number(error?.status||error?.statusCode||0);
            let reason='No se pudo guardar el pedido en el sistema.';
            if(/Failed to fetch|NetworkError|Load failed|fetch/i.test(String(error?.message||''))||!navigator.onLine){
                reason='No se pudo establecer conexión con el servidor. Comprueba tu conexión a Internet.';
            }else if(/JWT|API key|apikey|unauthorized|invalid.*key/i.test(String(error?.message||''))||status===401){
                reason='La configuración pública de conexión necesita revisión.';
            }else if(status===403||code==='42501'||/permission denied|row-level security| RLS/i.test(String(error?.message||''))){
                reason='El sistema rechazó el registro por permisos de seguridad. El administrador debe revisar Supabase.';
            }else if(status===404||code==='PGRST205'||code==='42P01'||/does not exist|could not find the function|schema cache/i.test(String(error?.message||''))){
                reason='No se encontró la función o tabla necesaria para registrar el pedido.';
            }else if(code.startsWith('22')||code==='23502'||code==='23514'||/invalid input|violates|not-null|check constraint/i.test(String(error?.message||''))){
                reason='Hay datos del pedido que la base de datos no acepta. Revisa la información e inténtalo otra vez.';
            }else if(/timeout|timed out|aborted/i.test(String(error?.message||''))){
                reason='La operación tardó demasiado. No vuelvas a enviar el pedido hasta confirmar si quedó registrado.';
            }
            // Fallback: permitir que el cliente envíe los datos por WhatsApp sin afirmar que
            // el pedido quedó guardado. El carrito se conserva para evitar pérdida de datos.
            const fallbackMessage=cart.generateWhatsAppMessage(customerInfo)+
                '\n\n*AVISO: REGISTRO AUTOMÁTICO PENDIENTE*\n'+
                'La tienda no pudo confirmar el registro automático. Este mensaje permite enviar los datos para revisión manual; todavía no tienes un número de pedido confirmado.';
            const fallbackUrl='https://wa.me/5354658602?text='+encodeURIComponent(fallbackMessage);
            let whatsappOpened=false;
            try{
                if(waWindow&&!waWindow.closed){waWindow.location.href=fallbackUrl;whatsappOpened=true;}
                else{const opened=window.open(fallbackUrl,'_blank');whatsappOpened=!!opened;}
            }catch(openError){console.error('[MV Bichota] No se pudo abrir WhatsApp:',openError);}
            alert('No se pudo confirmar el registro automático. Tu carrito se ha conservado.\\n\\n'+reason+
                (whatsappOpened?'\n\nAbrimos WhatsApp como alternativa para enviar los datos y que puedan revisarlos manualmente.':'\n\nNo se pudo abrir WhatsApp automáticamente. Puedes volver a intentarlo; tu carrito sigue guardado.'));
        }finally{if(button){button.disabled=false;button.textContent=button.dataset.originalText||'Enviar Pedido por WhatsApp';}}
    }
    showConfirmation(orderNumber){
        const modal=document.createElement('div');modal.className='checkout-confirmation';
        modal.innerHTML=`<div class="checkout-confirmation__content"><div class="confirmation-icon">✓</div><h2>¡Pedido registrado!</h2>
            <p>Tu número de pedido es <strong>#${orderNumber}</strong>.</p><p>Se abrió WhatsApp para que puedas enviar los detalles y confirmar tu pedido.</p>
            <p class="confirmation-note">El registro se completó. El envío del mensaje depende de que lo confirmes en WhatsApp.</p>
            <a href="index.html" class="btn btn-primary">Volver a la Tienda</a></div>`;
        document.body.appendChild(modal);const style=document.createElement('style');
        style.textContent=`.checkout-confirmation{position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000}.checkout-confirmation__content{background:white;padding:40px;border-radius:20px;text-align:center;max-width:420px;margin:20px}.confirmation-icon{font-size:4rem;margin-bottom:20px;color:#16834a}.checkout-confirmation__content h2{font-family:var(--font-serif);font-size:1.5rem;margin-bottom:10px}.checkout-confirmation__content p{color:#666;margin-bottom:15px}.confirmation-note{font-size:.875rem;color:#999;margin-bottom:30px}`;
        document.head.appendChild(style);
    }
}

// Initialize checkout when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('.checkout')) {
        new Checkout();
    }
}); + (Number(combo.total) || 0).toFixed(2);
            comboEl.append(thumb, info, price);
            itemsContainer.appendChild(comboEl);
        });

        this.updateTotals();
    }

    updateTotals() {
        if (!window.mvCart) return;

        const subtotal = window.mvCart.getSubtotal();
        const discount = window.mvCart.getDiscount();
        const delivery = window.mvCart.getDeliveryFee();
        const surcharge = window.mvCart.getSurcharge(this.selectedPaymentMethod);
        const total = window.mvCart.getTotal(this.selectedPaymentMethod);

        document.getElementById('summarySubtotal').textContent = `$${subtotal.toFixed(2)}`;
        
        // Discount
        const discountRow = document.getElementById('summaryDiscountRow');
        if (discount > 0) {
            discountRow.style.display = 'flex';
            document.getElementById('summaryDiscount').textContent = `-$${discount.toFixed(2)}`;
        } else {
            discountRow.style.display = 'none';
        }
        
        // Delivery
        document.getElementById('summaryDelivery').textContent = delivery === 0 ? 'Gratis' : `$${delivery.toFixed(2)}`;
        
        // Surcharge
        const surchargeRow = document.getElementById('summarySurchargeRow');
        const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
        if (surcharge > 0 && method) {
            surchargeRow.style.display = 'flex';
            document.getElementById('surchargePercent').textContent = method.surchargePercent;
            document.getElementById('summarySurcharge').textContent = `$${surcharge.toFixed(2)}`;
        } else {
            surchargeRow.style.display = 'none';
        }
        
        // Total
        document.getElementById('summaryTotal').textContent = `$${total.toFixed(2)}`;
    }

    initPaymentMethods() {
        const container = document.getElementById('paymentMethods');
        if (!container) return;

        container.innerHTML = this.paymentMethods.map(method => `
            <div class="payment-method" data-id="${method.id}">
                <div class="payment-method__radio"></div>
                <div class="payment-method__icon">
                    <i data-lucide="${method.id === 'zelle' ? 'smartphone' : method.id.startsWith('efectivo') ? 'banknote' : method.id === 'tarjeta_clasica' ? 'credit-card' : 'building-2'}"></i>
                </div>
                <div class="payment-method__info">
                    <h4 class="payment-method__name">${method.name}</h4>
                    ${method.surchargePercent > 0 ? `<p class="payment-method__surcharge">+${method.surchargePercent}% de recargo</p>` : ''}
                </div>
            </div>
        `).join('');

        // Add click handlers
        container.querySelectorAll('.payment-method').forEach(el => {
            el.addEventListener('click', () => {
                container.querySelectorAll('.payment-method').forEach(m => m.classList.remove('selected'));
                el.classList.add('selected');
                
                this.selectedPaymentMethod = el.dataset.id;
                
                // Show instructions
                const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
                const instructionsEl = document.getElementById('paymentInstructions');
                const instructionsText = document.getElementById('paymentInstructionsText');
                
                if (method && method.instructions) {
                    instructionsEl.style.display = 'block';
                    instructionsText.textContent = method.instructions;
                } else {
                    instructionsEl.style.display = 'none';
                }
                
                this.updateTotals();
                
                if (typeof lucide !== 'undefined') {
                    lucide.createIcons();
                }
            });
        });

        // Select first method by default
        if (this.paymentMethods.length > 0) {
            container.querySelector('.payment-method').click();
        }
    }

    initForm() {
        const form = document.getElementById('checkoutForm');
        if (!form) return;

        // Set minimum date to today
        const dateInput = document.getElementById('deliveryDate');
        if (dateInput) {
            const today = new Date().toISOString().split('T')[0];
            dateInput.min = today;
        }

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            this.submitOrder();
        });
    }

    async submitOrder() {
        const form=document.getElementById('checkoutForm');
        if(!form.checkValidity()){form.reportValidity();return;}
        if(!window.mvCart||(!window.mvCart.cart.items.length&&!window.mvCart.cart.combos.length)){alert('Tu carrito está vacío.');return;}
        const button=document.getElementById('submitOrder');if(button?.disabled)return;
        const waWindow=window.open('about:blank','_blank');
        if(waWindow){try{waWindow.document.write('<p style="font-family:Arial;padding:24px">Guardando tu pedido…</p>')}catch(_){}}
        if(button){button.disabled=true;button.dataset.originalText=button.textContent;button.textContent='Guardando pedido…';}
        let cart=null,customerInfo=null;
        try{
            const fd=new FormData(form);cart=window.mvCart;
            customerInfo={name:String(fd.get('name')||'').trim(),phone:String(fd.get('phone')||'').trim(),
                recipientName:String(fd.get('recipientName')||'').trim(),recipientPhone:String(fd.get('recipientPhone')||'').trim(),
                municipality:String(fd.get('municipality')||'').trim(),address:String(fd.get('address')||'').trim(),
                reference:String(fd.get('reference')||'').trim(),
                paymentMethod:this.paymentMethods.find(m=>m.id===this.selectedPaymentMethod)?.name||this.selectedPaymentMethod||'No especificado',
                comments:String(fd.get('comments')||'').trim(),deliveryDate:String(fd.get('deliveryDate')||''),deliveryTime:String(fd.get('deliveryTime')||'')};
            if(typeof window.MV_getSupabaseClient!=='function')throw new Error('No está disponible la conexión con Supabase.');
            const sb=window.MV_getSupabaseClient(),subtotal=cart.getSubtotal(),total=cart.getTotal(this.selectedPaymentMethod);
            customerInfo.subtotal=subtotal;customerInfo.total=total;customerInfo.discount=cart.getDiscount();customerInfo.deliveryFee=cart.getDeliveryFee();
            const notes=['Persona que recibe: '+customerInfo.recipientName,'Teléfono de quien recibe: '+customerInfo.recipientPhone,
                'Municipio: '+customerInfo.municipality,'Referencia: '+(customerInfo.reference||'No indicada'),
                'Método de pago: '+customerInfo.paymentMethod,'Fecha de entrega: '+customerInfo.deliveryDate,
                'Horario: '+(customerInfo.deliveryTime||'No especificado'),'Entrega: '+(cart.getDeliveryFee()===0?'Gratis':'$'+cart.getDeliveryFee().toFixed(2)),
                'Descuento: $'+cart.getDiscount().toFixed(2),'Recargo de pago: $'+cart.getSurcharge(this.selectedPaymentMethod).toFixed(2),
                'Comentarios: '+(customerInfo.comments||'Ninguno')].join('\n');
            const orderItems=cart.cart.items.map(item=>({product_id:String(item.id??''),product_name:String(item.name||'Producto'),
                product_image:item.image||null,quantity:Math.max(1,Number(item.quantity)||1),unit_price:Number(item.price)||0,
                line_total:(Number(item.price)||0)*(Number(item.quantity)||1),item_type:'product'}));
            cart.cart.combos.forEach(combo=>{
                orderItems.push({product_id:String(combo.id||''),product_name:String(combo.name||'Combo personalizado'),product_image:null,
                    quantity:1,unit_price:Number(combo.total)||0,line_total:Number(combo.total)||0,item_type:'combo'});
                (combo.items||[]).forEach(component=>orderItems.push({product_id:String(component.id||''),
                    product_name:'↳ '+String(component.name||'Artículo del combo'),product_image:component.image||component.image_url||null,
                    quantity:Math.max(1,Number(component.quantity)||1),unit_price:0,line_total:0,item_type:'combo_item'}));
            });
            const {data,error}=await sb.rpc('create_public_order',{p_order:{customer_name:customerInfo.name,phone:customerInfo.phone,
                address:customerInfo.address,notes,subtotal,total},p_items:orderItems});
            if(error){console.error('[MV Bichota][Supabase RPC create_public_order]',{message:error.message,details:error.details,hint:error.hint,code:error.code,status:error.status});throw error;}
            const result=Array.isArray(data)?data[0]:data;
            if(!result?.success||!result?.order_number)throw new Error('Supabase respondió sin success=true y order_number. Respuesta: '+JSON.stringify(data));
            customerInfo.orderNumber=result.order_number;
            const url='https://wa.me/5354658602?text='+encodeURIComponent(cart.generateWhatsAppMessage(customerInfo));
            if(waWindow&&!waWindow.closed)waWindow.location.href=url;else window.open(url,'_blank');
            this.showConfirmation(result.order_number);cart.clearCart();form.reset();
        }catch(error){
            console.error('[MV Bichota] Falló el registro del pedido en Supabase:',{
                message:error?.message,code:error?.code,status:error?.status,
                details:error?.details,hint:error?.hint,name:error?.name,error
            });
            const code=String(error?.code||'').toUpperCase();
            const status=Number(error?.status||error?.statusCode||0);
            let reason='No se pudo guardar el pedido en el sistema.';
            if(/Failed to fetch|NetworkError|Load failed|fetch/i.test(String(error?.message||''))||!navigator.onLine){
                reason='No se pudo establecer conexión con el servidor. Comprueba tu conexión a Internet.';
            }else if(/JWT|API key|apikey|unauthorized|invalid.*key/i.test(String(error?.message||''))||status===401){
                reason='La configuración pública de conexión necesita revisión.';
            }else if(status===403||code==='42501'||/permission denied|row-level security| RLS/i.test(String(error?.message||''))){
                reason='El sistema rechazó el registro por permisos de seguridad. El administrador debe revisar Supabase.';
            }else if(status===404||code==='PGRST205'||code==='42P01'||/does not exist|could not find the function|schema cache/i.test(String(error?.message||''))){
                reason='No se encontró la función o tabla necesaria para registrar el pedido.';
            }else if(code.startsWith('22')||code==='23502'||code==='23514'||/invalid input|violates|not-null|check constraint/i.test(String(error?.message||''))){
                reason='Hay datos del pedido que la base de datos no acepta. Revisa la información e inténtalo otra vez.';
            }else if(/timeout|timed out|aborted/i.test(String(error?.message||''))){
                reason='La operación tardó demasiado. No vuelvas a enviar el pedido hasta confirmar si quedó registrado.';
            }
            // Fallback: permitir que el cliente envíe los datos por WhatsApp sin afirmar que
            // el pedido quedó guardado. El carrito se conserva para evitar pérdida de datos.
            const fallbackMessage=cart.generateWhatsAppMessage(customerInfo)+
                '\n\n*AVISO: REGISTRO AUTOMÁTICO PENDIENTE*\n'+
                'La tienda no pudo confirmar el registro automático. Este mensaje permite enviar los datos para revisión manual; todavía no tienes un número de pedido confirmado.';
            const fallbackUrl='https://wa.me/5354658602?text='+encodeURIComponent(fallbackMessage);
            let whatsappOpened=false;
            try{
                if(waWindow&&!waWindow.closed){waWindow.location.href=fallbackUrl;whatsappOpened=true;}
                else{const opened=window.open(fallbackUrl,'_blank');whatsappOpened=!!opened;}
            }catch(openError){console.error('[MV Bichota] No se pudo abrir WhatsApp:',openError);}
            alert('No se pudo confirmar el registro automático. Tu carrito se ha conservado.\\n\\n'+reason+
                (whatsappOpened?'\n\nAbrimos WhatsApp como alternativa para enviar los datos y que puedan revisarlos manualmente.':'\n\nNo se pudo abrir WhatsApp automáticamente. Puedes volver a intentarlo; tu carrito sigue guardado.'));
        }finally{if(button){button.disabled=false;button.textContent=button.dataset.originalText||'Enviar Pedido por WhatsApp';}}
    }
    showConfirmation(orderNumber){
        const modal=document.createElement('div');modal.className='checkout-confirmation';
        modal.innerHTML=`<div class="checkout-confirmation__content"><div class="confirmation-icon">✓</div><h2>¡Pedido registrado!</h2>
            <p>Tu número de pedido es <strong>#${orderNumber}</strong>.</p><p>Se abrió WhatsApp para que puedas enviar los detalles y confirmar tu pedido.</p>
            <p class="confirmation-note">El registro se completó. El envío del mensaje depende de que lo confirmes en WhatsApp.</p>
            <a href="index.html" class="btn btn-primary">Volver a la Tienda</a></div>`;
        document.body.appendChild(modal);const style=document.createElement('style');
        style.textContent=`.checkout-confirmation{position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000}.checkout-confirmation__content{background:white;padding:40px;border-radius:20px;text-align:center;max-width:420px;margin:20px}.confirmation-icon{font-size:4rem;margin-bottom:20px;color:#16834a}.checkout-confirmation__content h2{font-family:var(--font-serif);font-size:1.5rem;margin-bottom:10px}.checkout-confirmation__content p{color:#666;margin-bottom:15px}.confirmation-note{font-size:.875rem;color:#999;margin-bottom:30px}`;
        document.head.appendChild(style);
    }
}

// Initialize checkout when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('.checkout')) {
        new Checkout();
    }
}); + (Number(combo.total) || 0).toFixed(2);
            comboEl.append(thumb, info, price);
            itemsContainer.appendChild(comboEl);
        });

        this.updateTotals();
    }

    updateTotals() {
        if (!window.mvCart) return;

        const subtotal = window.mvCart.getSubtotal();
        const discount = window.mvCart.getDiscount();
        const delivery = window.mvCart.getDeliveryFee();
        const surcharge = window.mvCart.getSurcharge(this.selectedPaymentMethod);
        const total = window.mvCart.getTotal(this.selectedPaymentMethod);

        document.getElementById('summarySubtotal').textContent = `$${subtotal.toFixed(2)}`;
        
        // Discount
        const discountRow = document.getElementById('summaryDiscountRow');
        if (discount > 0) {
            discountRow.style.display = 'flex';
            document.getElementById('summaryDiscount').textContent = `-$${discount.toFixed(2)}`;
        } else {
            discountRow.style.display = 'none';
        }
        
        // Delivery
        document.getElementById('summaryDelivery').textContent = delivery === 0 ? 'Gratis' : `$${delivery.toFixed(2)}`;
        
        // Surcharge
        const surchargeRow = document.getElementById('summarySurchargeRow');
        const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
        if (surcharge > 0 && method) {
            surchargeRow.style.display = 'flex';
            document.getElementById('surchargePercent').textContent = method.surchargePercent;
            document.getElementById('summarySurcharge').textContent = `$${surcharge.toFixed(2)}`;
        } else {
            surchargeRow.style.display = 'none';
        }
        
        // Total
        document.getElementById('summaryTotal').textContent = `$${total.toFixed(2)}`;
    }

    initPaymentMethods() {
        const container = document.getElementById('paymentMethods');
        if (!container) return;

        container.innerHTML = this.paymentMethods.map(method => `
            <div class="payment-method" data-id="${method.id}">
                <div class="payment-method__radio"></div>
                <div class="payment-method__icon">
                    <i data-lucide="${method.id === 'zelle' ? 'smartphone' : method.id.startsWith('efectivo') ? 'banknote' : method.id === 'tarjeta_clasica' ? 'credit-card' : 'building-2'}"></i>
                </div>
                <div class="payment-method__info">
                    <h4 class="payment-method__name">${method.name}</h4>
                    ${method.surchargePercent > 0 ? `<p class="payment-method__surcharge">+${method.surchargePercent}% de recargo</p>` : ''}
                </div>
            </div>
        `).join('');

        // Add click handlers
        container.querySelectorAll('.payment-method').forEach(el => {
            el.addEventListener('click', () => {
                container.querySelectorAll('.payment-method').forEach(m => m.classList.remove('selected'));
                el.classList.add('selected');
                
                this.selectedPaymentMethod = el.dataset.id;
                
                // Show instructions
                const method = this.paymentMethods.find(m => m.id === this.selectedPaymentMethod);
                const instructionsEl = document.getElementById('paymentInstructions');
                const instructionsText = document.getElementById('paymentInstructionsText');
                
                if (method && method.instructions) {
                    instructionsEl.style.display = 'block';
                    instructionsText.textContent = method.instructions;
                } else {
                    instructionsEl.style.display = 'none';
                }
                
                this.updateTotals();
                
                if (typeof lucide !== 'undefined') {
                    lucide.createIcons();
                }
            });
        });

        // Select first method by default
        if (this.paymentMethods.length > 0) {
            container.querySelector('.payment-method').click();
        }
    }

    initForm() {
        const form = document.getElementById('checkoutForm');
        if (!form) return;

        // Set minimum date to today
        const dateInput = document.getElementById('deliveryDate');
        if (dateInput) {
            const today = new Date().toISOString().split('T')[0];
            dateInput.min = today;
        }

        form.addEventListener('submit', (e) => {
            e.preventDefault();
            this.submitOrder();
        });
    }

    async submitOrder() {
        const form=document.getElementById('checkoutForm');
        if(!form.checkValidity()){form.reportValidity();return;}
        if(!window.mvCart||(!window.mvCart.cart.items.length&&!window.mvCart.cart.combos.length)){alert('Tu carrito está vacío.');return;}
        const button=document.getElementById('submitOrder');if(button?.disabled)return;
        const waWindow=window.open('about:blank','_blank');
        if(waWindow){try{waWindow.document.write('<p style="font-family:Arial;padding:24px">Guardando tu pedido…</p>')}catch(_){}}
        if(button){button.disabled=true;button.dataset.originalText=button.textContent;button.textContent='Guardando pedido…';}
        let cart=null,customerInfo=null;
        try{
            const fd=new FormData(form);cart=window.mvCart;
            customerInfo={name:String(fd.get('name')||'').trim(),phone:String(fd.get('phone')||'').trim(),
                recipientName:String(fd.get('recipientName')||'').trim(),recipientPhone:String(fd.get('recipientPhone')||'').trim(),
                municipality:String(fd.get('municipality')||'').trim(),address:String(fd.get('address')||'').trim(),
                reference:String(fd.get('reference')||'').trim(),
                paymentMethod:this.paymentMethods.find(m=>m.id===this.selectedPaymentMethod)?.name||this.selectedPaymentMethod||'No especificado',
                comments:String(fd.get('comments')||'').trim(),deliveryDate:String(fd.get('deliveryDate')||''),deliveryTime:String(fd.get('deliveryTime')||'')};
            if(typeof window.MV_getSupabaseClient!=='function')throw new Error('No está disponible la conexión con Supabase.');
            const sb=window.MV_getSupabaseClient(),subtotal=cart.getSubtotal(),total=cart.getTotal(this.selectedPaymentMethod);
            customerInfo.subtotal=subtotal;customerInfo.total=total;customerInfo.discount=cart.getDiscount();customerInfo.deliveryFee=cart.getDeliveryFee();
            const notes=['Persona que recibe: '+customerInfo.recipientName,'Teléfono de quien recibe: '+customerInfo.recipientPhone,
                'Municipio: '+customerInfo.municipality,'Referencia: '+(customerInfo.reference||'No indicada'),
                'Método de pago: '+customerInfo.paymentMethod,'Fecha de entrega: '+customerInfo.deliveryDate,
                'Horario: '+(customerInfo.deliveryTime||'No especificado'),'Entrega: '+(cart.getDeliveryFee()===0?'Gratis':'$'+cart.getDeliveryFee().toFixed(2)),
                'Descuento: $'+cart.getDiscount().toFixed(2),'Recargo de pago: $'+cart.getSurcharge(this.selectedPaymentMethod).toFixed(2),
                'Comentarios: '+(customerInfo.comments||'Ninguno')].join('\n');
            const orderItems=cart.cart.items.map(item=>({product_id:String(item.id??''),product_name:String(item.name||'Producto'),
                product_image:item.image||null,quantity:Math.max(1,Number(item.quantity)||1),unit_price:Number(item.price)||0,
                line_total:(Number(item.price)||0)*(Number(item.quantity)||1),item_type:'product'}));
            cart.cart.combos.forEach(combo=>{
                orderItems.push({product_id:String(combo.id||''),product_name:String(combo.name||'Combo personalizado'),product_image:null,
                    quantity:1,unit_price:Number(combo.total)||0,line_total:Number(combo.total)||0,item_type:'combo'});
                (combo.items||[]).forEach(component=>orderItems.push({product_id:String(component.id||''),
                    product_name:'↳ '+String(component.name||'Artículo del combo'),product_image:component.image||component.image_url||null,
                    quantity:Math.max(1,Number(component.quantity)||1),unit_price:0,line_total:0,item_type:'combo_item'}));
            });
            const {data,error}=await sb.rpc('create_public_order',{p_order:{customer_name:customerInfo.name,phone:customerInfo.phone,
                address:customerInfo.address,notes,subtotal,total},p_items:orderItems});
            if(error){console.error('[MV Bichota][Supabase RPC create_public_order]',{message:error.message,details:error.details,hint:error.hint,code:error.code,status:error.status});throw error;}
            const result=Array.isArray(data)?data[0]:data;
            if(!result?.success||!result?.order_number)throw new Error('Supabase respondió sin success=true y order_number. Respuesta: '+JSON.stringify(data));
            customerInfo.orderNumber=result.order_number;
            const url='https://wa.me/5354658602?text='+encodeURIComponent(cart.generateWhatsAppMessage(customerInfo));
            if(waWindow&&!waWindow.closed)waWindow.location.href=url;else window.open(url,'_blank');
            this.showConfirmation(result.order_number);cart.clearCart();form.reset();
        }catch(error){
            console.error('[MV Bichota] Falló el registro del pedido en Supabase:',{
                message:error?.message,code:error?.code,status:error?.status,
                details:error?.details,hint:error?.hint,name:error?.name,error
            });
            const code=String(error?.code||'').toUpperCase();
            const status=Number(error?.status||error?.statusCode||0);
            let reason='No se pudo guardar el pedido en el sistema.';
            if(/Failed to fetch|NetworkError|Load failed|fetch/i.test(String(error?.message||''))||!navigator.onLine){
                reason='No se pudo establecer conexión con el servidor. Comprueba tu conexión a Internet.';
            }else if(/JWT|API key|apikey|unauthorized|invalid.*key/i.test(String(error?.message||''))||status===401){
                reason='La configuración pública de conexión necesita revisión.';
            }else if(status===403||code==='42501'||/permission denied|row-level security| RLS/i.test(String(error?.message||''))){
                reason='El sistema rechazó el registro por permisos de seguridad. El administrador debe revisar Supabase.';
            }else if(status===404||code==='PGRST205'||code==='42P01'||/does not exist|could not find the function|schema cache/i.test(String(error?.message||''))){
                reason='No se encontró la función o tabla necesaria para registrar el pedido.';
            }else if(code.startsWith('22')||code==='23502'||code==='23514'||/invalid input|violates|not-null|check constraint/i.test(String(error?.message||''))){
                reason='Hay datos del pedido que la base de datos no acepta. Revisa la información e inténtalo otra vez.';
            }else if(/timeout|timed out|aborted/i.test(String(error?.message||''))){
                reason='La operación tardó demasiado. No vuelvas a enviar el pedido hasta confirmar si quedó registrado.';
            }
            // Fallback: permitir que el cliente envíe los datos por WhatsApp sin afirmar que
            // el pedido quedó guardado. El carrito se conserva para evitar pérdida de datos.
            const fallbackMessage=cart.generateWhatsAppMessage(customerInfo)+
                '\n\n*AVISO: REGISTRO AUTOMÁTICO PENDIENTE*\n'+
                'La tienda no pudo confirmar el registro automático. Este mensaje permite enviar los datos para revisión manual; todavía no tienes un número de pedido confirmado.';
            const fallbackUrl='https://wa.me/5354658602?text='+encodeURIComponent(fallbackMessage);
            let whatsappOpened=false;
            try{
                if(waWindow&&!waWindow.closed){waWindow.location.href=fallbackUrl;whatsappOpened=true;}
                else{const opened=window.open(fallbackUrl,'_blank');whatsappOpened=!!opened;}
            }catch(openError){console.error('[MV Bichota] No se pudo abrir WhatsApp:',openError);}
            alert('No se pudo confirmar el registro automático. Tu carrito se ha conservado.\\n\\n'+reason+
                (whatsappOpened?'\n\nAbrimos WhatsApp como alternativa para enviar los datos y que puedan revisarlos manualmente.':'\n\nNo se pudo abrir WhatsApp automáticamente. Puedes volver a intentarlo; tu carrito sigue guardado.'));
        }finally{if(button){button.disabled=false;button.textContent=button.dataset.originalText||'Enviar Pedido por WhatsApp';}}
    }
    showConfirmation(orderNumber){
        const modal=document.createElement('div');modal.className='checkout-confirmation';
        modal.innerHTML=`<div class="checkout-confirmation__content"><div class="confirmation-icon">✓</div><h2>¡Pedido registrado!</h2>
            <p>Tu número de pedido es <strong>#${orderNumber}</strong>.</p><p>Se abrió WhatsApp para que puedas enviar los detalles y confirmar tu pedido.</p>
            <p class="confirmation-note">El registro se completó. El envío del mensaje depende de que lo confirmes en WhatsApp.</p>
            <a href="index.html" class="btn btn-primary">Volver a la Tienda</a></div>`;
        document.body.appendChild(modal);const style=document.createElement('style');
        style.textContent=`.checkout-confirmation{position:fixed;inset:0;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;z-index:10000}.checkout-confirmation__content{background:white;padding:40px;border-radius:20px;text-align:center;max-width:420px;margin:20px}.confirmation-icon{font-size:4rem;margin-bottom:20px;color:#16834a}.checkout-confirmation__content h2{font-family:var(--font-serif);font-size:1.5rem;margin-bottom:10px}.checkout-confirmation__content p{color:#666;margin-bottom:15px}.confirmation-note{font-size:.875rem;color:#999;margin-bottom:30px}`;
        document.head.appendChild(style);
    }
}

// Initialize checkout when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('.checkout')) {
        new Checkout();
    }
});