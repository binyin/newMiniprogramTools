const STORAGE_KEY = 'finance_records';

function getInitialData() {
  return {
    balance: '0.00',
    records: [],
    type: 'expense',
    amount: '',
    description: ''
  };
}

function loadRecords() {
  return wx.getStorageSync(STORAGE_KEY) || [];
}

function saveRecords(records) {
  wx.setStorageSync(STORAGE_KEY, records);
}

function calculateBalance(records) {
  return records.reduce((acc, record) => {
    return record.type === 'income' 
      ? acc + parseFloat(record.amount)
      : acc - parseFloat(record.amount);
  }, 0).toFixed(2);
}

function formatTime() {
  const now = new Date();
  const month = (now.getMonth() + 1).toString().padStart(2, '0');
  const day = now.getDate().toString().padStart(2, '0');
  const hours = now.getHours().toString().padStart(2, '0');
  const minutes = now.getMinutes().toString().padStart(2, '0');
  return `${month}-${day} ${hours}:${minutes}`;
}

Page({
  data: {
    ...getInitialData()
  },

  onLoad() {
    this.loadSavedData();
  },

  loadSavedData() {
    const records = loadRecords();
    const balance = calculateBalance(records);
    this.setData({ records, balance });
  },

  switchType(e) {
    this.setData({ type: e.currentTarget.dataset.type });
  },

  onAmountInput(e) {
    this.setData({ amount: e.detail.value });
  },

  onDescInput(e) {
    this.setData({ description: e.detail.value });
  },

  addRecord() {
    const { type, amount, description, records } = this.data;
    
    if (!amount || isNaN(parseFloat(amount))) {
      wx.showToast({ title: '请输入有效金额', icon: 'none' });
      return;
    }

    const newRecord = {
      id: Date.now(),
      type,
      amount: parseFloat(amount).toFixed(2),
      description: description || (type === 'income' ? '收入' : '支出'),
      time: formatTime()
    };

    const newRecords = [newRecord, ...records];
    const balance = calculateBalance(newRecords);
    
    saveRecords(newRecords);
    this.setData({ 
      records: newRecords, 
      balance,
      amount: '',
      description: ''
    });

    wx.showToast({ title: '添加成功', icon: 'success' });
  },

  clearAllRecords() {
    wx.showModal({
      title: '确认清空',
      content: '确定要清空所有记录吗？',
      success: (res) => {
        if (res.confirm) {
          saveRecords([]);
          this.setData({ records: [], balance: '0.00' });
          wx.showToast({ title: '已清空', icon: 'success' });
        }
      }
    });
  }
});