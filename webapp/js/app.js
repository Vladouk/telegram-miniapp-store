// =============================================
// Global Error Handler - prevents Telegram WebApp from closing on JS errors
// =============================================
window.addEventListener('error', function(e) {
    console.error('Global JS error:', e.message, e.filename, e.lineno);
    // Prevent Telegram from closing the WebApp
    e.preventDefault();
    return true;
});
window.addEventListener('unhandledrejection', function(e) {
    console.error('Unhandled promise rejection:', e.reason);
    e.preventDefault();
});

// =============================================
// API Helper Functions
// =============================================

async function apiCall(method, endpoint, data = null) {
    try {
        const url = CONFIG.API_URL + endpoint;
        const config = {
            method,
            headers: {
                'Content-Type': 'application/json'
            }
        };

        if (data) {
            config.data = data;  // axios очікує об'єкт, не JSON string
        }

        const response = await axios(url, config);
        return response.data;
    } catch (error) {
        console.error(`API Error [${method} ${endpoint}]:`, error);
        console.error('Error details:', error.response?.data);
        if (error.response?.status === 404) {
            throw new Error('Ресурс не знайдено');
        } else if (error.response?.status === 401) {
            throw new Error('Невалідна авторизація');
        } else if (error.response?.status === 400) {
            throw new Error(error.response.data?.detail || 'Помилка запиту');
        }
        throw error;
    }
}

function isAgeVerified(user) {
    return Boolean(user?.isAgeVerified ?? user?.is_age_verified);
}

function showAgeGate() {
    if (document.getElementById('ageGate')) {
        return;
    }

    const gate = document.createElement('div');
    gate.id = 'ageGate';
    gate.className = 'age-gate-backdrop';
    gate.innerHTML = `
        <div class="age-gate-card">
            <h3>🔞 Тільки 18+</h3>
            <p>Підтверди, що тобі 18+, щоб продовжити.</p>
            <button type="button" id="ageGateConfirm">Мені 18+</button>
        </div>
    `;

    document.body.appendChild(gate);

    const confirmButton = document.getElementById('ageGateConfirm');
    if (confirmButton) {
        confirmButton.addEventListener('click', confirmAgeVerification);
    }
}

function hideAgeGate() {
    const gate = document.getElementById('ageGate');
    if (gate) {
        gate.remove();
    }
}

async function confirmAgeVerification() {
    try {
        showLoading(true);
        const initData = window.Telegram?.WebApp?.initData || '';
        const result = await apiCall('POST', '/users/age-verify', { init_data: initData });
        if (result?.user) {
            localStorage.setItem('currentUser', JSON.stringify(result.user));
        }
        hideAgeGate();
        showToast('✅ Вік підтверджено');
    } catch (error) {
        console.error('Age verification failed:', error);
        showToast('❌ Не вдалося підтвердити вік');
    } finally {
        showLoading(false);
    }
}

function ensureAgeGate() {
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
    if (isAgeVerified(currentUser)) {
        hideAgeGate();
        return;
    }
    showAgeGate();
}

function getCurrentTelegramId() {
    const telegramUser = JSON.parse(localStorage.getItem('telegramUser') || '{}');
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
    return telegramUser.id || currentUser.telegramId || currentUser.telegram_id || null;
}

function getAdminHeaders() {
    const adminId = getCurrentTelegramId();
    return adminId ? { adminId } : {};
}

// Helper function to check if user is an admin
function isCurrentUserAdmin() {
    const userId = getCurrentTelegramId();
    if (!userId) return false;

    // Parse ADMIN_ID as comma-separated list (convert to string first)
    const adminIds = String(CONFIG.ADMIN_ID || '').split(',').map(id => id.trim()).filter(Boolean);
    return adminIds.some(id => String(id) === String(userId));
}

function blockNonTelegramAccess() {
    document.body.innerHTML = `
        <div style="min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center; font-family: sans-serif;">
            <div style="max-width: 420px; background: #fff6f6; border: 1px solid #ffd3d3; border-radius: 12px; padding: 24px;">
                <h2 style="margin: 0 0 8px;">Відкрий у Telegram</h2>
                <p style="margin: 0; color: #444;">Цей магазин працює тільки в Telegram WebApp.</p>
            </div>
        </div>
    `;
    document.body.dataset.tgBlocked = 'true';
}

// =============================================
// Main App Logic
// =============================================

let currentPage = 'home';
let deliveryEstimateTimeout = null;
let lastDeliveryEstimateAddress = '';
let lastDeliveryEstimate = null;

// Ініціалізація при завантаженні сторінки
document.addEventListener('DOMContentLoaded', async () => {
    // Ініціалізація Telegram користувача
    await initTelegramUser();

    if (document.body.dataset.tgBlocked === 'true') {
        return;
    }

    ensureAgeGate();

    // Завантаження збережених налаштувань
    localStorage.setItem('vaper_language', 'uk'); // Тільки українська
    const savedTheme = localStorage.getItem('vaper_theme') || 'light';

    if (savedTheme === 'dark') {
        document.body.classList.add('dark-mode');
        document.getElementById('darkTheme').classList.add('active');
        document.getElementById('lightTheme').classList.remove('active');
    }

    // Завантаження товарів
    await products.loadProducts();
    products.renderProducts();

    // Render dynamic category menu from CONFIG
    if (typeof renderCategoryMenu === 'function') {
        renderCategoryMenu();
    }

    // Оновлення UI кошика
    cart.updateCartUI();

    // Слухачі подій
    setupEventListeners();

    // Перевірка адміна та приховування кнопки
    checkAndHideAdminButton();

    // Ініціалізація каталогу - прихування меню рідин та списку товарів
    const productsView = document.getElementById('productsView');
    const brandMenu = document.getElementById('brandMenu');
    if (productsView) productsView.classList.add('products-view-hidden');
    if (brandMenu) brandMenu.classList.add('brand-menu-hidden');

    // Завантаження сторінки за замовчуванням або відкриття товару з URL
    const urlParams = new URLSearchParams(window.location.search);
    const productIdFromUrl = urlParams.get('product');
    if (productIdFromUrl) {
        // Відкриваємо конкретний товар
        navigateTo('home');
        setTimeout(() => { showProductDetail(parseInt(productIdFromUrl)); }, 300);
    } else {
        navigateTo('home');
    }
});

function setupEventListeners() {
    // Поле пошуку
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            if (e.target.value.trim()) {
                products.searchProducts(e.target.value);
            } else {
                products.filteredProducts = [...products.products];
            }
            products.renderProducts();
        });
    }

    // Кнопки навігації (з перевіркою наявності елементів)
    const cartBtn = document.getElementById('cartBtn');
    if (cartBtn) cartBtn.addEventListener('click', () => navigateTo('cart'));

    const settingsBtn = document.getElementById('settingsBtn');
    if (settingsBtn) settingsBtn.addEventListener('click', () => navigateTo('settings'));

    const deliveryAddressInput = document.getElementById('deliveryAddress');
    if (deliveryAddressInput) {
        deliveryAddressInput.addEventListener('input', () => {
            scheduleDeliveryEstimate(deliveryAddressInput.value.trim());
        });
        deliveryAddressInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                deliveryAddressInput.blur();
            }
        });
        // Автоматично додаємо "Wroclaw" при завершенні введення
        deliveryAddressInput.addEventListener('blur', () => {
            const value = deliveryAddressInput.value.trim();
            if (value && !value.toLowerCase().includes('wroclaw')) {
                deliveryAddressInput.value = `${value}, Wroclaw`;
                // Запустити оцінку доставки з оновленою адресою
                scheduleDeliveryEstimate(deliveryAddressInput.value.trim());
            }
        });
    }

    document.addEventListener('click', (event) => {
        const target = event.target;
        if (!target.closest('input, textarea, select')) {
            const active = document.activeElement;
            if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT')) {
                active.blur();
            }
        }
    });
}

// Render category menu in catalog page based on CONFIG.CATEGORIES
function renderCategoryMenu() {
    try {
        const container = document.getElementById('categoryMenu');
        if (!container || !Array.isArray(CONFIG.CATEGORIES)) return;

        container.innerHTML = `
            <div class="menu-item-large" onclick="selectCategory('all')" style="background:linear-gradient(135deg,var(--primary),var(--primary-strong));">
                <div class="menu-icon-large">🛒</div>
                <h3>Всі товари</h3>
                <p>Переглянути все</p>
            </div>
        ` + CONFIG.CATEGORIES.map(cat => {
            const subtitle = Array.isArray(cat.subcats) && cat.subcats.length ? cat.subcats[0] : '';
            return `
                <div class="menu-item-large" onclick="selectCategory('${cat.id}')">
                    <div class="menu-icon-large">${cat.emoji || ''}</div>
                    <h3>${cat.name}</h3>
                    <p>${subtitle}</p>
                </div>
            `;
        }).join('');
    } catch (e) {
        console.error('renderCategoryMenu error:', e);
    }
}

// Populate admin product category select when admin form is rendered
function populateAdminCategorySelect() {
    try {
        const sel = document.getElementById('adminProductCategory');
        if (!sel || !Array.isArray(CONFIG.CATEGORIES)) return;

        // Clear existing options except the first placeholder
        const placeholder = sel.querySelector('option[value=""]');
        sel.innerHTML = '';
        sel.appendChild(placeholder || document.createElement('option'));
        if (!placeholder) {
            sel.children[0].value = '';
            sel.children[0].textContent = '-- Вибери категорію --';
        }

        CONFIG.CATEGORIES.forEach(cat => {
            const opt = document.createElement('option');
            opt.value = cat.id;
            opt.textContent = `${cat.emoji ? cat.emoji + ' ' : ''}${cat.name}`;
            sel.appendChild(opt);
        });
    } catch (e) {
        console.error('populateAdminCategorySelect error:', e);
    }
}

// Observe adminContent - disabled, populateAdminCategorySelect called manually
function observeAdminContentForForms() {
    // noop - categories populated manually in showAdminTab
}

// Start observing adminContent after DOM ready
document.addEventListener('DOMContentLoaded', () => {
    observeAdminContentForForms();
});

window.navigateTo = function (page) {
    // Приховування всіх сторінок
    document.querySelectorAll('.page').forEach(p => {
        p.classList.remove('active');
    });

    // Показування вибраної сторінки
    const pageElement = document.getElementById(page + 'Page');
    if (pageElement) {
        pageElement.classList.add('active');
    }

    // Оновлення активної кнопки навігації
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('active');
    });

    // Знаходимо кнопку за onclick атрибутом
    const navBtns = document.querySelectorAll('.nav-btn');
    for (let btn of navBtns) {
        const onclick = btn.getAttribute('onclick') || '';
        // Перевіряємо чи в onclick міститься nossa сторінка
        if (onclick.includes(`navigateTo('${page}')`) ||
            (page === 'admin' && onclick.includes('checkAdmin'))) {
            btn.classList.add('active');
            break;
        }
    }

    currentPage = page;

    // Завантаження даних при переході на сторінку
    if (page === 'catalog') {
        // Скидаємо до категоріального меню
        const categoryMenu = document.getElementById('categoryMenu');
        const brandMenu = document.getElementById('brandMenu');
        const productsView = document.getElementById('productsView');

        if (categoryMenu) categoryMenu.style.display = 'grid';
        if (brandMenu) brandMenu.classList.add('brand-menu-hidden');
        if (productsView) productsView.classList.add('products-view-hidden');
    } else if (page === 'history') {
        loadOrderHistory();
    } else if (page === 'checkout') {
        displayCheckoutItems();
        setupPaymentMethodListeners();
    }

    // Прокручування до верху
    window.scrollTo(0, 0);
}

window.showLoading = function (show = true) {
    const loading = document.getElementById('loading');
    if (!loading) return;
    if (show) {
        loading.style.display = 'flex';
    } else {
        loading.style.display = 'none';
    }
}

window.showToast = function (message, duration = 3000) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');

    setTimeout(() => {
        toast.classList.remove('show');
    }, duration);
}

// Функція для швидкого додавання в кошик з каталогу
window.quickAddToCart = function (event, productId) {
    event.stopPropagation(); // Зупиняємо спливання події щоб не відкрити деталі

    const product = products.getProductById(productId);
    if (product) {
        cart.addItem(product, 1);
    }
}

// Пагінований рендеринг товарів в адмін панелі
let adminProductsPage = 0;
const ADMIN_PRODUCTS_PER_PAGE = 20;

window.renderAdminProductsList = function (page) {
    try {
    if (page !== undefined) adminProductsPage = page;

    const searchInput = document.getElementById('adminProductSearch');
    const query = searchInput ? searchInput.value.trim().toLowerCase() : '';

    let filtered = Array.isArray(products.products) ? products.products : [];
    if (query) {
        filtered = filtered.filter(p =>
            p.name.toLowerCase().includes(query) ||
            (p.category && p.category.toLowerCase().includes(query))
        );
    }

    const totalPages = Math.ceil(filtered.length / ADMIN_PRODUCTS_PER_PAGE);
    if (adminProductsPage >= totalPages) adminProductsPage = Math.max(0, totalPages - 1);

    const start = adminProductsPage * ADMIN_PRODUCTS_PER_PAGE;
    const pageItems = filtered.slice(start, start + ADMIN_PRODUCTS_PER_PAGE);

    const productsList = document.getElementById('adminProductsList');
    if (!productsList) return;

    if (pageItems.length === 0) {
        productsList.innerHTML = '<p style="text-align:center;padding:20px;color:var(--text-light);">Товари не знайдені</p>';
    } else {
        const fragment = document.createDocumentFragment();
        pageItems.forEach(p => {
            const row = document.createElement('div');
            row.style.cssText = 'background:var(--light);padding:12px;border-radius:8px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:12px;';

            // Ліва частина
            const left = document.createElement('div');
            left.style.flex = '1';

            // Зображення або емодзі
            if (p.imageUrl) {
                const img = document.createElement('img');
                img.loading = 'lazy';
                img.src = p.imageUrl;
                img.style.cssText = 'width:50px;height:50px;object-fit:cover;border-radius:8px;margin-right:10px;vertical-align:middle;cursor:pointer;';
                img.onclick = () => editProductImage(p.id);
                img.onerror = function() { this.style.display = 'none'; };
                left.appendChild(img);
            } else {
                const emojiDiv = document.createElement('div');
                emojiDiv.style.cssText = 'width:50px;height:50px;background:var(--bg);border-radius:8px;margin-right:10px;display:inline-flex;align-items:center;justify-content:center;font-size:24px;cursor:pointer;vertical-align:middle;';
                emojiDiv.textContent = p.emoji || '📦';
                emojiDiv.onclick = () => editProductImage(p.id);
                left.appendChild(emojiDiv);
            }

            // Назва
            const nameEl = document.createElement('strong');
            nameEl.textContent = (p.emoji ? p.emoji + ' ' : '📦 ') + p.name;
            left.appendChild(nameEl);

            // Мета-інфо
            const meta = document.createElement('div');
            meta.style.cssText = 'font-size:12px;color:var(--text-light);';
            const stockColor = p.stockQuantity > 0 ? 'green' : 'red';
            meta.innerHTML = `${p.price} грн | ${p.category}${p.brand ? ' | ' + p.brand : ''}<br>📦 На складі: <strong style="color:${stockColor};">${p.stockQuantity} шт.</strong>`;
            left.appendChild(meta);

            // Права частина
            const right = document.createElement('div');
            right.style.cssText = 'display:flex;gap:8px;align-items:center;';

            const stockInput = document.createElement('input');
            stockInput.type = 'number';
            stockInput.value = p.stockQuantity;
            stockInput.min = '0';
            stockInput.style.cssText = 'width:70px;padding:6px;border:1px solid var(--border);border-radius:6px;text-align:center;';
            stockInput.oninput = function() { updateStock(p.id, this.value); };

            const editBtn = document.createElement('button');
            editBtn.className = 'btn-small';
            editBtn.style.background = '#4a90e2';
            editBtn.textContent = '✏️';
            editBtn.onclick = () => editProductFull(p.id);

            const delBtn = document.createElement('button');
            delBtn.className = 'btn-small';
            delBtn.style.background = '#ff6b6b';
            delBtn.textContent = '🗑️';
            delBtn.onclick = () => deleteProduct(p.id);

            const publishBtn = document.createElement('button');
            publishBtn.className = 'btn-small';
            publishBtn.style.background = '#0088cc';
            publishBtn.title = 'Опублікувати в канал';
            publishBtn.textContent = '📢';
            publishBtn.onclick = () => publishProductToChannel(p.id, p.name);

            right.appendChild(stockInput);
            right.appendChild(editBtn);
            right.appendChild(publishBtn);
            right.appendChild(delBtn);

            row.appendChild(left);
            row.appendChild(right);
            fragment.appendChild(row);
        });
        productsList.innerHTML = '';
        productsList.appendChild(fragment);
    }

    // Пагінація
    const paginationEl = document.getElementById('adminProductsPagination');
    if (paginationEl) {
        if (totalPages <= 1) {
            paginationEl.innerHTML = '';
        } else {
            let btns = '';
            for (let i = 0; i < totalPages; i++) {
                const active = i === adminProductsPage ? 'background:#007aff;color:#fff;' : 'background:var(--light);';
                btns += `<button onclick="renderAdminProductsList(${i})" style="${active}border:1px solid var(--border);border-radius:6px;padding:6px 12px;cursor:pointer;font-size:13px;">${i + 1}</button>`;
            }
            paginationEl.innerHTML = `<span style="font-size:13px;color:var(--text-light);align-self:center;">Сторінка:</span>${btns}<span style="font-size:12px;color:var(--text-light);align-self:center;">(${filtered.length} товарів)</span>`;
        }
    }
    } catch(e) {
        console.error('renderAdminProductsList error:', e);
        const productsList = document.getElementById('adminProductsList');
        if (productsList) productsList.innerHTML = '<p style="color:red;padding:20px;">Помилка завантаження: ' + e.message + '</p>';
    }
};

// Функція для адмін панелі
window.showAdminTab = function (tab) {
    try {
    const adminContent = document.getElementById('adminContent');
    if (!adminContent) { console.error('adminContent not found'); return; }

    if (tab === 'stats') {
        adminContent.innerHTML = `
            <div style="margin-top: 20px;">
                <h3 style="margin-bottom: 16px;">📊 Загальна статистика</h3>
                <div class="admin-stats">
                    <div class="stat-card">
                        <div class="stat-label">Товари</div>
                        <div class="stat-value" id="statProductsCount">—</div>
                        <div class="stat-meta">Всього позицій</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">В наявності</div>
                        <div class="stat-value" id="statProductsInStock">—</div>
                        <div class="stat-meta">Доступні зараз</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Немає</div>
                        <div class="stat-value" id="statProductsOut">—</div>
                        <div class="stat-meta">Закінчились</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Склад</div>
                        <div class="stat-value" id="statProductsStockTotal">—</div>
                        <div class="stat-meta">Загальний залишок шт.</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">По категоріях</div>
                        <div class="stat-value" id="statStockBreakdownTotal">—</div>
                        <div class="stat-meta" id="statStockBreakdown">—</div>
                    </div>
                </div>

                <h3 style="margin: 20px 0 16px;">🧾 Замовлення</h3>
                <div class="admin-stats">
                    <div class="stat-card">
                        <div class="stat-label">Замовлень</div>
                        <div class="stat-value" id="statOrdersCount">—</div>
                        <div class="stat-meta">Всього</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Оплачено</div>
                        <div class="stat-value" id="statOrdersPaid">—</div>
                        <div class="stat-meta">Підтверджена оплата</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Не оплачено</div>
                        <div class="stat-value" id="statOrdersUnpaid">—</div>
                        <div class="stat-meta">Очікують оплати</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Відправлено</div>
                        <div class="stat-value" id="statOrdersShipped">—</div>
                        <div class="stat-meta">З ТТН</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Виторг</div>
                        <div class="stat-value" id="statOrdersRevenue">—</div>
                        <div class="stat-meta">Оплачені замовлення</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Середній чек</div>
                        <div class="stat-value" id="statOrdersAvg">—</div>
                        <div class="stat-meta">На замовлення</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">За 24 год</div>
                        <div class="stat-value" id="statOrdersLast24">—</div>
                        <div class="stat-meta">Нові замовлення</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">За 7 днів</div>
                        <div class="stat-value" id="statOrdersLast7">—</div>
                        <div class="stat-meta">Нові замовлення</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Нова Пошта</div>
                        <div class="stat-value" id="statOrdersNova">—</div>
                        <div class="stat-meta">Замовлень</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Укрпошта</div>
                        <div class="stat-value" id="statOrdersUkr">—</div>
                        <div class="stat-meta">Замовлень</div>
                    </div>
                </div>

                <h3 style="margin: 20px 0 16px;">👥 Клієнти</h3>
                <div class="admin-stats">
                    <div class="stat-card">
                        <div class="stat-label">Клієнтів</div>
                        <div class="stat-value" id="statClientsCount">—</div>
                        <div class="stat-meta">Всього</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">З замовленнями</div>
                        <div class="stat-value" id="statClientsWithOrders">—</div>
                        <div class="stat-meta">Клієнти</div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-label">Середньо</div>
                        <div class="stat-value" id="statClientsAvgOrders">—</div>
                        <div class="stat-meta">Замовлень на клієнта</div>
                    </div>
                </div>
            </div>
        `;

        loadAdminStats();
    } else if (tab === 'products') {

        const wrapper = document.createElement('div');
        wrapper.style.marginTop = '20px';
        wrapper.innerHTML =
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">' +
            '<h3 style="margin:0;">📦 Товари</h3>' +
            '<button onclick="openAddProductSheet()" class="btn btn-primary" style="padding:10px 18px;font-size:14px;margin-top:0;">➕ Додати товар</button>' +
            '</div>' +
            '<div style="margin-bottom:10px;"><input type="text" id="adminProductSearch" placeholder="Пошук товарів..." oninput="renderAdminProductsList()" style="width:100%;padding:10px 14px;border:1px solid var(--border);border-radius:8px;font-size:14px;box-sizing:border-box;"></div>' +
            '<div id="adminProductsList"></div>' +
            '<div id="adminProductsPagination" style="display:flex;justify-content:center;gap:8px;margin-top:12px;flex-wrap:wrap;"></div>';

        adminContent.innerHTML = '';
        adminContent.appendChild(wrapper);

        adminProductsPage = 0;
        renderAdminProductsList();

    } else if (tab === 'orders') {
        adminContent.innerHTML = `
            <div style="margin-top: 20px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;flex-wrap:wrap;gap:8px;">
                    <h3 style="margin:0;">📋 Замовлення</h3>
                    <div style="display:flex;gap:6px;">
                        <button onclick="loadAdminOrders('all')" id="filterAll" style="padding:7px 14px;border-radius:999px;border:1px solid var(--border);background:var(--secondary);color:#fff;font-size:12px;font-weight:600;cursor:pointer;">Всі</button>
                        <button onclick="loadAdminOrders('unpaid')" id="filterUnpaid" style="padding:7px 14px;border-radius:999px;border:1px solid #e74c3c;background:transparent;color:#e74c3c;font-size:12px;font-weight:600;cursor:pointer;">🔴 Не оплачені</button>
                        <button onclick="loadAdminOrders('paid')" id="filterPaid" style="padding:7px 14px;border-radius:999px;border:1px solid #27ae60;background:transparent;color:#27ae60;font-size:12px;font-weight:600;cursor:pointer;">✅ Оплачені</button>
                        <button onclick="loadAdminOrders('shipped')" id="filterShipped" style="padding:7px 14px;border-radius:999px;border:1px solid #8e44ad;background:transparent;color:#8e44ad;font-size:12px;font-weight:600;cursor:pointer;">📦 Відправлені</button>
                    </div>
                </div>
                <div id="adminOrdersList"></div>
            </div>
        `;

        // Завантаження замовлень
        loadAdminOrders();

    } else if (tab === 'clients') {
        adminContent.innerHTML = `
            <div style="margin-top: 20px;">
                <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
                    <h3 style="margin: 0;">👥 Всі клієнти</h3>
                    <div style="display: flex; gap: 8px; flex-wrap: wrap;">
                        <select id="clientsSortSelect" onchange="loadAdminClients(this.value)" style="padding: 8px 12px; background: var(--light); border: 1px solid var(--border); border-radius: 6px; font-size: 14px; cursor: pointer;">
                            <option value="lastOrder">⏰ Останнє замовлення</option>
                            <option value="newest">✨ Найновіші</option>
                            <option value="mostOrders">📦 Найбільше замовлень</option>
                            <option value="name">👤 По імені (А-Я)</option>
                        </select>
                        <button onclick="exportClientsToBot()" class="btn-small" style="padding: 8px 12px; background: #27ae60;">📤 Експорт</button>
                        <button onclick="refreshClientProfiles()" class="btn-small" style="padding: 8px 12px;">🔄 Оновити профілі</button>
                    </div>
                </div>
                <div id="adminClientsList" style="margin-top: 16px;"></div>
            </div>
        `;

        // Завантаження клієнтів
        loadAdminClients();

    } else if (tab === 'messages') {
        adminContent.innerHTML = `
            <div style="margin-top: 20px;">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;flex-wrap:wrap;gap:8px;">
                    <h3 style="margin:0;">💬 CRM Повідомлення</h3>
                    <button onclick="showBroadcastPanel()" class="btn-small" style="padding:8px 14px;background:#8e44ad;color:#fff;">📣 Розсилка</button>
                </div>

                <!-- Broadcast panel (hidden by default) -->
                <div id="broadcastPanel" style="display:none;background:var(--light);padding:16px;border-radius:12px;margin-bottom:16px;">
                    <h4 style="margin:0 0 10px;">📣 Розсилка всім клієнтам</h4>
                    <textarea id="broadcastMessage" placeholder="Текст розсилки..." style="min-height:80px;width:100%;box-sizing:border-box;padding:10px;border:1px solid var(--border);border-radius:8px;font-size:14px;"></textarea>
                    <div style="display:flex;gap:8px;margin-top:8px;">
                        <button type="button" onclick="sendBroadcastMessage()" class="btn btn-primary" style="flex:1;">📣 Відправити</button>
                        <button type="button" onclick="document.getElementById('broadcastPanel').style.display='none'" class="btn-small" style="padding:10px 14px;">✕</button>
                    </div>
                    <div id="broadcastResult" style="margin-top:8px;font-size:12px;color:var(--text-light);"></div>
                </div>

                <!-- Conversations list -->
                <div id="crmConversationsList">
                    <div style="text-align:center;padding:20px;color:var(--text-light);">Завантаження...</div>
                </div>

                <!-- Chat window (hidden by default) -->
                <div id="crmChatWindow" style="display:none;">
                    <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;padding:10px;background:var(--light);border-radius:10px;">
                        <button onclick="closeCrmChat()" style="background:none;border:none;font-size:18px;cursor:pointer;">←</button>
                        <div style="flex:1;">
                            <div id="crmChatClientName" style="font-weight:700;font-size:15px;"></div>
                            <div id="crmChatClientId" style="font-size:12px;color:var(--text-light);"></div>
                        </div>
                        <button onclick="toggleCrmClientInfo()" style="background:none;border:none;font-size:16px;cursor:pointer;" title="Інфо про клієнта">ℹ️</button>
                    </div>

                    <!-- Client info panel (hidden) -->
                    <div id="crmClientInfoPanel" style="display:none;background:var(--light);border-radius:12px;padding:14px;margin-bottom:10px;font-size:13px;max-height:300px;overflow-y:auto;">
                        <div id="crmClientInfoContent">Завантаження...</div>
                    </div>

                    <!-- Messages -->
                    <div id="crmChatMessages" style="max-height:350px;overflow-y:auto;padding:10px;background:var(--light);border-radius:12px;margin-bottom:10px;"></div>

                    <!-- Input -->
                    <div style="display:flex;gap:8px;">
                        <input type="text" id="crmChatInput" placeholder="Написати повідомлення..." style="flex:1;padding:12px;border:1px solid var(--border);border-radius:999px;font-size:14px;" onkeypress="if(event.key==='Enter')sendCrmMessage()">
                        <button onclick="sendCrmMessage()" style="padding:12px 18px;background:var(--secondary);color:#fff;border:none;border-radius:999px;font-weight:600;cursor:pointer;">➤</button>
                    </div>
                </div>
            </div>
        `;

        loadCrmConversations();


    } else if (tab === 'promocodes') {
        adminContent.innerHTML = `
            <div style="margin-top: 20px;">
                <h3>🎟️ Управління промокодами</h3>
                <form style="background: var(--light); padding: 20px; border-radius: 12px; margin-bottom: 20px;">
                    <div class="form-group">
                        <label>Код промокода:</label>
                        <input type="text" id="adminPromoCode" placeholder="PROMO123" required>
                    </div>
                    <div class="form-group">
                        <label>Тип знижки:</label>
                        <select id="adminPromoType" required>
                            <option value="percent">Відсотки (%)</option>
                            <option value="fixed">Фіксована сума (грн)</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Значення знижки:</label>
                        <input type="number" id="adminPromoValue" placeholder="10" min="1" required>
                    </div>
                    <button type="button" onclick="addNewPromo()" class="btn btn-primary btn-full">Додати промокод</button>
                </form>

                <h3>Активні промокоди</h3>
                <div id="adminPromosList"></div>
            </div>
        `;

        // Завантаження промокодів
        loadAdminPromos();
    }
    } catch(e) {
        console.error('showAdminTab error:', e);
        showToast('❌ Помилка: ' + e.message);
    }
}

function updateStatValue(id, value) {
    const element = document.getElementById(id);
    if (element) {
        element.textContent = value;
    }
}

function formatMoney(value) {
    return `${value.toFixed(2)} грн`;
}

function renderAdminProductsStats() {
    const list = Array.isArray(products.products) ? products.products : [];
    const total = list.length;
    const inStock = list.filter(p => (p.stockQuantity || 0) > 0).length;
    const out = list.filter(p => (p.stockQuantity || 0) <= 0).length;
    const stockTotal = list.reduce((sum, p) => sum + (p.stockQuantity || 0), 0);
    const stockBreakdown = buildStockBreakdown(list);

    updateStatValue('statProductsCount', total);
    updateStatValue('statProductsInStock', inStock);
    updateStatValue('statProductsOut', out);
    updateStatValue('statProductsStockTotal', stockTotal);
    updateStatValue('statStockBreakdownTotal', stockBreakdown.totalText);

    const breakdownElement = document.getElementById('statStockBreakdown');
    if (breakdownElement) {
        breakdownElement.innerHTML = stockBreakdown.lines.length
            ? stockBreakdown.lines.join('<br>')
            : 'Немає даних';
    }
}

function buildStockBreakdown(list) {
    const liquidByBrand = {};
    let disposablesStock = 0;

    list.forEach(product => {
        const stock = Number(product.stockQuantity) || 0;
        if (product.category === 'рідина') {
            const brand = product.brand || 'Інше';
            liquidByBrand[brand] = (liquidByBrand[brand] || 0) + stock;
        } else if (product.category === 'одноразки') {
            disposablesStock += stock;
        }
    });

    const brandLines = Object.entries(liquidByBrand)
        .sort((a, b) => b[1] - a[1])
        .map(([brand, stock]) => `${brand} - ${stock}`);

    if (disposablesStock > 0 || Object.keys(liquidByBrand).length === 0) {
        brandLines.push(`Одноразки - ${disposablesStock}`);
    }

    const totalStock = brandLines.reduce((sum, line) => {
        const match = line.match(/\-\s*(\d+)/);
        return sum + (match ? Number(match[1]) : 0);
    }, 0);

    return {
        totalText: `${totalStock} шт.`,
        lines: brandLines
    };
}

function renderAdminOrdersStats(orders) {
    const list = Array.isArray(orders) ? orders : [];
    const total = list.length;
    const paid = list.filter(o => o.isPaid).length;
    const unpaid = list.filter(o => !o.isPaid).length;
    const shipped = list.filter(o => o.trackingNumber).length;
    const revenue = list.filter(o => o.isPaid).reduce((sum, o) => sum + (Number(o.totalPrice) || 0), 0);
    const avg = paid ? revenue / paid : 0;
    const dayAgo = Date.now() - (24 * 60 * 60 * 1000);
    const weekAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
    const last24 = list.filter(o => new Date(o.createdAt).getTime() >= dayAgo).length;
    const last7 = list.filter(o => new Date(o.createdAt).getTime() >= weekAgo).length;
    const nova = list.filter(o => (o.deliveryAddress || '').includes('Нова Пошта')).length;
    const ukr = list.filter(o => (o.deliveryAddress || '').includes('Укрпошта')).length;

    updateStatValue('statOrdersCount', total);
    updateStatValue('statOrdersPaid', paid);
    updateStatValue('statOrdersUnpaid', unpaid);
    updateStatValue('statOrdersShipped', shipped);
    updateStatValue('statOrdersRevenue', formatMoney(revenue));
    updateStatValue('statOrdersAvg', formatMoney(avg));
    updateStatValue('statOrdersLast24', last24);
    updateStatValue('statOrdersLast7', last7);
    updateStatValue('statOrdersNova', nova);
    updateStatValue('statOrdersUkr', ukr);
}

function renderAdminClientsStats(clients) {
    const list = Array.isArray(clients) ? clients : [];
    const total = list.length;
    const ordersTotal = list.reduce((sum, client) => sum + (client.orders?.length || 0), 0);
    const clientsWithOrders = list.filter(client => (client.orders?.length || 0) > 0).length;
    const avgOrders = total ? ordersTotal / total : 0;
    const monthAgo = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const active = list.filter(client => {
        const orders = Array.isArray(client.orders) ? client.orders : [];
        return orders.some(order => {
            const createdAt = new Date(order.createdAt).getTime();
            return Number.isFinite(createdAt) && createdAt >= monthAgo;
        });
    }).length;

    updateStatValue('statClientsCount', total);
    updateStatValue('statClientsWithOrders', clientsWithOrders);
    updateStatValue('statClientsAvgOrders', avgOrders.toFixed(1));
}

function renderAdminPromosStats(promos) {
    const list = Array.isArray(promos) ? promos : [];
    const total = list.length;
    const active = list.filter(promo => promo.is_active).length;
    const used = list.reduce((sum, promo) => sum + (promo.used_count || 0), 0);

    updateStatValue('statPromosCount', total);
    updateStatValue('statPromosActive', active);
    updateStatValue('statPromosUsed', used);
}

async function loadAdminStats() {
    try {
        showLoading(true);
        const ordersUrl = CONFIG.API_URL + '/orders/admin/all';
        const clientsUrl = CONFIG.API_URL + '/users/all';
        const adminHeaders = getAdminHeaders();
        const [ordersResult, clientsResult, promosResult] = await Promise.allSettled([
            axios.get(ordersUrl, { headers: adminHeaders }),
            axios.get(clientsUrl, { headers: adminHeaders }),
            apiCall('GET', '/promocodes')
        ]);

        const orders = ordersResult.status === 'fulfilled' ? ordersResult.value.data : [];
        const clients = clientsResult.status === 'fulfilled' ? clientsResult.value.data : [];
        const promos = promosResult.status === 'fulfilled' ? promosResult.value : [];

        renderAdminProductsStats();
        renderAdminOrdersStats(orders || []);
        renderAdminClientsStats(clients || []);
        renderAdminPromosStats(promos || []);

        const failures = [ordersResult, clientsResult, promosResult].filter(r => r.status === 'rejected');
        if (failures.length === 3) {
            showToast('❌ Помилка завантаження статистики');
        } else if (failures.length > 0) {
            showToast('⚠️ Частина статистики не завантажена');
        }
    } catch (error) {
        console.error('Error loading admin stats:', error);
        showToast('❌ Помилка завантаження статистики');
    } finally {
        showLoading(false);
    }
}

window.toggleBrandField = function () {
    const catEl = document.getElementById('adminProductCategory');
    if (!catEl) return;
    const category = catEl.value;
    const subcategoryGroup = document.getElementById('subcategoryGroup');
    if (!subcategoryGroup) return;

    if (category) {
        subcategoryGroup.style.display = 'block';
        const selectedCat = CONFIG.CATEGORIES.find(c => c.id === category);
        const subcategorySelect = document.getElementById('adminProductSubcategory');
        if (subcategorySelect && selectedCat && selectedCat.subcats) {
            subcategorySelect.innerHTML = '<option value="">-- Вибери підкатегорію --</option>' +
                selectedCat.subcats.map(sub => '<option value="' + sub + '">' + sub + '</option>').join('');
        }
    } else {
        subcategoryGroup.style.display = 'none';
    }
}

// Обробка вибору фото (камера або галерея)
// Масив файлів для мультифото
let _adminPhotoFiles = [];

window.handleAdminMultiPhoto = function (input) {
    const files = Array.from(input.files);
    if (!files.length) return;

    // Максимум 5 фото
    const remaining = 5 - _adminPhotoFiles.length;
    const toAdd = files.slice(0, remaining);
    if (toAdd.length === 0) { showToast('Максимум 5 фото!'); return; }

    _adminPhotoFiles.push(...toAdd);
    renderAdminPhotoPreviews();
    input.value = ''; // Скидаємо input щоб можна було додати ще
}

window.removeAdminPhotoAt = function (index) {
    _adminPhotoFiles.splice(index, 1);
    renderAdminPhotoPreviews();
}

window.setAdminPhotoCover = function (index) {
    if (index === 0 || index >= _adminPhotoFiles.length) return;
    const [file] = _adminPhotoFiles.splice(index, 1);
    _adminPhotoFiles.unshift(file);
    renderAdminPhotoPreviews();
    showToast('✅ Обкладинку змінено');
}

function renderAdminPhotoPreviews() {
    const container = document.getElementById('adminPhotosPreview');
    if (!container) return;

    if (_adminPhotoFiles.length === 0) {
        container.innerHTML = '';
        return;
    }

    container.innerHTML = _adminPhotoFiles.map((file, i) => {
        const url = URL.createObjectURL(file);
        return `<div onclick="setAdminPhotoCover(${i})" style="position:relative;width:70px;height:70px;border-radius:10px;overflow:hidden;border:${i === 0 ? '2px solid var(--primary)' : '1px solid var(--border)'};cursor:pointer;" title="${i === 0 ? 'Обкладинка' : 'Натисни щоб зробити обкладинкою'}">
            <img src="${url}" style="width:100%;height:100%;object-fit:cover;">
            <button onclick="event.stopPropagation();removeAdminPhotoAt(${i})" style="position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:50%;background:rgba(0,0,0,0.6);color:#fff;border:none;font-size:12px;cursor:pointer;display:flex;align-items:center;justify-content:center;">✕</button>
            ${i === 0 ? '<div style="position:absolute;bottom:0;left:0;right:0;background:var(--primary);color:#000;font-size:9px;text-align:center;font-weight:700;padding:1px;">Обкладинка</div>' : ''}
        </div>`;
    }).join('');
}

window.removeAdminPhoto = function () {
    _adminPhotoFiles = [];
    renderAdminPhotoPreviews();
}

// ── Add Product Bottom Sheet ──
let _sheetStep = 0;
const SHEET_STEPS = 3;

window.openAddProductSheet = function () {
    _sheetStep = 0;
    _sheetUpdateUI();
    window._editingProductId = null;
    _sheetSubmitting = false;
    // Скидаємо форму
    ['adminProductName','adminProductPrice',
     'adminProductStock','adminProductDesc'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
    const catEl = document.getElementById('adminProductCategory');
    if (catEl) catEl.value = '';
    const subEl = document.getElementById('adminProductSubcategory');
    if (subEl) subEl.innerHTML = '<option value="">-- Вибери підкатегорію --</option>';
    const subGroup = document.getElementById('subcategoryGroup');
    if (subGroup) subGroup.style.display = 'none';
    removeAdminPhoto();
    _adminPhotoFiles = [];
    renderAdminPhotoPreviews();
    const title = document.querySelector('.add-product-sheet__title');
    if (title) title.textContent = '➕ Новий товар';
    const sheet = document.getElementById('addProductSheet');
    if (sheet) sheet.classList.add('open');
    // Заповнюємо категорії після відкриття
    setTimeout(() => { try { populateAdminCategorySelect(); } catch(e) {} }, 50);
}

window.closeAddProductSheet = function () {
    const sheet = document.getElementById('addProductSheet');
    if (sheet) sheet.classList.remove('open');
}

window.handleSheetBackdropClick = function (e) {
    if (e.target === document.getElementById('addProductSheet')) {
        closeAddProductSheet();
    }
}

let _sheetSubmitting = false;

window.sheetNextStep = async function () {
    // Валідація поточного кроку
    if (_sheetStep === 0) {
        const name = document.getElementById('adminProductName').value.trim();
        const price = document.getElementById('adminProductPrice').value;
        const cat = document.getElementById('adminProductCategory').value;
        if (!name) { showToast('Введи назву товару'); return; }
        if (!price || parseFloat(price) <= 0) { showToast('Введи ціну'); return; }
        if (!cat) { showToast('Вибери категорію'); return; }
    }
    if (_sheetStep < SHEET_STEPS - 1) {
        _sheetStep++;
        _sheetUpdateUI();
    } else {
        // Захист від подвійного натискання
        if (_sheetSubmitting) return;
        _sheetSubmitting = true;
        try {
            await addNewProduct();
        } catch(e) {
            console.error('Submit error:', e);
        } finally {
            _sheetSubmitting = false;
        }
    }
}

window.sheetPrevStep = function () {
    if (_sheetStep > 0) {
        _sheetStep--;
        _sheetUpdateUI();
    }
}

function _sheetUpdateUI() {
    // Кроки
    for (let i = 0; i < SHEET_STEPS; i++) {
        const step = document.getElementById('sheetStep' + i);
        const dot = document.getElementById('stepDot' + i);
        if (step) step.classList.toggle('active', i === _sheetStep);
        if (dot) {
            dot.classList.toggle('active', i === _sheetStep);
            dot.classList.toggle('done', i < _sheetStep);
        }
    }
    // Кнопки
    const btnBack = document.getElementById('sheetBtnBack');
    const btnNext = document.getElementById('sheetBtnNext');
    if (btnBack) btnBack.style.display = _sheetStep > 0 ? 'block' : 'none';
    if (btnNext) btnNext.textContent = _sheetStep === SHEET_STEPS - 1 ? '✅ Зберегти товар' : 'Далі →';
}

window.addNewProduct = async function () {
    const name = document.getElementById('adminProductName').value.trim();
    const price = parseFloat(document.getElementById('adminProductPrice').value);
    const category = document.getElementById('adminProductCategory').value;
    const subcategory = document.getElementById('adminProductSubcategory')?.value || '';
    const emoji = document.getElementById('adminProductEmoji')?.value?.trim() || '';
    const imageUrl = document.getElementById('adminProductImageUrl')?.value.trim() || '';
    // Беремо файли з мультифото масиву
    const imageFiles = _adminPhotoFiles.slice();
    const stockQuantity = parseInt(document.getElementById('adminProductStock').value) || 0;
    const description = document.getElementById('adminProductDesc').value.trim();

    if (!name || !price || !category) {
        showToast('Заповни назву, ціну та категорію!');
        return;
    }

    if (stockQuantity < 0) {
        showToast('Кількість не може бути від\'ємною!');
        return;
    }

    showLoading(true);

    try {
        let finalImageUrl = null;
        let allImageUrls = [];

        // Завантажуємо всі фото
        if (imageFiles.length > 0) {
            for (const file of imageFiles) {
                const formData = new FormData();
                formData.append('image', file);
                const uploadResponse = await fetch('/api/upload', { method: 'POST', body: formData });
                if (uploadResponse.ok) {
                    const uploadData = await uploadResponse.json();
                    allImageUrls.push(uploadData.url);
                }
            }
            finalImageUrl = allImageUrls[0] || null;
        } else if (imageUrl) {
            finalImageUrl = imageUrl;
            allImageUrls = [imageUrl];
        }

        const selectedCat = CONFIG.CATEGORIES.find(c => c.id === category);
        const finalEmoji = emoji || selectedCat?.emoji || '📦';

        const productPayload = {
            name,
            price,
            category: selectedCat?.name || category,
            subcategory,
            emoji: finalEmoji,
            image_url: finalImageUrl,
            images: allImageUrls.length > 0 ? allImageUrls : undefined,
            stock_quantity: stockQuantity,
            description,
            in_stock: true,
            broadcast: document.getElementById('adminBroadcastNewProduct')?.checked !== false
        };

        let newProduct;
        if (window._editingProductId) {
            // Оновлення існуючого товару
            newProduct = await apiCall('PUT', `/products/${window._editingProductId}`, productPayload);
            const idx = products.products.findIndex(p => p.id === window._editingProductId);
            if (idx >= 0) products.products[idx] = newProduct;
            showToast('✅ Товар оновлено!');
            window._editingProductId = null;
        } else {
            // Створення нового
            newProduct = await apiCall('POST', '/products', productPayload);
            products.products.push(newProduct);
            showToast('✅ Товар додано успішно!');
        }

        // Очистка форми (null-safe)
        ['adminProductName','adminProductPrice','adminProductCategory',
         'adminProductSubcategory','adminProductStock','adminProductDesc'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        _adminPhotoFiles = [];
        renderAdminPhotoPreviews();
        const subGrp = document.getElementById('subcategoryGroup');
        if (subGrp) subGrp.style.display = 'none';

        closeAddProductSheet();
        showAdminTab('products');
    } catch (error) {
        showToast(`❌ Помилка: ${error.message}`);
    } finally {
        showLoading(false);
    }
}

// Debounce для уникнення зайвих запитів
let stockUpdateTimeout = null;

window.updateStock = async function (productId, newStock) {
    // Спочатку оновлюємо локально для миттєвого відображення
    const product = products.products.find(p => p.id === productId);
    if (product) {
        product.stockQuantity = parseInt(newStock);
        product.inStock = parseInt(newStock) > 0;
    }

    // Очищаємо попередній таймер
    if (stockUpdateTimeout) {
        clearTimeout(stockUpdateTimeout);
    }

    // Встановлюємо новий таймер для відправки на сервер
    stockUpdateTimeout = setTimeout(async () => {
        try {
            const stock = parseInt(newStock);
            if (stock < 0) {
                showToast('Кількість не може бути від\'ємною!');
                return;
            }

            await apiCall('PUT', `/products/${productId}/stock`, { stock_quantity: stock });
            showToast('✅ Кількість оновлено!');
        } catch (error) {
            console.error('Error updating stock:', error);
            showToast(`❌ Помилка: ${error.message}`);
        }
    }, 1000); // Чекаємо 1 секунду після останнього введення
}

window.editProductImage = function (productId) {
    const imageUrl = prompt('Введи URL фотографії:');
    if (!imageUrl) return;

    window.updateProductImage(productId, imageUrl);
}

window.updateProductImage = async function (productId, imageUrl) {
    try {
        await apiCall('PUT', `/products/${productId}/image`, { imageUrl });

        // Оновлюємо локальні дані
        const product = products.products.find(p => p.id === productId);
        if (product) {
            product.imageUrl = imageUrl;
        }

        showToast('✅ Фото оновлено!');
        showAdminTab('products');
    } catch (error) {
        console.error('Error updating image:', error);
        showToast(`❌ Помилка: ${error.message}`);
    }
}

// Редагування товару — відкриває bottom sheet з заповненими полями
window.editProductFull = function (productId) {
    const product = products.products.find(p => p.id === productId);
    if (!product) { showToast('Товар не знайдено'); return; }

    // Відкриваємо sheet
    _sheetStep = 0;
    _sheetUpdateUI();
    _adminPhotoFiles = [];
    renderAdminPhotoPreviews();

    // Заповнюємо категорії
    try { populateAdminCategorySelect(); } catch(e) {}

    // Заповнюємо поля
    setTimeout(() => {
        const nameEl = document.getElementById('adminProductName');
        const priceEl = document.getElementById('adminProductPrice');
        const catEl = document.getElementById('adminProductCategory');
        const stockEl = document.getElementById('adminProductStock');
        const descEl = document.getElementById('adminProductDesc');

        if (nameEl) nameEl.value = product.name || '';
        if (priceEl) priceEl.value = product.price || '';
        if (stockEl) stockEl.value = product.stockQuantity || 0;
        if (descEl) descEl.value = product.description || '';

        // Категорія
        if (catEl) {
            // Шукаємо id категорії по назві
            const cat = CONFIG.CATEGORIES.find(c => c.name === product.category || c.id === product.category);
            if (cat) {
                catEl.value = cat.id;
                toggleBrandField();
            }
        }
    }, 100);

    // Зберігаємо ID товару для оновлення замість створення
    window._editingProductId = productId;

    const sheet = document.getElementById('addProductSheet');
    if (sheet) sheet.classList.add('open');

    // Змінюємо заголовок
    const title = document.querySelector('.add-product-sheet__title');
    if (title) title.textContent = '✏️ Редагувати товар';
}

window.deleteProduct = async function (productId) {
    if (!confirm('Ти впевнений що хочеш видалити цей товар?')) return;

    showLoading(true);

    try {
        console.log('Deleting product:', productId);
        await apiCall('DELETE', `/products/${productId}`);
        products.products = products.products.filter(p => p.id !== productId);
        showToast('✅ Товар успішно видалено!');
        showAdminTab('products');
    } catch (error) {
        console.error('Delete error:', error);
        showToast(`❌ Помилка видалення: ${error.message}`);
    } finally {
        showLoading(false);
    }
}

async function loadAdminOrders(filter = 'all') {
    try {
        const url = CONFIG.API_URL + '/orders/admin/all';
        const adminHeaders = getAdminHeaders();
        const response = await axios.get(url, { headers: adminHeaders });
        let orders = response.data;
        const ordersList = document.getElementById('adminOrdersList');

        // Фільтрація
        if (filter === 'unpaid') orders = orders.filter(o => !o.isPaid);
        else if (filter === 'paid') orders = orders.filter(o => o.isPaid && !o.trackingNumber);
        else if (filter === 'shipped') orders = orders.filter(o => o.trackingNumber);

        if (!orders || orders.length === 0) {
            ordersList.innerHTML = '<p style="text-align:center;padding:20px;color:var(--text-light);">Замовлень не знайдено</p>';
            return;
        }

        ordersList.innerHTML = orders.map(order => {
            const isPaid = order.isPaid;
            const isConfirmed = order.status === 'confirmed';
            const orderId = order.id;
            const telegramId = order.telegramId || order.telegram_id;

            // Ім'я клієнта
            const u = order.user;
            const clientName = u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || `ID: ${telegramId}` : `ID: ${telegramId}`;
            const clientUsername = u?.username;
            const clientDisplay = clientUsername ? `${clientName} (@${clientUsername})` : clientName;

            // Колір рамки і бейджа
            const hasTracking = !!order.trackingNumber;
            const borderColor = hasTracking ? '#8e44ad' : (isPaid ? '#27ae60' : '#e74c3c');
            const statusBg = hasTracking ? 'rgba(142,68,173,0.08)' : (isPaid ? 'rgba(39,174,96,0.1)' : 'rgba(231,76,60,0.08)');
            const paidBadge = hasTracking
                ? `<span style="padding:4px 12px;background:#8e44ad;color:#fff;border-radius:999px;font-size:11px;font-weight:700;">📦 Відправлено</span>`
                : isPaid
                ? '<span style="padding:4px 12px;background:#27ae60;color:#fff;border-radius:999px;font-size:11px;font-weight:700;">✅ Оплачено</span>'
                : '<span style="padding:4px 12px;background:#e74c3c;color:#fff;border-radius:999px;font-size:11px;font-weight:700;">🔴 Не оплачено</span>';

            const statusBadge = isConfirmed
                ? '<span style="padding:4px 10px;background:#27ae60;color:#fff;border-radius:999px;font-size:11px;">✅ Підтверджено</span>'
                : '<span style="padding:4px 10px;background:#f39c12;color:#fff;border-radius:999px;font-size:11px;">⏳ Очікує</span>';

            // Товари
            let itemsHtml = '';
            try {
                const items = Array.isArray(order.items) ? order.items : JSON.parse(order.items || '[]');
                itemsHtml = items.map(item => {
                    const pid = item.product_id || item.productId;
                    const name = item.name || (pid ? products.getProductById(pid)?.name : null) || `Товар #${pid}`;
                    return `<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0;">
                        <span>${name} x${item.quantity}</span>
                        <span>${((item.price || 0) * item.quantity).toFixed(2)} грн</span>
                    </div>`;
                }).join('');
            } catch(e) { itemsHtml = '<div style="font-size:12px;color:var(--text-light);">Товари не вказані</div>'; }

            const deliveryInfo = order.deliveryAddress
                ? `<div style="font-size:12px;margin-top:4px;">🚚 ${order.deliveryAddress}</div>`
                : order.pickupLocation
                ? `<div style="font-size:12px;margin-top:4px;">📍 ${order.pickupLocation}</div>`
                : '';

            // Кнопка написати — через username або через adminStates бота
            const writeBtn = clientUsername
                ? `<button onclick="window.Telegram?.WebApp?.openTelegramLink('https://t.me/${clientUsername}')||window.open('https://t.me/${clientUsername}','_blank')" style="margin-left:6px;padding:3px 8px;background:#4a90e2;color:#fff;border:none;border-radius:6px;font-size:11px;cursor:pointer;">💬 Написати</button>`
                : telegramId
                ? `<button onclick="openAdminChat('${telegramId}')" style="margin-left:6px;padding:3px 8px;background:#4a90e2;color:#fff;border:none;border-radius:6px;font-size:11px;cursor:pointer;">💬 Написати</button>`
                : '';

            return `
            <div style="background:var(--surface);border-radius:14px;margin-bottom:14px;overflow:hidden;box-shadow:var(--shadow);border-left:4px solid ${borderColor};">
                <div style="padding:12px 14px;background:${statusBg};display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
                    <div>
                        <span style="font-weight:700;font-size:14px;">#${order.orderNumber}</span>
                        <span style="font-size:11px;color:var(--text-light);margin-left:8px;">${new Date(order.createdAt).toLocaleString('uk-UA')}</span>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">${paidBadge} ${statusBadge}</div>
                </div>
                <div style="padding:12px 14px;">
                    <div style="font-size:12px;color:var(--text-light);margin-bottom:8px;">
                        👤 <b>${clientDisplay}</b>${writeBtn}
                    </div>
                    <div style="border-top:1px solid var(--border);padding-top:8px;margin-bottom:8px;">${itemsHtml}</div>
                    <div style="display:flex;justify-content:space-between;align-items:center;">
                        <span style="font-size:12px;color:var(--text-light);">💳 ${getPaymentMethodName(order.paymentMethod)}</span>
                        <span style="font-size:15px;font-weight:700;color:var(--primary-strong);">${(order.totalPrice || 0).toFixed(2)} грн</span>
                    </div>
                    ${deliveryInfo}
                    ${order.trackingNumber ? `<div style="font-size:12px;margin-top:6px;padding:6px 10px;background:rgba(142,68,173,0.1);border-radius:8px;color:#8e44ad;font-weight:600;">🔢 ТТН: ${order.trackingNumber}</div>` : ''}
                    ${order.customerNotes ? `<div style="font-size:12px;margin-top:4px;color:var(--text-light);">📝 ${order.customerNotes}</div>` : ''}
                    ${order.screenshotUrl ? `
                    <div style="margin-top:10px;">
                        <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:#2980b9;">💳 Скріншот оплати:</div>
                        <img src="${order.screenshotUrl}" style="width:100%;max-height:200px;object-fit:contain;border-radius:10px;border:1px solid var(--border);cursor:pointer;" onclick="window.open('${order.screenshotUrl}','_blank')" onerror="this.parentElement.style.display='none'">
                    </div>` : ''}
                    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
                        ${!isConfirmed && orderId ? `<button onclick="confirmAdminOrder(${orderId})" style="padding:8px 14px;background:#27ae60;color:#fff;border:none;border-radius:999px;cursor:pointer;font-size:12px;font-weight:600;">✅ Підтвердити</button>` : ''}
                        ${!isPaid && orderId ? `<button onclick="markOrderPaid(${orderId})" style="padding:8px 14px;background:#2980b9;color:#fff;border:none;border-radius:999px;cursor:pointer;font-size:12px;font-weight:600;">💳 Оплачено</button>` : ''}
                        ${isPaid && orderId ? `<button onclick="showSendTrackingForm(${orderId},'${telegramId}','${order.orderNumber}')" style="padding:8px 14px;background:#8e44ad;color:#fff;border:none;border-radius:999px;cursor:pointer;font-size:12px;font-weight:600;">📦 Відправити</button>` : ''}
                        ${orderId ? `<button onclick="deleteOrder(${orderId})" style="padding:8px 14px;background:#e74c3c;color:#fff;border:none;border-radius:999px;cursor:pointer;font-size:12px;font-weight:600;">🗑️</button>` : ''}
                    </div>
                    <div id="trackingForm_${orderId}" style="display:none;margin-top:10px;padding:12px;background:var(--light);border-radius:10px;border:1px solid var(--border);">
                        <div style="font-size:13px;font-weight:600;margin-bottom:8px;">📦 Відправка замовлення</div>
                        <select id="trackService_${orderId}" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;font-size:13px;">
                            <option value="nova_poshta">🟡 Нова Пошта</option>
                            <option value="ukr_poshta">🔵 Укрпошта</option>
                        </select>
                        <input type="text" id="trackNumber_${orderId}" placeholder="Номер ТТН" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;font-size:13px;box-sizing:border-box;">
                        <button onclick="sendOrderTracking(${orderId},'${telegramId}','${order.orderNumber}')" style="width:100%;padding:10px;background:#8e44ad;color:#fff;border:none;border-radius:999px;font-size:13px;font-weight:600;cursor:pointer;">✅ Відправити клієнту</button>
                        <div id="trackResult_${orderId}" style="font-size:12px;text-align:center;margin-top:6px;"></div>
                    </div>
                </div>
            </div>`;
        }).join('');
    } catch (error) {
        console.error('Error loading orders:', error);
        document.getElementById('adminOrdersList').innerHTML = `<p>❌ Помилка завантаження: ${error.message}</p>`;
    }
}

// Завантаження клієнтів для селекту повідомлень
async function loadClientsForMessages() {
    try {
        const adminId = getCurrentTelegramId();
        const response = await axios.get(CONFIG.API_URL + '/users/all', {
            headers: { adminId: adminId }
        });
        const clients = response.data || [];
        const sel = document.getElementById('messageClientSelect');
        if (!sel) return;
        sel.innerHTML = '<option value="">-- Вибери клієнта --</option>';
        clients.forEach(u => {
            const opt = document.createElement('option');
            opt.value = u.telegramId;
            opt.textContent = (u.username ? '@' + u.username : (u.firstName || 'Клієнт')) + ' (ID: ' + u.telegramId + ')';
            sel.appendChild(opt);
        });
    } catch (e) {
        console.error('loadClientsForMessages error:', e);
    }
}

window.selectClient = function(telegramId) {
    const input = document.getElementById('messageClientId');
    if (input && telegramId) input.value = telegramId;
}

async function loadAdminPromos() {
    try {
        const promos = await apiCall('GET', '/promocodes');
        const promosList = document.getElementById('adminPromosList');

        if (promos.length === 0) {
            promosList.innerHTML = '<p>Промокодів не знайдено</p>';
            return;
        }

        promosList.innerHTML = promos.map(promo => `
            <div style="background: var(--light); padding: 12px; border-radius: 8px; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
                <div>
                    <strong>${promo.code}</strong>
                    <div style="font-size: 12px; color: var(--text-light);">
                        ${promo.discount_type === 'percent' ? promo.discount_value + '%' : promo.discount_value + ' грн'}
                        | Використано: ${promo.used_count}/${promo.max_uses || '∞'}
                        | ${promo.is_active ? '✅ Активно' : '❌ Неактивно'}
                    </div>
                </div>
                <button class="btn-small" style="background: #ff6b6b;" onclick="deletePromo('${promo.code}')">🗑️</button>
            </div>
        `).join('');
    } catch (error) {
        console.error('Error loading promos:', error);
        document.getElementById('adminPromosList').innerHTML = '<p>❌ Помилка завантаження</p>';
    }
}

window.addNewPromo = async function () {
    const code = document.getElementById('adminPromoCode').value.trim().toUpperCase();
    const discountType = document.getElementById('adminPromoType').value;
    const discountValue = parseFloat(document.getElementById('adminPromoValue').value);

    if (!code || !discountValue) {
        showToast('Заповни всі поля!');
        return;
    }

    showLoading(true);

    try {
        await apiCall('POST', '/promocodes', {
            code,
            discount_type: discountType,
            discount_value: discountValue,
            max_uses: null,
            min_purchase: 0,
            is_active: true
        });

        showToast('✅ Промокод додано!');

        // Очистка форми
        document.getElementById('adminPromoCode').value = '';
        document.getElementById('adminPromoValue').value = '';

        showAdminTab('promocodes');
    } catch (error) {
        showToast(`❌ Помилка: ${error.message}`);
    } finally {
        showLoading(false);
    }
}

// Функції для клієнтів в адмін панелі
window.loadAdminClients = async function (sortBy = 'lastOrder') {
    try {
        console.log('📥 Loading clients from API...');
        const url = CONFIG.API_URL + '/users/all';
        const adminHeaders = getAdminHeaders();
        const response = await axios.get(url, { headers: adminHeaders });
        let clients = response.data;
        console.log('✅ Clients loaded:', clients);

        // Sort clients based on selected option
        if (clients && Array.isArray(clients)) {
            clients = clients.sort((a, b) => {
                switch (sortBy) {
                    case 'lastOrder':
                        // Sort by last order date (newest first)
                        const dateA = a.orders?.[0]?.createdAt ? new Date(a.orders[0].createdAt) : new Date(0);
                        const dateB = b.orders?.[0]?.createdAt ? new Date(b.orders[0].createdAt) : new Date(0);
                        return dateB - dateA;

                    case 'newest':
                        // Sort by registration date (newest first)
                        const regDateA = new Date(a.createdAt || 0);
                        const regDateB = new Date(b.createdAt || 0);
                        return regDateB - regDateA;

                    case 'mostOrders':
                        // Sort by number of orders (most first)
                        const ordersA = a.orders?.length || 0;
                        const ordersB = b.orders?.length || 0;
                        return ordersB - ordersA;

                    case 'name':
                        // Sort by name (A-Z)
                        const nameA = (a.firstName || a.first_name || 'Невідомий').toLowerCase();
                        const nameB = (b.firstName || b.first_name || 'Невідомий').toLowerCase();
                        return nameA.localeCompare(nameB);

                    default:
                        return 0;
                }
            });
        }

        // Restore sort selection if switching tabs
        const sortSelect = document.getElementById('clientsSortSelect');
        if (sortSelect && sortSelect.value !== sortBy) {
            sortSelect.value = sortBy;
        }

        const clientsList = document.getElementById('adminClientsList');

        if (!clients || clients.length === 0) {
            clientsList.innerHTML = '<p>Клієнтів не знайдено</p>';
            return;
        }

        clientsList.innerHTML = clients.map(client => {
            const username = client.username ? `@${client.username}` : '';
            const firstName = client.first_name || client.firstName || 'Невідомий';
            const ordersCount = client.orders?.length || 0;
            const lastOrder = client.orders?.[0];

            return `
            <div onclick="showClientDetails('${client.telegramId}')" style="background: var(--light); padding: 16px; border-radius: 8px; margin-bottom: 12px; cursor: pointer; transition: all 0.2s ease;" onmouseover="this.style.background='#e0e0e0'" onmouseout="this.style.background='var(--light)'">
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div style="flex: 1;">
                        <div style="font-size: 16px; font-weight: 600; margin-bottom: 4px;">
                            👤 ${firstName} ${username}
                        </div>
                        <div style="font-size: 13px; color: var(--text-light);">
                            🆔 ${client.telegramId}<br>
                            📦 Замовлень: <strong>${ordersCount}</strong>
                            ${lastOrder ? `<br>📅 Останнє: ${new Date(lastOrder.createdAt).toLocaleDateString('uk-UA')}` : ''}
                        </div>
                    </div>
                    <div style="display: flex; gap: 8px; align-items: center;">
                        <button onclick="event.stopPropagation(); deleteClient('${client.telegramId}')" title="Видалити клієнта" style="background: #ff6b6b; color: white; border: none; border-radius: 6px; padding: 6px 10px; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; min-width: 110px; justify-content: center;">🗑️ Видалити</button>
                        <div style="font-size: 20px;">→</div>
                    </div>
                </div>
            </div>
        `}).join('');
    } catch (error) {
        console.error('Error loading clients:', error);
        document.getElementById('adminClientsList').innerHTML = `<p>❌ Помилка завантаження: ${error.message}</p>`;
    }
}

window.showClientDetails = async function (telegramId) {
    try {
        showLoading(true);
        const clientId = String(telegramId);
        const adminHeaders = getAdminHeaders();

        const [ordersResp, clientsResp] = await Promise.all([
            axios.get(CONFIG.API_URL + `/users/${clientId}/orders`, { headers: adminHeaders }),
            axios.get(CONFIG.API_URL + '/users/all', { headers: adminHeaders })
        ]);

        const orders = ordersResp.data;
        const clients = clientsResp.data;
        const client = clients.find(c => String(c.telegramId) === clientId);

        const username = client?.username ? `@${client.username}` : '';
        const firstName = client?.firstName || client?.first_name || 'Клієнт';
        document.getElementById('clientModalTitle').textContent = `${firstName} ${username}`;

        const modalContent = document.getElementById('clientModalContent');

        const statsHtml = `
            <div style="padding:12px;background:var(--light);border-radius:10px;margin-bottom:14px;">
                <div style="display:flex;justify-content:space-between;font-size:13px;">
                    <span>📦 Замовлень: <b>${orders.length}</b></span>
                    <span>💰 Сума: <b>${orders.reduce((s, o) => s + (o.totalPrice || 0), 0).toFixed(2)} грн</b></span>
                </div>
            </div>`;

        if (!orders || orders.length === 0) {
            modalContent.innerHTML = statsHtml + '<p style="text-align:center;color:var(--text-light);">Немає замовлень</p>';
        } else {
            const ordersHtml = orders.map(order => {
                const isPaid = order.isPaid;
                const hasTracking = !!order.trackingNumber;
                const borderColor = hasTracking ? '#8e44ad' : (isPaid ? '#27ae60' : '#e74c3c');
                const badge = hasTracking ? '📦 Відправлено' : (isPaid ? '✅ Оплачено' : '🔴 Не оплачено');
                const badgeBg = hasTracking ? '#8e44ad' : (isPaid ? '#27ae60' : '#e74c3c');

                let itemsHtml = '';
                try {
                    const items = Array.isArray(order.items) ? order.items : JSON.parse(order.items || '[]');
                    itemsHtml = items.map(item => `<div style="font-size:12px;padding:2px 0;">${item.name || 'Товар'} x${item.quantity} — ${((item.price||0)*item.quantity).toFixed(2)} грн</div>`).join('');
                } catch(e) {}

                return `
                <div style="border-left:3px solid ${borderColor};border-radius:10px;padding:12px;margin-bottom:10px;background:var(--surface);box-shadow:0 1px 4px rgba(0,0,0,0.06);">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                        <span style="font-weight:700;font-size:13px;">#${order.orderNumber}</span>
                        <span style="padding:3px 10px;background:${badgeBg};color:#fff;border-radius:999px;font-size:10px;font-weight:700;">${badge}</span>
                    </div>
                    <div style="font-size:11px;color:var(--text-light);margin-bottom:6px;">${new Date(order.createdAt).toLocaleString('uk-UA')}</div>
                    ${itemsHtml}
                    <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:12px;">
                        <span>💳 ${getPaymentMethodName(order.paymentMethod)}</span>
                        <span style="font-weight:700;">${(order.totalPrice||0).toFixed(2)} грн</span>
                    </div>
                    ${order.deliveryAddress ? `<div style="font-size:11px;margin-top:4px;color:var(--text-light);">🚚 ${order.deliveryAddress}</div>` : ''}
                    ${order.trackingNumber ? `<div style="font-size:11px;margin-top:4px;padding:4px 8px;background:rgba(142,68,173,0.1);border-radius:6px;color:#8e44ad;font-weight:600;">🔢 ТТН: ${order.trackingNumber}</div>` : ''}
                </div>`;
            }).join('');

            modalContent.innerHTML = statsHtml + ordersHtml + `
                <button onclick="deleteClient('${clientId}')" style="width:100%;margin-top:12px;padding:12px;background:#ff6b6b;color:#fff;border:none;border-radius:999px;font-size:14px;cursor:pointer;font-weight:600;">🗑️ Видалити клієнта</button>`;
        }

        document.getElementById('clientDetailsModal').style.display = 'flex';
    } catch (error) {
        console.error('Error loading client details:', error);
        showToast('❌ Помилка завантаження');
    } finally {
        showLoading(false);
    }
}

window.closeClientModal = function () {
    document.getElementById('clientDetailsModal').style.display = 'none';
}

window.openClientChat = function (telegramId) {
    try {
        const url = `tg://user?id=${telegramId}`;
        console.log('🔗 Opening chat with:', telegramId);

        // Try Telegram Web App API first
        if (window.Telegram && window.Telegram.WebApp) {
            window.Telegram.WebApp.openLink(url);
        } else {
            // Fallback to direct link
            window.open(url);
        }
    } catch (error) {
        console.error('Error opening client chat:', error);
        showToast('❌ Помилка: не вдалося відкрити чат з клієнтом');
    }
}

window.deleteClient = async function (telegramId) {
    if (!confirm(`⚠️ Ви впевнені що хочете видалити цього клієнта та всі його дані? Це не можна відмінити!`)) {
        return;
    }

    try {
        showLoading(true);
        const url = CONFIG.API_URL + `/users/${telegramId}`;
        const adminHeaders = getAdminHeaders();
        const response = await axios.delete(url, { headers: adminHeaders });

        console.log('✅ Client deleted:', response.data);
        showToast('✅ Клієнт видалено з бази даних');

        // Закрити modal
        closeClientModal();

        // Перезавантажити список клієнтів
        setTimeout(() => {
            loadAdminClients();
        }, 500);
    } catch (error) {
        console.error('Error deleting client:', error);
        const errorMsg = error.response?.data?.error || error.message;
        showToast(`❌ Помилка видалення: ${errorMsg}`);
    } finally {
        showLoading(false);
    }
}

// Export all clients to Telegram
window.exportClientsToBot = async function () {
    if (!confirm('📤 Експортувати всіх клієнтів в Telegram?')) {
        return;
    }

    try {
        showLoading(true);
        const url = CONFIG.API_URL + '/admin/export-clients';
        const adminHeaders = getAdminHeaders();

        const response = await axios.post(url, {}, { headers: adminHeaders });

        console.log('✅ Export response:', response.data);
        showToast(`✅ Експортовано ${response.data.count} клієнтів!`);
    } catch (error) {
        console.error('Error exporting clients:', error);
        const errorMsg = error.response?.data?.error || error.message;
        showToast(`❌ Помилка експорту: ${errorMsg}`);
    } finally {
        showLoading(false);
    }
}

// Функції для меню каталогу з вибором категорії
window.selectCategory = function (categoryId) {
    const categoryMenu = document.getElementById('categoryMenu');
    const productsView = document.getElementById('productsView');

    categoryMenu.style.display = 'none';
    productsView.classList.remove('products-view-hidden');

    // "Всі товари" — показуємо все
    if (categoryId === 'all') {
        products.filteredProducts = products.sortByAvailability([...products.products]);
        products.renderProducts();
        return;
    }

    // Знаходимо категорію в CONFIG
    const category = CONFIG.CATEGORIES.find(c => c.id === categoryId);
    if (!category) {
        console.error('Category not found:', categoryId);
        return;
    }

    // Фільтруємо товари по категорії (порівнюємо і name і id)
    const filtered = products.products.filter(p => 
        p.category === category.name || p.category === categoryId
    );
    products.filteredProducts = products.sortByAvailability(filtered);
    products.renderProducts();
}

window.selectSubcategory = function (subcategory) {
    const productsView = document.getElementById('productsView');
    
    // Фільтруємо товари по підкатегорії
    const filtered = products.products.filter(p => 
        p.subcategory === subcategory || p.brand === subcategory
    );
    const finalList = filtered.length ? filtered : products.products;
    products.filteredProducts = products.sortByAvailability(finalList);
    products.renderProducts();
}

window.goBackToCategory = function () {
    const categoryMenu = document.getElementById('categoryMenu');
    const productsView = document.getElementById('productsView');

    productsView.classList.add('products-view-hidden');
    categoryMenu.style.display = 'grid';
}

window.goBackToCatalog = function () {
    const categoryMenu = document.getElementById('categoryMenu');
    const productsView = document.getElementById('productsView');

    categoryMenu.style.display = 'grid';
    productsView.classList.add('products-view-hidden');
}

// Приховуємо кнопку адмін панелі для не-адміна
window.checkAndHideAdminButton = function () {
    const adminBtn = document.getElementById('adminBtn');
    if (adminBtn) {
        const isAdmin = isCurrentUserAdmin();
        adminBtn.style.display = isAdmin ? 'flex' : 'none';
    }
}

// =============================================
// API Functions (from api.js)
// =============================================

// Функція для отримання даних користувача від Telegram
window.initTelegramUser = async function () {
    if (!window.Telegram?.WebApp) {
        console.warn('Telegram Web App not available');
        blockNonTelegramAccess();
        return;
    }

    const webApp = window.Telegram.WebApp;

    // Чекаємо поки WebApp буде готовий
    webApp.ready();

    // Додаємо невеликий delay щоб переконатися що всі дані завантажені
    await new Promise(resolve => setTimeout(resolve, 100));

    const user = webApp.initDataUnsafe?.user;

    if (!user) {
        console.warn('No Telegram user in initDataUnsafe');
        blockNonTelegramAccess();
        return;
    }

    console.log('✅ Telegram user initialized:', user);

    // Зберігання даних користувача
    localStorage.setItem('telegramUser', JSON.stringify(user));

    try {
        // Створення або отримання користувача на backend
        const userData = await apiCall('GET', `/users/${user.id}`);
        localStorage.setItem('currentUser', JSON.stringify(userData));
    } catch (error) {
        console.error('Error initializing user:', error);
        // Якщо помилка, все одно зберігаємо базові дані
        localStorage.setItem('currentUser', JSON.stringify({
            telegram_id: user.id,
            id: user.id,
            username: user.username,
            first_name: user.first_name
        }));
    }

    // Налаштування Telegram Web App (ready вже викликано вище)
    webApp.expand();
    webApp.headerColor = '#ff6b6b';
    webApp.backgroundColor = '#ffffff';

    // Re-check admin button visibility after user data is loaded
    if (typeof checkAndHideAdminButton === 'function') {
        checkAndHideAdminButton();
    }
}

// Управління доставкою/самовивізом
window.toggleDeliveryLocation = function () {
    const deliveryType = document.querySelector('input[name="deliveryType"]:checked')?.value;

    // Ховаємо всі групи
    ['novaPoshtaGroup', 'ukrPoshtaGroup'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });

    localStorage.setItem('vaper_delivery_type', deliveryType || '');

    if (deliveryType === 'nova_poshta') {
        const g = document.getElementById('novaPoshtaGroup');
        if (g) g.style.display = 'block';
    } else if (deliveryType === 'ukr_poshta') {
        const g = document.getElementById('ukrPoshtaGroup');
        if (g) g.style.display = 'block';
    }
}

window.requestLocation = function () {
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(async (position) => {
            const lat = position.coords.latitude;
            const lon = position.coords.longitude;

            showToast('📍 Локація отримана! Визначаю адресу...');

            try {
                const response = await axios.get('/api/reverse-geocode', {
                    params: { lat, lon }
                });

                const address = response.data.displayName || `${lat}, ${lon}`;
                document.getElementById('deliveryAddress').value = address;
                showToast('✅ Адреса визначена!');
                scheduleDeliveryEstimate(address);
            } catch (error) {
                console.error('Error reverse geocoding:', error);
                // Fallback до координат
                document.getElementById('deliveryAddress').value = `${lat}, ${lon}`;
                showToast('⚠️ Адреса визначена за координатами');
                scheduleDeliveryEstimate(`${lat}, ${lon}`);
            }
        });
    } else {
        showToast('❌ Геолокація не підтримується');
    }
}

function setDeliveryEstimateMessage(message, isError = false) {
    const estimateEl = document.getElementById('deliveryEstimate');
    const summaryEl = document.getElementById('deliveryEstimateSummary');
    const targets = [estimateEl, summaryEl].filter(Boolean);

    targets.forEach(target => {
        if (!message) {
            target.textContent = '';
            target.style.display = 'none';
            target.classList.remove('error');
            return;
        }

        target.textContent = message;
        target.style.display = 'block';
        target.classList.toggle('error', isError);
    });
}

function clearDeliveryEstimate() {
    lastDeliveryEstimateAddress = '';
    lastDeliveryEstimate = null;
    localStorage.removeItem('vaper_delivery_fee_estimate');
    localStorage.removeItem('vaper_delivery_address');
    setDeliveryEstimateMessage('');
    cart.updateCartSummary();
    if (typeof window.displayCheckoutItems === 'function') {
        window.displayCheckoutItems();
    }
}

function buildDeliveryEstimateText(estimate) {
    const fee = Number(estimate?.fee);
    if (!Number.isFinite(fee)) {
        return null;
    }
    return `🚚 Орієнтовна доставка: ${fee.toFixed(2)} грн. Але потрібно уточнити у адміна.`;
}

async function requestDeliveryEstimate(address) {
    if (!address || address.length < 5) {
        clearDeliveryEstimate();
        return;
    }

    if (address === lastDeliveryEstimateAddress && lastDeliveryEstimate) {
        const cachedText = buildDeliveryEstimateText(lastDeliveryEstimate);
        if (cachedText) {
            setDeliveryEstimateMessage(cachedText);
        }
        cart.updateCartSummary();
        if (typeof window.displayCheckoutItems === 'function') {
            window.displayCheckoutItems();
        }
        return;
    }

    setDeliveryEstimateMessage('Рахую приблизну ціну доставки...');

    try {
        const response = await apiCall('GET', `/delivery/estimate?address=${encodeURIComponent(address)}`);
        if (response?.out_of_area) {
            lastDeliveryEstimateAddress = '';
            lastDeliveryEstimate = null;
            localStorage.removeItem('vaper_delivery_fee_estimate');
            localStorage.removeItem('vaper_delivery_address');
            setDeliveryEstimateMessage(response.message || 'Доставка тільки по Вроцлаву. Уточніть у власника.', true);
            cart.updateCartSummary();
            if (typeof window.displayCheckoutItems === 'function') {
                window.displayCheckoutItems();
            }
            return;
        }

        lastDeliveryEstimateAddress = address;
        lastDeliveryEstimate = response;
        if (Number.isFinite(response?.fee)) {
            localStorage.setItem('vaper_delivery_fee_estimate', response.fee);
            localStorage.setItem('vaper_delivery_address', address);
        }
        const text = buildDeliveryEstimateText(response) || 'Не вдалося отримати ціну доставки.';
        setDeliveryEstimateMessage(text, !buildDeliveryEstimateText(response));
        cart.updateCartSummary();
        if (typeof window.displayCheckoutItems === 'function') {
            window.displayCheckoutItems();
        }
    } catch (error) {
        console.error('Delivery estimate error:', error);
        setDeliveryEstimateMessage('Не вдалося розрахувати доставку. Уточніть у адміна.', true);
        localStorage.removeItem('vaper_delivery_fee_estimate');
        localStorage.removeItem('vaper_delivery_address');
        cart.updateCartSummary();
        if (typeof window.displayCheckoutItems === 'function') {
            window.displayCheckoutItems();
        }
    }
}

function scheduleDeliveryEstimate(address) {
    const deliveryType = document.querySelector('input[name="deliveryType"]:checked')?.value;
    if (deliveryType !== 'delivery') {
        clearDeliveryEstimate();
        return;
    }

    if (deliveryEstimateTimeout) {
        clearTimeout(deliveryEstimateTimeout);
    }

    deliveryEstimateTimeout = setTimeout(() => {
        requestDeliveryEstimate(address);
    }, 600);
}

// Функції для управління замовленнями
window.confirmOrder = async function () {
    const deliveryType = document.querySelector('input[name="deliveryType"]:checked')?.value;
    const customerNotes = document.getElementById('customerNotes')?.value.trim() || '';
    const paymentMethod = document.querySelector('input[name="payment"]:checked')?.value || 'card';

    if (!deliveryType) {
        showToast('Вибери спосіб доставки!');
        return;
    }

    // Збираємо адресу залежно від типу доставки
    let deliveryAddress = null;
    let pickupLocation = null;

    if (deliveryType === 'nova_poshta') {
        const city = document.getElementById('novaPoshtaCity')?.value.trim();
        if (!city) { showToast('Введи місто та відділення Нової Пошти!'); return; }
        deliveryAddress = `Нова Пошта: ${city}`;
    } else if (deliveryType === 'ukr_poshta') {
        const index = document.getElementById('ukrPoshtaIndex')?.value.trim();
        const city = document.getElementById('ukrPoshtaCity')?.value.trim();
        if (!index || index.length < 5) { showToast('Введи поштовий індекс (5 цифр)!'); return; }
        if (!city) { showToast('Введи місто та відділення Укрпошти!'); return; }
        deliveryAddress = `Укрпошта: індекс ${index}, ${city}`;
    }

    if (cart.items.length === 0) {
        showToast('Твій кошик порожній!');
        return;
    }

    showLoading(true);

    try {
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        const telegramUser = JSON.parse(localStorage.getItem('telegramUser') || '{}');
        console.log('🧑 Current user from localStorage:', currentUser);
        console.log('📱 Telegram user from localStorage:', telegramUser);

        const discount = parseFloat(localStorage.getItem('vaper_discount') || 0);
        const promocode = localStorage.getItem('vaper_promocode');
        const deliveryEstimateRaw = parseFloat(localStorage.getItem('vaper_delivery_fee_estimate') || 0);
        const deliveryEstimate = 0; // Доставка оплачується при отриманні

        // Fallback до прямого читання з Telegram WebApp якщо localStorage порожній
        let telegram_id = currentUser.telegramId || currentUser.telegram_id || telegramUser.id;

        if (!telegram_id && window.Telegram?.WebApp?.initDataUnsafe?.user?.id) {
            telegram_id = window.Telegram.WebApp.initDataUnsafe.user.id;
            const webAppUser = window.Telegram.WebApp.initDataUnsafe.user;
            localStorage.setItem('telegramUser', JSON.stringify(webAppUser));
        }

        if (!telegram_id) {
            showToast('❌ Не вдалося отримати Telegram ID. Спробуй перезапустити бот.');
            return;
        }

        const finalTelegramUser = (telegramUser.id ? telegramUser : (window.Telegram?.WebApp?.initDataUnsafe?.user || {}));

        const orderData = {
            telegram_id: telegram_id,
            init_data: window.Telegram?.WebApp?.initData || '',
            user_data: {
                first_name: finalTelegramUser.first_name || currentUser.firstName || 'Клієнт',
                last_name: finalTelegramUser.last_name || currentUser.lastName || '',
                username: finalTelegramUser.username || currentUser.username || ''
            },
            items: cart.items.map(item => ({
                product_id: item.id,
                quantity: item.quantity,
                price: item.price
            })),
            payment_method: paymentMethod,
            delivery_type: deliveryType,
            delivery_address: deliveryAddress,
            pickup_location: pickupLocation,
            customer_notes: customerNotes || null,
            promocode: promocode || null,
            delivery_estimate: deliveryEstimate,
            total_price: cart.getTotal() - discount
        };

        // Запит до backend використовуємо fetch замість apiCall для більшого контролю
        const orderResponse = await fetch(CONFIG.API_URL + '/orders', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(orderData)
        });

        if (!orderResponse.ok) {
            const errorData = await orderResponse.json();
            throw new Error(errorData.detail || errorData.error || `HTTP ${orderResponse.status}`);
        }

        const order = await orderResponse.json();
        console.log('✅ Order created:', order);

        // Очистка даних замовлення
        cart.clear();
        localStorage.removeItem('vaper_discount');
        localStorage.removeItem('vaper_promocode');
        document.getElementById('promoInput').value = '';

        // Показання підтвердження
        showOrderConfirmation(order, orderData);

    } catch (error) {
        console.error('❌ Order error:', error);
        console.error('Error details:', error.response?.data || error.message);
        const errorMsg = error.response?.data?.detail || error.response?.data?.error || error.message;
        showToast(`❌ Помилка: ${errorMsg}`);
    } finally {
        showLoading(false);
    }
}

window.getPaymentMethodName = function (method) {
    const methods = {
        'cash': '💰 Готівка',
        'card': '🏦 Оплата за рахунком ФОП'
    };
    return methods[method] || '🏦 Оплата за рахунком ФОП';
}

// Підтвердження замовлення адміном
window.confirmAdminOrder = async function (orderId) {
    if (!orderId) {
        showToast('❌ Немає ID замовлення');
        return;
    }

    if (!confirm('Підтвердити це замовлення?')) {
        return;
    }

    showLoading(true);

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/orders/${orderId}/confirm`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                ...adminHeaders
            }
        });

        if (response.ok) {
            showToast('✅ Замовлення підтверджено!');
            // Перезавантажити список замовлень
            loadAdminOrders();
        } else {
            const error = await response.json();
            showToast(`❌ Помилка: ${error.error || 'Не вдалося підтвердити'}`);
        }
    } catch (error) {
        console.error('Error confirming order:', error);
        showToast('❌ Помилка підтвердження');
    } finally {
        showLoading(false);
    }
}

// Видалення замовлення адміном
window.deleteOrder = async function (orderId) {
    if (!orderId) {
        showToast('❌ Немає ID замовлення');
        return;
    }

    if (!confirm('⚠️ Ви впевнені що хочете видалити це замовлення? Це не можна відмінити!')) {
        return;
    }

    showLoading(true);

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/orders/${orderId}`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json',
                ...adminHeaders
            }
        });

        if (response.ok) {
            showToast('✅ Замовлення видалено!');
            // Перезавантажити список замовлень
            loadAdminOrders();
        } else {
            const error = await response.json();
            showToast(`❌ Помилка: ${error.error || 'Не вдалося видалити'}`);
        }
    } catch (error) {
        console.error('Error deleting order:', error);
        showToast('❌ Помилка видалення');
    } finally {
        showLoading(false);
    }
}

function showOrderConfirmation(order, orderData) {
    const confirmationDetails = document.getElementById('confirmationDetails');

    const deliveryInfo = order.deliveryAddress
        ? `📦 Доставка: ${order.deliveryAddress}`
        : order.pickupLocation
        ? `📍 Самовивіз: ${order.pickupLocation}`
        : '';

    const priceDisplay = `${order.totalPrice.toFixed(2)} грн`;

    confirmationDetails.innerHTML = `
        <div class="confirmation-detail-item">
            <span>Номер замовлення:</span>
            <strong>#${order.orderNumber}</strong>
        </div>
        <div class="confirmation-detail-item">
            <span>Статус:</span>
            <strong>${order.status}</strong>
        </div>
        <div class="confirmation-detail-item">
            <span>Сума:</span>
            <strong>${priceDisplay}</strong>
        </div>
        <div class="confirmation-detail-item">
            <span>Спосіб оплати:</span>
            <strong>${getPaymentMethodName(order.paymentMethod)}</strong>
        </div>
        <div class="confirmation-detail-item">
            <span>Доставка:</span>
            <strong>${deliveryInfo}</strong>
        </div>
        <div class="confirmation-detail-item">
            <span>Дата:</span>
            <strong>${new Date(order.createdAt).toLocaleString('uk-UA')}</strong>
        </div>
    `;

    // Показуємо блок скріншоту якщо оплата за рахунком ФОП
    const screenshotBlock = document.getElementById('paymentScreenshotBlock');
    if (screenshotBlock) {
        const isCardPayment = (order.paymentMethod || order.payment_method) === 'card';
        screenshotBlock.style.display = isCardPayment ? 'block' : 'none';
    }

    // Зберігаємо номер замовлення для відправки скріншоту
    window._lastOrderNumber = order.orderNumber;
    window._lastOrderTelegramId = order.telegramId;

    // Зберігання замовлення в історії
    const history = JSON.parse(localStorage.getItem('vaper_orders') || '[]');
    history.unshift(order);
    localStorage.setItem('vaper_orders', JSON.stringify(history));

    navigateTo('confirmation');
}

// Копіювання в буфер обміну
window.copyToClipboard = function (text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => showToast('✅ Скопійовано: ' + text));
    } else {
        const el = document.createElement('textarea');
        el.value = text;
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
        showToast('✅ Скопійовано: ' + text);
    }
}

// Обробка вибору скріншоту оплати
window.handlePaymentScreenshot = function (input) {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (e) {
        const preview = document.getElementById('screenshotPreview');
        const previewImg = document.getElementById('screenshotPreviewImg');
        const sendBtn = document.getElementById('sendScreenshotBtn');
        if (preview && previewImg) {
            previewImg.src = e.target.result;
            preview.style.display = 'block';
        }
        if (sendBtn) sendBtn.style.display = 'block';
    };
    reader.readAsDataURL(file);
}

// Відправка скріншоту оплати через бот
window.sendPaymentScreenshot = async function () {
    const camInput = document.getElementById('paymentScreenshotCamera');
    const fileInput = document.getElementById('paymentScreenshotFile');
    const file = (camInput && camInput.files[0]) || (fileInput && fileInput.files[0]);
    const statusEl = document.getElementById('screenshotStatus');
    const sendBtn = document.getElementById('sendScreenshotBtn');

    if (!file) { showToast('Спочатку виберіть фото'); return; }

    const orderNumber = window._lastOrderNumber || '';
    const telegramId = window._lastOrderTelegramId || getCurrentTelegramId();

    if (!telegramId) { showToast('❌ Не вдалося визначити Telegram ID'); return; }

    if (statusEl) statusEl.textContent = '⏳ Відправляємо...';
    if (sendBtn) sendBtn.disabled = true;

    try {
        const formData = new FormData();
        formData.append('photo', file);
        formData.append('telegram_id', String(telegramId));
        formData.append('order_number', orderNumber);

        const response = await fetch(CONFIG.API_URL + '/orders/payment-screenshot', {
            method: 'POST',
            body: formData
        });

        if (response.ok) {
            if (statusEl) statusEl.innerHTML = '<span style="color:green;">✅ Скріншот надіслано адміну!</span>';
            if (sendBtn) sendBtn.style.display = 'none';
            showToast('✅ Скріншот оплати надіслано!');
        } else {
            throw new Error('Помилка сервера');
        }
    } catch (e) {
        if (statusEl) statusEl.innerHTML = '<span style="color:red;">❌ Помилка відправки. Надішліть скріншот напряму в чат бота.</span>';
        if (sendBtn) sendBtn.disabled = false;
    }
}

window.contactOwner = function () {
    window.open('https://t.me/+380680162091', '_blank');
}

// Публікація товару в Telegram канал
window.publishProductToChannel = async function (productId, productName) {
    if (!confirm(`Опублікувати "${productName}" в канал @Khanchych_shop?`)) return;
    try {
        showLoading(true);
        const adminHeaders = getAdminHeaders();
        const r = await fetch(CONFIG.API_URL + '/admin/publish-to-channel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders },
            body: JSON.stringify({ productId })
        });
        const data = await r.json();
        if (r.ok) {
            showToast('✅ Товар опубліковано в каналі!');
        } else {
            showToast('❌ Помилка: ' + (data.error || 'Невідома помилка'));
        }
    } catch(e) {
        showToast('❌ Помилка: ' + e.message);
    } finally {
        showLoading(false);
    }
}

// Відкрити чат з клієнтом (якщо немає username — через бота)
window.openAdminChat = function (telegramId) {
    if (window.Telegram?.WebApp?.openTelegramLink) {
        showToast('💬 Використайте кнопку "Написати клієнту" в боті');
    } else {
        showToast('💬 Відкрийте чат через Telegram бот');
    }
}

// AI генерація опису товару
window.aiDescribeProduct = async function () {
    const nameEl = document.getElementById('adminProductName');
    const name = nameEl ? nameEl.value.trim() : '';
    if (!name) {
        showToast('Спочатку введи назву товару');
        return;
    }

    const btn = document.getElementById('aiBtnDescribe');
    const statusEl = document.getElementById('aiStatus');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Генерую...'; }
    if (statusEl) { statusEl.style.display = 'block'; statusEl.textContent = '🤖 AI аналізує товар...'; }

    try {
        const category = document.getElementById('adminProductCategory')?.value || '';
        const adminHeaders = getAdminHeaders();

        const response = await fetch(CONFIG.API_URL + '/ai/describe-product', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders },
            body: JSON.stringify({ name, category })
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error || 'Помилка AI');
        }

        const data = await response.json();

        // Заповнюємо поля
        const descEl = document.getElementById('adminProductDesc');
        if (descEl && data.description) descEl.value = data.description;

        const emojiEl = document.getElementById('adminProductEmoji');
        if (emojiEl && data.emoji && !emojiEl.value) emojiEl.value = data.emoji;

        const priceEl = document.getElementById('adminProductPrice');
        if (priceEl && data.suggestedPrice && !priceEl.value) priceEl.value = data.suggestedPrice;

        // Показуємо результат
        let msg = '✅ Опис згенеровано!';
        if (data.priceMin && data.priceMax) {
            msg += ` Орієнтовна ціна: ${data.priceMin}–${data.priceMax} грн`;
        }
        if (statusEl) statusEl.innerHTML = `<span style="color:green;">${msg}</span>`;
        showToast('✨ AI заповнив опис і ціну!');

        // Переходимо на крок 3 (опис) щоб показати результат
        _sheetStep = 2;
        _sheetUpdateUI();

    } catch (e) {
        if (statusEl) statusEl.innerHTML = `<span style="color:red;">❌ ${e.message}</span>`;
        showToast('❌ Помилка AI: ' + e.message);
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '✨ Згенерувати опис через AI'; }
    }
}

// AI генерація опису з фото (Gemini Vision)
window.aiDescribeFromPhoto = async function () {
    const btn = document.getElementById('aiBtnPhoto');
    const statusEl = document.getElementById('aiPhotoStatus');

    // Беремо фото з камери або галереї
    const camInput = document.getElementById('adminProductImageCamera');
    const galInput = document.getElementById('adminProductImageFile');
    const file = (camInput && camInput.files[0]) || (galInput && galInput.files[0]);

    if (!file) {
        showToast('Спочатку завантаж фото товару на кроці 2');
        return;
    }

    if (btn) { btn.disabled = true; btn.textContent = '⏳ AI аналізує фото...'; }
    if (statusEl) { statusEl.style.display = 'block'; statusEl.textContent = '🤖 Gemini аналізує фото...'; }

    try {
        const name = document.getElementById('adminProductName')?.value.trim() || '';
        const adminHeaders = getAdminHeaders();

        const formData = new FormData();
        formData.append('photo', file);
        if (name) formData.append('name', name);

        const response = await fetch(CONFIG.API_URL + '/ai/describe-from-photo', {
            method: 'POST',
            headers: adminHeaders,
            body: formData
        });

        if (!response.ok) {
            const err = await response.json();
            throw new Error(err.error || 'Помилка AI');
        }

        const data = await response.json();

        // Заповнюємо опис
        const descEl = document.getElementById('adminProductDesc');
        if (descEl && data.description) descEl.value = data.description;

        // Якщо назва порожня — заповнюємо
        const nameEl = document.getElementById('adminProductName');
        if (nameEl && !nameEl.value && data.name) nameEl.value = data.name;

        // Емодзі
        const emojiEl = document.getElementById('adminProductEmoji');
        if (emojiEl && data.emoji && !emojiEl.value) emojiEl.value = data.emoji;

        // Ціна
        const priceEl = document.getElementById('adminProductPrice');
        if (priceEl && data.suggestedPrice && !priceEl.value) priceEl.value = data.suggestedPrice;

        // Категорія
        if (data.category) {
            const catEl = document.getElementById('adminProductCategory');
            if (catEl) {
                catEl.value = data.category;
                toggleBrandField();
            }
        }

        let msg = '✅ Опис згенеровано!';
        if (data.priceMin && data.priceMax) {
            msg += ` Ціна: ${data.priceMin}–${data.priceMax} грн`;
        }
        if (statusEl) statusEl.innerHTML = `<span style="color:green;">${msg}</span>`;
        showToast('✨ AI заповнив опис з фото!');

    } catch (e) {
        if (statusEl) statusEl.innerHTML = `<span style="color:red;">❌ ${e.message}</span>`;
        showToast('❌ Помилка AI: ' + e.message);
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '✨ Згенерувати опис з фото через AI'; }
    }
}

window.markOrderPaid = async function (orderId) {
    if (!confirm('Позначити замовлення як оплачене?')) return;
    try {
        showLoading(true);
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/orders/${orderId}/mark-paid`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...adminHeaders }
        });
        if (response.ok) {
            showToast('✅ Замовлення позначено як оплачене!');
            loadAdminOrders();
        } else {
            showToast('❌ Помилка');
        }
    } catch(e) {
        showToast('❌ Помилка: ' + e.message);
    } finally {
        showLoading(false);
    }
}

// Функції для управління користувачем
window.checkAdmin = async function () {
    console.log('🔐 Admin button clicked');
    const telegramUser = JSON.parse(localStorage.getItem('telegramUser') || '{}');
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');

    console.log('📱 Telegram user:', telegramUser);
    console.log('👤 Current user:', currentUser);

    // Перевірка всіх можливих ID
    const userId = telegramUser.id || currentUser.telegramId || currentUser.telegram_id;
    const isAdmin = isCurrentUserAdmin();

    console.log('Admin check:', {
        userId,
        ADMIN_ID: CONFIG.ADMIN_ID,
        isAdmin,
        telegramUser,
        currentUser
    });

    if (isAdmin) {
        console.log('✅ Admin access granted, navigating to admin page');
        navigateTo('admin');
        showAdminTab('orders'); // Показати замовлення за замовчуванням
    } else {
        console.log('❌ Admin access denied');
        showToast(`❌ У тебе немає доступу! (ID: ${userId}, потрібен: ${CONFIG.ADMIN_ID})`);
    }
}

window.setTheme = function (theme) {
    localStorage.setItem('vaper_theme', theme);
    const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');

    if (theme === 'dark') {
        document.body.classList.add('dark-mode');
    } else {
        document.body.classList.remove('dark-mode');
    }

    // Оновлення кнопок теми
    document.getElementById('lightTheme').classList.toggle('active', theme === 'light');
    document.getElementById('darkTheme').classList.toggle('active', theme === 'dark');

    try {
        const telegramId = currentUser.telegramId || currentUser.telegram_id;
        apiCall('PUT', `/users/${telegramId}`, {
            theme: theme
        });
    } catch (error) {
        console.error('Error changing theme:', error);
    }

    showToast(`Тема змінена на ${theme === 'dark' ? '🌙 темну' : '☀️ світлу'}`);
}

// Завантаження історії замовлень
window.loadOrderHistory = async function () {
    try {
        const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
        const telegramId = currentUser.telegramId || currentUser.telegram_id;

        if (!telegramId) {
            document.getElementById('historyEmpty').style.display = 'block';
            document.getElementById('historyList').style.display = 'none';
            return;
        }

        const orders = await apiCall('GET', `/orders/user/${telegramId}`);
        const historyList = document.getElementById('historyList');

        if (!orders || orders.length === 0) {
            document.getElementById('historyEmpty').style.display = 'block';
            document.getElementById('historyList').style.display = 'none';
            return;
        }

        document.getElementById('historyEmpty').style.display = 'none';
        historyList.style.display = 'block';

        historyList.innerHTML = orders.map(order => {
            const isPaid = order.isPaid;
            const isConfirmed = order.status === 'confirmed';
            const statusColor = isPaid ? '#27ae60' : (isConfirmed ? '#f39c12' : '#e74c3c');
            const statusBg = isPaid ? 'rgba(39,174,96,0.12)' : (isConfirmed ? 'rgba(243,156,18,0.12)' : 'rgba(231,76,60,0.12)');
            const statusText = isPaid ? '✅ Оплачено' : (isConfirmed ? '🟡 Підтверджено' : '🔴 Очікує оплати');

            let itemsHtml = '';
            try {
                const items = Array.isArray(order.items) ? order.items : JSON.parse(order.items || '[]');
                itemsHtml = items.map(item => {
                    const name = item.name || `Товар #${item.product_id}`;
                    const imgHtml = item.imageUrl && !item.imageUrl.includes('placeholder.com')
                        ? `<img src="${item.imageUrl}" style="width:40px;height:40px;object-fit:cover;border-radius:8px;margin-right:8px;flex-shrink:0;" onerror="this.style.display='none'">`
                        : `<span style="font-size:24px;margin-right:8px;">${item.emoji || '📦'}</span>`;
                    return `<div style="display:flex;align-items:center;padding:6px 0;border-bottom:1px solid var(--border);">
                        ${imgHtml}
                        <div style="flex:1;">
                            <div style="font-size:13px;font-weight:600;">${name}</div>
                            <div style="font-size:12px;color:var(--text-light);">x${item.quantity} — ${(item.price * item.quantity).toFixed(2)} грн</div>
                        </div>
                    </div>`;
                }).join('');
            } catch(e) {}

            const deliveryInfo = order.deliveryAddress
                ? `<div style="font-size:13px;margin-top:6px;">🚚 <b>Доставка:</b> ${order.deliveryAddress}</div>`
                : order.pickupLocation
                ? `<div style="font-size:13px;margin-top:6px;">📍 <b>Самовивіз:</b> ${order.pickupLocation}</div>`
                : '';

            const screenshotBtn = !isPaid && order.paymentMethod === 'card' ? `
                <div style="margin-top:12px;padding:12px;background:rgba(0,102,204,0.07);border-radius:10px;border:1px dashed #b3d4f5;">
                    <div style="font-size:13px;font-weight:600;margin-bottom:8px;">💳 Надішліть скріншот оплати</div>
                    <div style="display:flex;gap:8px;">
                        <label style="flex:1;padding:10px;background:var(--secondary);color:#fff;border-radius:999px;text-align:center;cursor:pointer;font-size:13px;font-weight:600;">
                            📷 Камера<input type="file" accept="image/*" capture="environment" style="display:none;" onchange="uploadOrderScreenshot(this,'${order.orderNumber}','${order.telegramId}')">
                        </label>
                        <label style="flex:1;padding:10px;background:var(--light);border:1px solid var(--border);border-radius:999px;text-align:center;cursor:pointer;font-size:13px;font-weight:600;">
                            🖼️ Галерея<input type="file" accept="image/*" style="display:none;" onchange="uploadOrderScreenshot(this,'${order.orderNumber}','${order.telegramId}')">
                        </label>
                    </div>
                    <div id="screenshotStatus_${order.orderNumber}" style="font-size:12px;text-align:center;margin-top:6px;color:var(--text-light);"></div>
                </div>` : '';

            return `
            <div style="background:var(--surface);border-radius:16px;margin-bottom:14px;overflow:hidden;box-shadow:var(--shadow);border:1.5px solid ${statusColor}30;">
                <div style="padding:14px 16px;background:${statusBg};display:flex;justify-content:space-between;align-items:center;">
                    <div>
                        <div style="font-weight:700;font-size:15px;">#${order.orderNumber}</div>
                        <div style="font-size:12px;color:var(--text-light);margin-top:2px;">${new Date(order.createdAt).toLocaleString('uk-UA')}</div>
                    </div>
                    <div style="padding:6px 14px;background:${statusColor};color:#fff;border-radius:999px;font-size:12px;font-weight:700;">${statusText}</div>
                </div>
                <div style="padding:14px 16px;">
                    <div style="margin-bottom:10px;">${itemsHtml}</div>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
                        <span style="font-size:13px;color:var(--text-light);">💳 ${getPaymentMethodName(order.paymentMethod)}</span>
                        <span style="font-size:16px;font-weight:700;color:var(--primary-strong);">${order.totalPrice.toFixed(2)} грн</span>
                    </div>
                    ${deliveryInfo}
                    ${screenshotBtn}
                </div>
            </div>`;
        }).join('');

    } catch (error) {
        console.error('Error loading history:', error);
        document.getElementById('historyEmpty').style.display = 'block';
        document.getElementById('historyList').style.display = 'none';
    }
}

// Завантаження скріншоту оплати з сторінки історії
window.uploadOrderScreenshot = async function (input, orderNumber, telegramId) {
    const file = input.files[0];
    if (!file) return;
    const statusEl = document.getElementById('screenshotStatus_' + orderNumber);
    if (statusEl) statusEl.textContent = '⏳ Відправляємо...';
    try {
        const formData = new FormData();
        formData.append('photo', file);
        formData.append('telegram_id', String(telegramId || getCurrentTelegramId()));
        formData.append('order_number', orderNumber);
        const response = await fetch(CONFIG.API_URL + '/orders/payment-screenshot', {
            method: 'POST',
            body: formData
        });
        if (response.ok) {
            if (statusEl) statusEl.innerHTML = '<span style="color:green;">✅ Скріншот надіслано!</span>';
        } else {
            throw new Error('Помилка');
        }
    } catch(e) {
        if (statusEl) statusEl.innerHTML = '<span style="color:red;">❌ Помилка. Надішліть скріншот в чат бота.</span>';
    }
}

// Відображення товарів у checkout
window.displayCheckoutItems = function () {
    const checkoutItemsContainer = document.getElementById('checkoutItems');

    if (!cart.items || cart.items.length === 0) {
        checkoutItemsContainer.innerHTML = '<p style="color: var(--text-light); text-align: center;">Кошик порожній</p>';
        return;
    }

    const subtotal = cart.getTotal();
    const discount = parseFloat(localStorage.getItem('vaper_discount') || 0);
    const deliveryType = localStorage.getItem('vaper_delivery_type');
    const estimateRaw = parseFloat(localStorage.getItem('vaper_delivery_fee_estimate') || 0);
    const deliveryEstimate = deliveryType === 'delivery' && Number.isFinite(estimateRaw) && estimateRaw > 0
        ? estimateRaw
        : 0;
    const total = Math.max(subtotal - discount + deliveryEstimate, 0);
    const paymentMethod = document.querySelector('input[name="payment"]:checked')?.value;
    const totalUah = Math.round(total * currentExchangeRate * 100) / 100;
    const totalText = paymentMethod === 'card'
        ? `${total.toFixed(2)} грн (${totalUah.toFixed(2)} грн)`
        : `${total.toFixed(2)} грн`;

    checkoutItemsContainer.innerHTML = `
        <div style="background: var(--light); padding: 16px; border-radius: 12px; margin-bottom: 16px;">
            <h3 style="margin-bottom: 12px; font-size: 16px;">📦 Товари у замовленні:</h3>
            ${cart.items.map(item => `
                <div style="display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid var(--border);">
                    <div>
                        <strong>${item.emoji ? item.emoji + ' ' : ''}${item.name}</strong>
                        <div style="font-size: 12px; color: var(--text-light);">x${item.quantity}</div>
                    </div>
                    <strong>${(item.price * item.quantity).toFixed(2)} грн</strong>
                </div>
            `).join('')}
            <div style="display: flex; justify-content: space-between; padding-top: 12px; border-top: 2px solid var(--border); font-size: 18px; font-weight: bold;">
                <span>Разом:</span>
                <span>${totalText}</span>
            </div>
        </div>
    `;
}

// Курс обміну не використовується
let currentExchangeRate = 1;
window.currentExchangeRate = 1;

async function loadExchangeRate() {}

window.setupPaymentMethodListeners = function () {
    // Показуємо реквізити ФОП при виборі оплати за рахунком
    const paymentRadios = document.querySelectorAll('input[name="payment"]');
    const fopInfo = document.getElementById('fopPaymentInfo');
    paymentRadios.forEach(radio => {
        radio.addEventListener('change', () => {
            if (fopInfo) fopInfo.style.display = radio.value === 'card' ? 'block' : 'none';
            if (window.cart && window.cart.updateCartSummary) window.cart.updateCartSummary();
            if (typeof window.displayCheckoutItems === 'function') window.displayCheckoutItems();
        });
    });
    const checked = document.querySelector('input[name="payment"]:checked');
    if (checked) checked.dispatchEvent(new Event('change'));
}

// Відправка повідомлення клієнту з WebApp
window.sendMessageToClient = async function () {
    const clientId = document.getElementById('messageClientId').value.trim();
    const message = document.getElementById('messageText').value.trim();

    if (!clientId || !message) {
        showToast('Заповніть всі поля!');
        return;
    }

    showLoading(true);

    try {
        const adminHeaders = getAdminHeaders();

        const response = await fetch(`${CONFIG.API_URL}/messages/send`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...adminHeaders
            },
            body: JSON.stringify({
                clientId: clientId,
                message: message
            })
        });

        if (response.ok) {
            showToast('✅ Повідомлення відправлено!');
            document.getElementById('messageClientId').value = '';
            document.getElementById('messageText').value = '';
        } else {
            const error = await response.json();
            showToast(`❌ Помилка: ${error.error || 'Не вдалося відправити'}`);
        }
    } catch (error) {
        console.error('Error sending message:', error);
        showToast('❌ Помилка відправки');
    } finally {
        showLoading(false);
    }
}

// Вставка швидкого повідомлення
window.insertQuickMessage = function (text) {
    document.getElementById('messageText').value = text;
}

// Перенесення замовлень між користувачами
window.refreshClientProfiles = async function () {
    try {
        showLoading(true);
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/users/refresh-telegram`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...adminHeaders
            }
        });

        if (response.ok) {
            const data = await response.json();
            showToast(`✅ Оновлено: ${data.updatedCount}`);
            await loadAdminClients();
        } else {
            const error = await response.json();
            showToast(`❌ Помилка: ${error.error || 'Не вдалося оновити'}`);
        }
    } catch (error) {
        console.error('Error refreshing clients:', error);
        showToast('❌ Помилка оновлення');
    } finally {
        showLoading(false);
    }
}

window.sendBroadcastMessage = async function () {
    const message = document.getElementById('broadcastMessage')?.value.trim();
    const includeAdmin = document.getElementById('broadcastIncludeAdmin')?.checked || false;
    const resultEl = document.getElementById('broadcastResult');

    if (!message) {
        showToast('Введіть текст розсилки');
        return;
    }

    if (!confirm('Відправити повідомлення всім користувачам?')) {
        return;
    }

    showLoading(true);

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/messages/broadcast`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...adminHeaders
            },
            body: JSON.stringify({
                message,
                includeAdmin
            })
        });

        if (response.ok) {
            const data = await response.json();
            showToast(`✅ Відправлено: ${data.sentCount}`);
            if (resultEl) {
                resultEl.textContent = `Успішно: ${data.sentCount}, помилки: ${data.failedCount}`;
            }
            document.getElementById('broadcastMessage').value = '';
            document.getElementById('broadcastIncludeAdmin').checked = false;
        } else {
            const error = await response.json();
            showToast(`❌ Помилка: ${error.error || 'Не вдалося відправити'}`);
            if (resultEl) {
                resultEl.textContent = `Помилка: ${error.error || 'Не вдалося відправити'}`;
            }
        }
    } catch (error) {
        console.error('Error sending broadcast:', error);
        showToast('❌ Помилка розсилки');
        if (resultEl) {
            resultEl.textContent = 'Помилка розсилки';
        }
    } finally {
        showLoading(false);
    }
}

// ==================== CRM CHAT FUNCTIONS ====================

// Поточний відкритий чат
let currentCrmChatClientId = null;

window.showBroadcastPanel = function() {
    const panel = document.getElementById('broadcastPanel');
    if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
}

window.loadCrmConversations = async function() {
    const container = document.getElementById('crmConversationsList');
    if (!container) return;

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/messages/conversations`, {
            headers: adminHeaders
        });

        if (!response.ok) throw new Error('Failed to load conversations');
        const conversations = await response.json();

        if (conversations.length === 0) {
            container.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-light);">Немає діалогів. Коли клієнт напише або зробить замовлення — тут з\'явиться чат.</div>';
            return;
        }

        container.innerHTML = conversations.map(conv => {
            const unreadBadge = conv.unreadCount > 0
                ? `<span style="background:#e74c3c;color:#fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;">${conv.unreadCount}</span>`
                : '';
            const lastMsg = conv.lastMessage
                ? `<div style="font-size:12px;color:var(--text-light);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px;">${conv.lastMessage.direction === 'admin_to_client' ? 'Ви: ' : conv.lastMessage.direction === 'system' ? '🔔 ' : ''}${conv.lastMessage.text}</div>`
                : '';
            const time = conv.lastMessage
                ? `<div style="font-size:11px;color:var(--text-light);">${new Date(conv.lastMessage.createdAt).toLocaleString('uk-UA', {day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</div>`
                : '';

            return `
                <div onclick="openCrmChat('${conv.clientTelegramId}', '${(conv.clientName || '').replace(/'/g, "\\'")}')" style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--light);border-radius:12px;margin-bottom:8px;cursor:pointer;border:1px solid ${conv.unreadCount > 0 ? '#e74c3c' : 'var(--border)'};">
                    <div style="width:42px;height:42px;border-radius:50%;background:var(--secondary);display:flex;align-items:center;justify-content:center;color:#fff;font-size:18px;flex-shrink:0;">👤</div>
                    <div style="flex:1;min-width:0;">
                        <div style="font-weight:600;font-size:14px;">${conv.clientName}${conv.clientUsername ? ' <span style="color:var(--text-light);font-weight:400;">@' + conv.clientUsername + '</span>' : ''}</div>
                        ${lastMsg}
                    </div>
                    <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                        ${time}
                        ${unreadBadge}
                    </div>
                </div>
            `;
        }).join('');
    } catch(e) {
        console.error('Error loading conversations:', e);
        container.innerHTML = '<div style="text-align:center;padding:20px;color:#e74c3c;">Помилка завантаження</div>';
    }
}

// Рендеринг одного повідомлення в чаті
function renderCrmMessage(msg) {
    const time = new Date(msg.createdAt).toLocaleTimeString('uk-UA', {hour:'2-digit',minute:'2-digit'});

    // Системне повідомлення (замовлення, оплата)
    if (msg.direction === 'system') {
        let icon = '🔔';
        let bgColor = '#f0f8ff';
        let borderColor = '#b3d4f5';
        let actionHtml = '';

        if (msg.messageType === 'order') {
            icon = '🛒';
            bgColor = '#f0fff4';
            borderColor = '#a3e4b8';
        } else if (msg.messageType === 'payment') {
            icon = '💳';
            bgColor = '#fff8e1';
            borderColor = '#ffe082';
            // Якщо це скріншот оплати — показуємо кнопку підтвердження
            if (msg.metadata?.action === 'screenshot' && msg.metadata?.orderNumber) {
                actionHtml = `<div style="margin-top:8px;"><button onclick="crmMarkPaid('${msg.metadata.orderNumber}')" style="padding:8px 14px;background:#27ae60;color:#fff;border:none;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;">✅ Підтвердити оплату</button></div>`;
            }
            if (msg.metadata?.screenshotUrl) {
                actionHtml = `<div style="margin-top:6px;"><img src="${msg.metadata.screenshotUrl}" style="max-width:200px;max-height:150px;border-radius:8px;cursor:pointer;" onclick="window.open('${msg.metadata.screenshotUrl}','_blank')"></div>` + actionHtml;
            }
        }

        return `
            <div style="display:flex;justify-content:center;margin-bottom:10px;">
                <div style="max-width:90%;padding:10px 14px;border-radius:12px;background:${bgColor};border:1px solid ${borderColor};font-size:13px;text-align:center;">
                    <div>${icon} ${msg.text}</div>
                    ${actionHtml}
                    <div style="font-size:10px;color:#999;margin-top:4px;">${time}</div>
                </div>
            </div>
        `;
    }

    // Повідомлення від адміна
    if (msg.direction === 'admin_to_client') {
        return `
            <div style="display:flex;justify-content:flex-end;margin-bottom:8px;">
                <div style="max-width:80%;padding:10px 14px;border-radius:16px;background:var(--secondary);color:#fff;font-size:14px;line-height:1.4;">
                    <div>${msg.text}</div>
                    <div style="font-size:10px;opacity:0.7;margin-top:4px;text-align:right;">${time}</div>
                </div>
            </div>
        `;
    }

    // Повідомлення від клієнта
    let photoHtml = '';
    if (msg.messageType === 'photo' && msg.metadata?.photoUrl) {
        photoHtml = `<div style="margin-bottom:6px;"><img src="${msg.metadata.photoUrl}" style="max-width:200px;max-height:180px;border-radius:8px;cursor:pointer;" onclick="window.open('${msg.metadata.photoUrl}','_blank')"></div>`;
    }

    return `
        <div style="display:flex;justify-content:flex-start;margin-bottom:8px;">
            <div style="max-width:80%;padding:10px 14px;border-radius:16px;background:var(--bg);border:1px solid var(--border);font-size:14px;line-height:1.4;">
                ${photoHtml}
                <div>${msg.text}</div>
                <div style="font-size:10px;opacity:0.7;margin-top:4px;">${time}</div>
            </div>
        </div>
    `;
}

window.openCrmChat = async function(clientTelegramId, clientName) {
    currentCrmChatClientId = clientTelegramId;

    // Показуємо вікно чату, ховаємо список
    document.getElementById('crmConversationsList').style.display = 'none';
    document.getElementById('crmChatWindow').style.display = 'block';
    document.getElementById('crmChatClientName').textContent = clientName || 'Клієнт';
    document.getElementById('crmChatClientId').textContent = `ID: ${clientTelegramId}`;
    document.getElementById('crmClientInfoPanel').style.display = 'none';

    // Завантажуємо історію
    const messagesContainer = document.getElementById('crmChatMessages');
    messagesContainer.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-light);">Завантаження...</div>';

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/messages/history/${clientTelegramId}`, {
            headers: adminHeaders
        });

        if (!response.ok) throw new Error('Failed to load messages');
        const messages = await response.json();

        if (messages.length === 0) {
            messagesContainer.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-light);">Немає повідомлень</div>';
        } else {
            messagesContainer.innerHTML = messages.map(msg => renderCrmMessage(msg)).join('');
            messagesContainer.scrollTop = messagesContainer.scrollHeight;
        }
    } catch(e) {
        console.error('Error loading chat history:', e);
        messagesContainer.innerHTML = '<div style="text-align:center;padding:20px;color:#e74c3c;">Помилка</div>';
    }

    // Фокус на інпут
    setTimeout(() => document.getElementById('crmChatInput')?.focus(), 100);
}

window.toggleCrmClientInfo = async function() {
    const panel = document.getElementById('crmClientInfoPanel');
    if (!panel || !currentCrmChatClientId) return;

    if (panel.style.display !== 'none') {
        panel.style.display = 'none';
        return;
    }

    panel.style.display = 'block';
    const content = document.getElementById('crmClientInfoContent');
    content.innerHTML = '<div style="text-align:center;">Завантаження...</div>';

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/messages/client-info/${currentCrmChatClientId}`, {
            headers: adminHeaders
        });

        if (!response.ok) throw new Error('Failed');
        const data = await response.json();

        let html = '';

        // Інфо про клієнта
        if (data.client) {
            const c = data.client;
            html += `<div style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);">`;
            html += `<div style="font-weight:700;margin-bottom:6px;">👤 Клієнт</div>`;
            html += `<div>${c.firstName || ''} ${c.lastName || ''}</div>`;
            if (c.username) html += `<div>@${c.username}</div>`;
            html += `<div style="color:var(--text-light);">ID: ${c.telegramId}</div>`;
            html += `<div style="color:var(--text-light);">Зареєстрований: ${new Date(c.createdAt).toLocaleDateString('uk-UA')}</div>`;
            html += `</div>`;
        }

        // Статистика
        if (data.stats) {
            html += `<div style="margin-bottom:12px;padding-bottom:10px;border-bottom:1px solid var(--border);">`;
            html += `<div style="font-weight:700;margin-bottom:6px;">📊 Статистика</div>`;
            html += `<div>Замовлень: ${data.stats.totalOrders}</div>`;
            html += `<div>Витрачено: ${data.stats.totalSpent.toFixed(2)} грн</div>`;
            html += `<div>Оплачено: ${data.stats.paidOrders} | Не оплачено: ${data.stats.unpaidOrders}</div>`;
            html += `</div>`;
        }

        // Замовлення
        if (data.orders && data.orders.length > 0) {
            html += `<div style="font-weight:700;margin-bottom:6px;">📦 Замовлення</div>`;
            for (const order of data.orders) {
                const statusMap = { pending: '⏳', confirmed: '✅', shipped: '📦', delivered: '🎉', cancelled: '❌' };
                const statusIcon = statusMap[order.status] || '📋';
                const paidBadge = order.isPaid ? '<span style="color:#27ae60;font-weight:600;">💰</span>' : '<span style="color:#e74c3c;">❗</span>';

                html += `<div style="padding:8px;background:var(--bg);border-radius:8px;margin-bottom:6px;border:1px solid var(--border);">`;
                html += `<div style="display:flex;justify-content:space-between;align-items:center;">`;
                html += `<span style="font-weight:600;">${statusIcon} #${order.orderNumber}</span>`;
                html += `<span>${paidBadge} ${order.totalPrice.toFixed(2)} грн</span>`;
                html += `</div>`;
                html += `<div style="font-size:11px;color:var(--text-light);margin-top:4px;">${new Date(order.createdAt).toLocaleString('uk-UA', {day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'})}</div>`;

                // Кнопка підтвердити оплату якщо не оплачено
                if (!order.isPaid) {
                    html += `<button onclick="crmMarkPaidById(${order.id})" style="margin-top:6px;padding:6px 12px;background:#27ae60;color:#fff;border:none;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;">✅ Підтвердити оплату</button>`;
                }
                if (order.trackingNumber) {
                    html += `<div style="font-size:11px;margin-top:4px;">🔢 ТТН: ${order.trackingNumber}</div>`;
                }
                html += `</div>`;
            }
        }

        content.innerHTML = html || '<div>Немає даних</div>';
    } catch(e) {
        console.error('Error loading client info:', e);
        content.innerHTML = '<div style="color:#e74c3c;">Помилка завантаження</div>';
    }
}

window.crmMarkPaid = async function(orderNumber) {
    if (!confirm(`Підтвердити оплату для #${orderNumber}?`)) return;
    try {
        const adminHeaders = getAdminHeaders();
        // Знаходимо orderId по номеру
        const ordersResp = await fetch(`${CONFIG.API_URL}/orders/admin/all`, { headers: adminHeaders });
        const orders = await ordersResp.json();
        const order = orders.find(o => o.orderNumber === orderNumber);
        if (!order) { showToast('Замовлення не знайдено'); return; }

        const resp = await fetch(`${CONFIG.API_URL}/messages/mark-paid/${order.id}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...adminHeaders }
        });
        if (resp.ok) {
            showToast('✅ Оплату підтверджено!');
            // Оновлюємо чат
            if (currentCrmChatClientId) openCrmChat(currentCrmChatClientId, document.getElementById('crmChatClientName')?.textContent);
        } else {
            showToast('❌ Помилка');
        }
    } catch(e) { showToast('❌ Помилка: ' + e.message); }
}

window.crmMarkPaidById = async function(orderId) {
    if (!confirm('Підтвердити оплату?')) return;
    try {
        const adminHeaders = getAdminHeaders();
        const resp = await fetch(`${CONFIG.API_URL}/messages/mark-paid/${orderId}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', ...adminHeaders }
        });
        if (resp.ok) {
            showToast('✅ Оплату підтверджено!');
            if (currentCrmChatClientId) {
                openCrmChat(currentCrmChatClientId, document.getElementById('crmChatClientName')?.textContent);
                // Оновлюємо інфо-панель
                const panel = document.getElementById('crmClientInfoPanel');
                if (panel && panel.style.display !== 'none') toggleCrmClientInfo();
            }
        } else {
            showToast('❌ Помилка');
        }
    } catch(e) { showToast('❌ Помилка: ' + e.message); }
}

window.closeCrmChat = function() {
    currentCrmChatClientId = null;
    document.getElementById('crmChatWindow').style.display = 'none';
    document.getElementById('crmConversationsList').style.display = 'block';
    // Оновлюємо список
    loadCrmConversations();
}

window.sendCrmMessage = async function() {
    const input = document.getElementById('crmChatInput');
    const text = input?.value.trim();
    if (!text || !currentCrmChatClientId) return;

    input.value = '';

    // Оптимістичний UI — одразу показуємо
    const messagesContainer = document.getElementById('crmChatMessages');
    const time = new Date().toLocaleTimeString('uk-UA', {hour:'2-digit',minute:'2-digit'});
    const msgHtml = `
        <div style="display:flex;justify-content:flex-end;margin-bottom:8px;">
            <div style="max-width:80%;padding:10px 14px;border-radius:16px;background:var(--secondary);color:#fff;font-size:14px;line-height:1.4;">
                <div>${text}</div>
                <div style="font-size:10px;opacity:0.7;margin-top:4px;text-align:right;">${time}</div>
            </div>
        </div>
    `;
    messagesContainer.insertAdjacentHTML('beforeend', msgHtml);
    messagesContainer.scrollTop = messagesContainer.scrollHeight;

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/messages/send`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders },
            body: JSON.stringify({ telegram_id: currentCrmChatClientId, text: text })
        });

        if (!response.ok) {
            showToast('Помилка відправки');
        }
    } catch(e) {
        console.error('Error sending message:', e);
        showToast('Помилка відправки');
    }
}

// ==================== END CRM CHAT FUNCTIONS ====================

// Прев'ю скріншоту трекінгу
window.previewTrackingScreenshot = function (input) {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
        const preview = document.getElementById('trackingScreenshotPreview');
        const img = document.getElementById('trackingScreenshotImg');
        if (preview && img) { img.src = e.target.result; preview.style.display = 'block'; }
    };
    reader.readAsDataURL(file);
}

// Відправка трекінгу клієнту
window.sendTrackingToClient = async function () {
    const clientId = document.getElementById('trackingClientId')?.value.trim();
    const orderNumber = document.getElementById('trackingOrderNumber')?.value.trim();
    const trackingNumber = document.getElementById('trackingNumber')?.value.trim();
    const service = document.getElementById('trackingService')?.value;
    const screenshotInput = document.getElementById('trackingScreenshot');
    const screenshotFile = screenshotInput?.files[0];
    const resultEl = document.getElementById('trackingResult');

    if (!clientId) { showToast('Введи Telegram ID клієнта'); return; }
    if (!trackingNumber && !screenshotFile) { showToast('Введи номер ТТН або прикріпи скріншот'); return; }

    if (resultEl) resultEl.innerHTML = '⏳ Відправляємо...';

    try {
        const adminHeaders = getAdminHeaders();
        const serviceNames = { nova_poshta: 'Нова Пошта', ukr_poshta: 'Укрпошта' };
        const serviceName = serviceNames[service] || service;

        // Якщо є скріншот — відправляємо фото
        if (screenshotFile) {
            const formData = new FormData();
            formData.append('photo', screenshotFile);
            formData.append('telegram_id', clientId);
            formData.append('caption', `📦 Ваше замовлення${orderNumber ? ' #' + orderNumber : ''} відправлено!\n🚚 ${serviceName}${trackingNumber ? '\n🔢 ТТН: ' + trackingNumber : ''}`);
            Object.entries(adminHeaders).forEach(([k, v]) => formData.append(k, v));

            const r = await fetch(CONFIG.API_URL + '/messages/send-photo', { method: 'POST', headers: adminHeaders, body: formData });
            if (!r.ok) throw new Error('Помилка відправки фото');
        } else {
            // Текстове повідомлення з ТТН
            const text = `📦 <b>Ваше замовлення відправлено!</b>${orderNumber ? '\n\n🔖 Замовлення: #' + orderNumber : ''}\n🚚 Служба: ${serviceName}\n🔢 <b>ТТН: ${trackingNumber}</b>\n\nВідстежуйте посилку на сайті перевізника.`;
            const r = await fetch(CONFIG.API_URL + '/messages/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...adminHeaders },
                body: JSON.stringify({ telegram_id: clientId, text, parse_mode: 'HTML' })
            });
            if (!r.ok) throw new Error('Помилка відправки');
        }

        if (resultEl) resultEl.innerHTML = '<span style="color:green;">✅ Трекінг відправлено клієнту!</span>';
        showToast('✅ Трекінг відправлено!');
        // Очищаємо форму
        if (document.getElementById('trackingNumber')) document.getElementById('trackingNumber').value = '';
        if (screenshotInput) screenshotInput.value = '';
        const preview = document.getElementById('trackingScreenshotPreview');
        if (preview) preview.style.display = 'none';
    } catch(e) {
        if (resultEl) resultEl.innerHTML = `<span style="color:red;">❌ ${e.message}</span>`;
        showToast('❌ Помилка: ' + e.message);
    }
}

// Показати форму відправки трекінгу біля замовлення
window.showSendTrackingForm = function (orderId, telegramId, orderNumber) {
    const form = document.getElementById('trackingForm_' + orderId);
    if (form) form.style.display = form.style.display === 'none' ? 'block' : 'none';
}

// Відправити трекінг з картки замовлення
window.sendOrderTracking = async function (orderId, telegramId, orderNumber) {
    const service = document.getElementById('trackService_' + orderId)?.value;
    const trackNumber = document.getElementById('trackNumber_' + orderId)?.value.trim();
    const resultEl = document.getElementById('trackResult_' + orderId);

    if (!trackNumber) { showToast('Введи номер ТТН!'); return; }

    if (resultEl) resultEl.innerHTML = '⏳ Відправляємо...';

    try {
        const serviceNames = { nova_poshta: 'Нова Пошта', ukr_poshta: 'Укрпошта' };
        const serviceName = serviceNames[service] || service;
        const text = `📦 <b>Ваше замовлення відправлено!</b>\n\n🔖 Замовлення: #${orderNumber}\n🚚 Служба: ${serviceName}\n🔢 <b>ТТН: ${trackNumber}</b>\n\nВідстежуйте посилку на сайті перевізника.`;

        const adminHeaders = getAdminHeaders();

        // Зберігаємо ТТН в БД
        await fetch(CONFIG.API_URL + '/orders/' + orderId + '/tracking', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...adminHeaders },
            body: JSON.stringify({ trackingNumber: trackNumber })
        });

        // Відправляємо повідомлення клієнту
        const r = await fetch(CONFIG.API_URL + '/messages/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...adminHeaders },
            body: JSON.stringify({ telegram_id: telegramId, text, parse_mode: 'HTML' })
        });

        if (r.ok) {
            if (resultEl) resultEl.innerHTML = '<span style="color:green;">✅ Відправлено!</span>';
            showToast('✅ Трекінг відправлено клієнту!');
            loadAdminOrders();
        } else throw new Error('Помилка');
    } catch(e) {
        if (resultEl) resultEl.innerHTML = '<span style="color:red;">❌ Помилка</span>';
        showToast('❌ Помилка відправки');
    }
}

window.setDeliveryFee = async function (orderId) {
    if (!orderId) {
        showToast('❌ Немає ID замовлення');
        return;
    }

    const feeRaw = prompt('Введи суму доставки (грн):');
    if (feeRaw === null) {
        return;
    }

    const fee = parseFloat(feeRaw);
    if (!Number.isFinite(fee) || fee <= 0) {
        showToast('❌ Невірна сума доставки');
        return;
    }

    const note = prompt('Коментар (необовʼязково):') || '';

    showLoading(true);

    try {
        const adminHeaders = getAdminHeaders();
        const response = await fetch(`${CONFIG.API_URL}/orders/${orderId}/delivery-fee`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                ...adminHeaders
            },
            body: JSON.stringify({
                deliveryFee: fee,
                note: note.trim()
            })
        });

        if (response.ok) {
            showToast('✅ Доставку встановлено');
            loadAdminOrders();
        } else {
            const error = await response.json();
            showToast(`❌ Помилка: ${error.error || 'Не вдалося встановити доставку'}`);
        }
    } catch (error) {
        console.error('Error setting delivery fee:', error);
        showToast('❌ Помилка встановлення доставки');
    } finally {
        showLoading(false);
    }
}

window.deletePromo = async function (code) {
    if (!code) {
        return;
    }

    if (!confirm(`Видалити промокод ${code}?`)) {
        return;
    }

    showLoading(true);

    try {
        await apiCall('DELETE', `/promocodes/${encodeURIComponent(code)}`);
        showToast('✅ Промокод видалено');
        showAdminTab('promocodes');
    } catch (error) {
        showToast(`❌ Помилка: ${error.message}`);
    } finally {
        showLoading(false);
    }
}
