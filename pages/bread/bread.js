const STORAGE_KEY = 'bread_orders';
const SYNC_KEY = 'bread_sync';

function getInitialData() {
  return {
    rawText: '',
    orders: [],
    syncJson: '',
    isLoading: false,
    stats: { totalPrice: '0', collectedPrice: '0' },
    inventoryStats: [],
    sortedOrders: []
  };
}

function saveOrders(orders) {
  wx.setStorageSync(STORAGE_KEY, orders);
}

function loadOrders() {
  return wx.getStorageSync(STORAGE_KEY) || [];
}

function clearOrders() {
  wx.removeStorageSync(STORAGE_KEY);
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

Page({
  data: {
    ...getInitialData()
  },

  onLoad() {
    const orders = loadOrders();
    this.updateOrdersData(orders);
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

    this.setData({ orders, stats, inventoryStats, sortedOrders, syncJson });
    saveOrders(orders);
  },

  handleAiProcess() {
    if (!this.data.rawText.trim()) {
      wx.showToast({ title: '请先粘贴接龙文本', icon: 'none' });
      return;
    }
    wx.showToast({ title: 'AI解析功能需配置API', icon: 'none' });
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
      wx.showToast({ title: '快照代码无效', icon: 'none' });
    }
  }
});