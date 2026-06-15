const STORAGE_KEY = 'finance_data';

function getInitialData() {
  return {};
}

function saveData(data) {
  wx.setStorageSync(STORAGE_KEY, data);
}

function loadData() {
  return wx.getStorageSync(STORAGE_KEY) || {};
}

function clearData() {
  wx.removeStorageSync(STORAGE_KEY);
}

Page({
  data: {
    ...getInitialData()
  },

  onLoad() {
    this.loadSavedData();
  },

  loadSavedData() {
    const data = loadData();
    this.setData(data);
  },

  saveData(data) {
    saveData(data);
  },

  clearData() {
    clearData();
    this.setData(getInitialData());
  }
});
