const STORAGE_KEY = 'bread_orders';

function getInitialData() {
  return {};
}

function saveOrders(orders) {
  wx.setStorageSync(STORAGE_KEY, orders);
}

function loadOrders() {
  return wx.getStorageSync(STORAGE_KEY) || {};
}

function clearOrders() {
  wx.removeStorageSync(STORAGE_KEY);
}

Page({
  data: {
    ...getInitialData()
  },

  onLoad() {
    this.loadSavedOrders();
  },

  loadSavedOrders() {
    const orders = loadOrders();
    this.setData(orders);
  },

  saveOrders(orders) {
    saveOrders(orders);
  },

  clearOrders() {
    clearOrders();
    this.setData(getInitialData());
  }
});
