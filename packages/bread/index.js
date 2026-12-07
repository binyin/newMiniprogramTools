const { createStore } = require('../../core/storage')
const { createToolSession } = require('../../core/tool-session')
const log = require('../../core/log')

const store = createStore('tool:bread')
const LEGACY_ORDERS_KEY = 'bread_orders'

const SILICONFLOW_KEY = "GwpDEAQIJx0kChkLABgfARMPEgUXLx04ARcWCAUAGRcFAA8dOAc2Ah4ZFhgGBgsUFg0T";
const SILICONFLOW_URL = 'https://api.siliconflow.cn/v1/chat/completions';
const SILICONFLOW_MODEL = 'deepseek-ai/DeepSeek-V3';

function decodeApiKey(encoded, key) {
  const decoded = decodeURIComponent(atob(encoded));
  let result = "";
  for (let i = 0; i < decoded.length; i++) {
    result += String.fromCharCode(decoded.charCodeAt(i) ^ key.charCodeAt(i % key.length));
  }
  return result;
}

function cleanAiResponse(content) {
  return content.replace(/```json/g, '').replace(/```/g, '').trim();
}

function standardizeOrders(aiResponse) {
  const rawList = aiResponse.orders || (Array.isArray(aiResponse) ? aiResponse : []);
  return rawList.map((entry, index) => ({
    id: entry.id || 'ORD-' + Date.now() + '-' + index,
    customerName: entry.userName || entry.customerName || "匿名",
    items: entry.items.map(i => ({
      name: i.name,
      count: parseInt(i.count || 0),
      price: parseFloat(i.price || 0)
    })),
    status: entry.status || 'normal',
    totalPrice: 0,
    originalIndex: entry.originalIndex !== undefined ? entry.originalIndex : index
  }));
}

function getInitialData() {
  return {
    rawText: '',
    orders: [],
    syncJson: '',
    isLoading: false,
    stats: { totalPrice: '0', collectedPrice: '0' },
    inventoryStats: [],
    sortedOrders: [],
    addSheetVisible: false,
    productCatalog: [],
    productCatalogNames: ['请选择品类'],
    catalogEmpty: false,
    addFormName: '',
    addFormRows: []
  };
}

function saveOrders(orders) {
  store.set('orders', orders);
}

function loadOrders() {
  const orders = store.get('orders', null);
  if (Array.isArray(orders)) return orders;
  try {
    const legacy = wx.getStorageSync(LEGACY_ORDERS_KEY);
    if (Array.isArray(legacy) && legacy.length) {
      store.set('orders', legacy);
      wx.removeStorageSync(LEGACY_ORDERS_KEY);
      log.info('bread.orders.migrate', { count: legacy.length });
      return legacy;
    }
  } catch (err) {
    log.warn('bread.orders.migrate.fail', { error: String(err) });
  }
  return [];
}

function generateId() {
  return 'ORD-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
}

function calculateStats(orders) {
  const active = orders.filter(o => o.status !== 'cancelled');
  const total = active.reduce((s, o) => s + parseFloat(o.totalPrice || 0), 0);
  const collected = orders.filter(o => o.status === 'picked').reduce((s, o) => s + parseFloat(o.totalPrice || 0), 0);
  return { totalPrice: total.toFixed(1), collectedPrice: collected.toFixed(1) };
}

function calculateInventoryStats(orders) {
  const map = {};
  orders.forEach(o => {
    if (o.status !== 'normal') return;
    o.items.forEach(i => {
      if (!map[i.name]) map[i.name] = { name: i.name, pending: 0, details: [] };
      map[i.name].pending += i.count;
      map[i.name].details.push({ customer: o.customerName, count: i.count });
    });
  });
  return Object.values(map).sort((a, b) => b.pending - a.pending);
}

function sortOrders(orders) {
  const weights = { 'normal': 0, 'picked': 1, 'cancelled': 2 };
  return [...orders].sort((a, b) => {
    const wA = weights[a.status] || 0;
    const wB = weights[b.status] || 0;
    if (wA !== wB) return wA - wB;
    return (a.originalIndex || 0) - (b.originalIndex || 0);
  });
}

function calculateTotalPrice(order) {
  return order.items.reduce((s, i) => s + (i.count * i.price), 0).toFixed(1);
}

function generateSyncJson(orders) {
  return JSON.stringify(orders.map(o => ({
    n: o.customerName,
    s: o.status,
    i: o.items.map(it => ({ n: it.name, c: it.count, p: it.price })),
    x: o.originalIndex
  })));
}

function extractProductCatalog(orders) {
  const map = {};
  orders.forEach(o => {
    if (o.status === 'cancelled') return;
    o.items.forEach(i => {
      if (i.name && !map[i.name]) map[i.name] = { name: i.name, price: parseFloat(i.price) || 0 };
    });
  });
  return Object.values(map).sort((a, b) => a.name.localeCompare(b.name));
}

function getCatalogNames(catalog) {
  return ['请选择品类', ...catalog.map(c => c.name)];
}

function getMaxOriginalIndex(orders) {
  if (!orders.length) return -1;
  return Math.max(...orders.map(o => o.originalIndex || 0));
}

function buildEmptyFormRow() {
  return {
    tempId: Date.now() + '-' + Math.random().toString(36).substr(2, 6),
    catalogIdx: 0,
    customName: '',
    customPrice: '',
    qty: 1,
    unitPrice: 0,
    subtotal: '0.0'
  };
}

function buildFormRows(count) {
  return Array.from({ length: count }, () => buildEmptyFormRow());
}

function calcSubtotal(row, qty) {
  return ((row.unitPrice || 0) * qty).toFixed(1);
}

function normalizeFormRow(row, catalog) {
  if (catalog.length === 0) {
    const name = (row.customName || '').trim();
    const price = parseFloat(row.customPrice) || 0;
    return { name, price, count: row.qty, valid: !!name && row.qty > 0 };
  }
  if (row.catalogIdx < 1 || row.catalogIdx > catalog.length) return null;
  const p = catalog[row.catalogIdx - 1];
  return { name: p.name, price: p.price, count: row.qty, valid: row.qty > 0 };
}

function buildNewOrder(name, items, maxOrigIdx) {
  return {
    id: generateId(),
    customerName: name,
    items: items.map(i => ({ name: i.name, count: i.count, price: i.price })),
    status: 'normal',
    totalPrice: items.reduce((s, i) => s + i.count * i.price, 0).toFixed(1),
    originalIndex: maxOrigIdx + 1
  };
}

function validateAddForm(name, formRows, catalog) {
  if (!name.trim()) return { ok: false, msg: '请填写预订人姓名' };
  const items = formRows.map(r => normalizeFormRow(r, catalog)).filter(Boolean);
  const validItems = items.filter(i => i.valid);
  if (!validItems.length) return { ok: false, msg: '至少填写一个有效品类' };
  return { ok: true, items: validItems };
}

Page({
  data: {
    ...getInitialData()
  },

  onLoad() {
    this.session = createToolSession('bread');
    const orders = loadOrders();
    this.updateOrdersData(orders);
  },

  onUnload() {
    if (this.session) this.session.dispose();
  },

  onRawTextInput(e) {
    this.setData({ rawText: e.detail.value });
  },

  onSyncJsonInput(e) {
    this.setData({ syncJson: e.detail.value });
  },

  onCustomerNameInput(e) {
    const { id } = e.currentTarget.dataset;
    const value = e.detail.value;
    const orders = this.data.orders.map(o => o.id === id ? { ...o, customerName: value } : o);
    this.updateOrdersData(orders);
  },

  onItemNameInput(e) {
    const { orderId, itemIdx } = e.currentTarget.dataset;
    const value = e.detail.value;
    const orders = this.data.orders.map(o => {
      if (o.id !== orderId) return o;
      const items = o.items.map((item, idx) => idx === itemIdx ? { ...item, name: value } : item);
      return { ...o, items };
    });
    this.updateOrdersData(orders);
  },

  onItemCountInput(e) {
    const { orderId, itemIdx } = e.currentTarget.dataset;
    const value = parseInt(e.detail.value) || 0;
    const orders = this.data.orders.map(o => {
      if (o.id !== orderId) return o;
      const items = o.items.map((item, idx) => idx === itemIdx ? { ...item, count: value } : item);
      return { ...o, items, totalPrice: calculateTotalPrice({ ...o, items }) };
    });
    this.updateOrdersData(orders);
  },

  incrementItem(e) {
    const { orderId, itemIdx } = e.currentTarget.dataset;
    const orders = this.data.orders.map(o => {
      if (o.id !== orderId) return o;
      const items = o.items.map((item, idx) => idx === itemIdx ? { ...item, count: item.count + 1 } : item);
      return { ...o, items, totalPrice: calculateTotalPrice({ ...o, items }) };
    });
    this.updateOrdersData(orders);
  },

  decrementItem(e) {
    const { orderId, itemIdx } = e.currentTarget.dataset;
    const orders = this.data.orders.map(o => {
      if (o.id !== orderId) return o;
      const items = o.items.map((item, idx) => idx === itemIdx && item.count > 0 ? { ...item, count: item.count - 1 } : item);
      return { ...o, items, totalPrice: calculateTotalPrice({ ...o, items }) };
    });
    this.updateOrdersData(orders);
  },

  markPicked(e) {
    this.updateOrderStatus(e.currentTarget.dataset.id, 'picked');
  },

  markCancelled(e) {
    this.updateOrderStatus(e.currentTarget.dataset.id, 'cancelled');
  },

  resetStatus(e) {
    this.updateOrderStatus(e.currentTarget.dataset.id, 'normal');
  },

  updateOrderStatus(id, status) {
    const orders = this.data.orders.map(o => o.id === id ? { ...o, status } : o);
    this.updateOrdersData(orders);
  },

  updateOrdersData(orders) {
    const stats = calculateStats(orders);
    const inventoryStats = calculateInventoryStats(orders);
    const sortedOrders = sortOrders(orders);
    const syncJson = generateSyncJson(orders);
    const productCatalog = extractProductCatalog(orders);
    const productCatalogNames = getCatalogNames(productCatalog);

    this.setData({ orders, stats, inventoryStats, sortedOrders, syncJson, productCatalog, productCatalogNames });
    saveOrders(orders);
  },

  async handleAiProcess() {
    if (!this.data.rawText.trim()) {
      wx.showToast({ title: '请先粘贴接龙文本', icon: 'none' });
      return;
    }

    const apiKey = decodeApiKey(SILICONFLOW_KEY, "handleAiProcess");
    if (!apiKey) {
      wx.showToast({ title: 'API密钥无效', icon: 'none' });
      return;
    }

    this.setData({ isLoading: true });

    try {
      const res = await new Promise((resolve, reject) => {
        const task = wx.request({
          url: SILICONFLOW_URL,
          method: 'POST',
          header: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + apiKey
          },
          data: {
            model: SILICONFLOW_MODEL,
            messages: [
              {
                role: "user",
                content: `你是一个高效的数据提取助手。请将微信群的馒头订购接龙数据结构化为 JSON 格式。

### 任务要求：
1. 提取所有用户的预订记录，严格对应产品名称、数量和价格。
2. 价格依据【产品与价格清单】。如果接龙中产品名称不完整（如"青团豆沙1"），请自动匹配清单中最接近的产品全称（"青团豆沙/芽菜肉"）。
3. 只返回纯 JSON 字符串，不要包含任何 Markdown 格式（如 \`\`\`json）或任何额外的解释文字。

### 待处理接龙数据：
${this.data.rawText}

### 输出格式：
{"orders":[{"userName":"用户名","items":[{"name":"产品全称","count":数量,"price":单价}]}]}`
              }
            ],
            temperature: 0.9
          },
          success: (res) => resolve(res),
          fail: (err) => reject(err)
        });
        if (this.session) this.session.track(() => task.abort());
      });

      if (res.statusCode === 200 && res.data.choices) {
        const content = res.data.choices[0].message.content;
        const cleaned = cleanAiResponse(content);
        const parsed = JSON.parse(cleaned);
        const orders = standardizeOrders(parsed);
        this.updateOrdersData(orders);
        wx.showToast({ title: '解析成功', icon: 'success' });
      } else {
        wx.showToast({ title: 'API返回错误', icon: 'none' });
      }
    } catch (err) {
      if (this.session && this.session.isDisposed()) return;
      log.error('bread.ai.fail', { error: err && err.errMsg ? err.errMsg : String(err) });
      wx.showToast({ title: '解析失败', icon: 'none' });
    } finally {
      if (!this.session || !this.session.isDisposed()) {
        this.setData({ isLoading: false });
      }
    }
  },

  copySyncData() {
    if (!this.data.syncJson) {
      wx.showToast({ title: '暂无数据', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: this.data.syncJson,
      success: () => wx.showToast({ title: '快照已复制', icon: 'success' })
    });
  },

  parseSyncData() {
    if (!this.data.syncJson) {
      wx.showToast({ title: '请先粘贴快照', icon: 'none' });
      return;
    }
    try {
      const data = JSON.parse(this.data.syncJson);
      const orders = data.map((o, index) => ({
        id: generateId(),
        customerName: o.n,
        status: o.s,
        items: o.i.map(it => ({ name: it.n, count: it.c, price: it.p })),
        originalIndex: o.x || index,
        totalPrice: 0
      }));
      orders.forEach(o => { o.totalPrice = calculateTotalPrice(o); });
      this.updateOrdersData(orders);
      wx.showToast({ title: '状态还原成功', icon: 'success' });
    } catch (e) {
      log.error('bread.sync.parse.fail', { error: String(e) });
      wx.showToast({ title: '快照代码无效', icon: 'none' });
    }
  },

  openAddSheet() {
    const catalog = this.data.productCatalog;
    this.setData({
      addSheetVisible: true,
      catalogEmpty: catalog.length === 0,
      addFormName: '',
      addFormRows: buildFormRows(1)
    });
    log.info('bread.add.open', { catalogSize: catalog.length });
  },

  closeAddSheet() {
    this.setData({ addSheetVisible: false });
  },

  onAddFormNameInput(e) {
    this.setData({ addFormName: e.detail.value });
  },

  onCatalogPick(e) {
    const idx = parseInt(e.detail.value);
    const rowIdx = e.currentTarget.dataset.rowIdx;
    const rows = this.data.addFormRows.map((r, i) => {
      if (i !== rowIdx) return r;
      const p = idx > 0 ? this.data.productCatalog[idx - 1] : null;
      const unitPrice = p ? p.price : 0;
      return { ...r, catalogIdx: idx, unitPrice, subtotal: calcSubtotal({ unitPrice }, r.qty) };
    });
    this.setData({ addFormRows: rows });
  },

  onCustomNameInput(e) {
    const rowIdx = e.currentTarget.dataset.rowIdx;
    const value = e.detail.value;
    const rows = this.data.addFormRows.map((r, i) => i === rowIdx ? { ...r, customName: value } : r);
    this.setData({ addFormRows: rows });
  },

  onCustomPriceInput(e) {
    const rowIdx = e.currentTarget.dataset.rowIdx;
    const value = e.detail.value;
    const rows = this.data.addFormRows.map((r, i) => {
      if (i !== rowIdx) return r;
      const price = parseFloat(value) || 0;
      return { ...r, customPrice: value, unitPrice: price, subtotal: calcSubtotal({ unitPrice: price }, r.qty) };
    });
    this.setData({ addFormRows: rows });
  },

  updateRowQty(rowIdx, qty) {
    const rows = this.data.addFormRows.map((r, i) =>
      i === rowIdx ? { ...r, qty, subtotal: calcSubtotal(r, qty) } : r
    );
    this.setData({ addFormRows: rows });
  },

  onRowQtyInput(e) {
    const rowIdx = e.currentTarget.dataset.rowIdx;
    const value = Math.max(1, parseInt(e.detail.value) || 1);
    this.updateRowQty(rowIdx, value);
  },

  incrementRowQty(e) {
    const rowIdx = e.currentTarget.dataset.rowIdx;
    this.updateRowQty(rowIdx, this.data.addFormRows[rowIdx].qty + 1);
  },

  decrementRowQty(e) {
    const rowIdx = e.currentTarget.dataset.rowIdx;
    this.updateRowQty(rowIdx, Math.max(1, this.data.addFormRows[rowIdx].qty - 1));
  },

  addFormRow() {
    this.setData({ addFormRows: [...this.data.addFormRows, buildEmptyFormRow()] });
  },

  removeFormRow(e) {
    const rowIdx = e.currentTarget.dataset.rowIdx;
    if (this.data.addFormRows.length <= 1) return;
    const rows = this.data.addFormRows.filter((_, i) => i !== rowIdx);
    this.setData({ addFormRows: rows });
  },

  submitAddForm() {
    const { addFormName: name, addFormRows: rows, productCatalog: catalog } = this.data;
    const result = validateAddForm(name, rows, catalog);
    if (!result.ok) {
      log.warn('bread.add.reject', { reason: result.msg, name, rowsCount: rows.length });
      wx.showToast({ title: result.msg, icon: 'none' });
      return;
    }
    try {
      const maxIdx = getMaxOriginalIndex(this.data.orders);
      const newOrder = buildNewOrder(name, result.items, maxIdx);
      const orders = [...this.data.orders, newOrder];
      this.updateOrdersData(orders);
      log.info('bread.add.success', { customer: name, items: result.items.length, orderId: newOrder.id });
      this.setData({ addSheetVisible: false, addFormName: '', addFormRows: [] });
      wx.showToast({ title: '预订成功', icon: 'success' });
    } catch (err) {
      log.error('bread.add.fail', { error: String(err), name });
      wx.showToast({ title: '提交失败', icon: 'none' });
    }
  }
});