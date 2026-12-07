const { createToolSession } = require('../../core/tool-session')

const PRESETS = [
  { name: '牛奶小馒头', basePrice: 4, baseWeight: 150, color: '#00f0ff' },
  { name: '彩色小馒头', basePrice: 5, baseWeight: 200, color: '#bd00ff' },
  { name: '通用散装件', basePrice: 10, baseWeight: 500, color: '#39ff14', configurable: true }
];

Page({
  data: {
    presets: PRESETS,
    currentIndex: 0,
    isAmountMode: true,
    inputValue: '',
    resultValue: '0.0',
    inputLabel: '¥',
    resultUnit: '克 (g)',
    modeTips: '当前模式：输入金额算重量',
    customPrice: '',
    customWeight: ''
  },

  onLoad() {
    this.session = createToolSession('seller')
  },

  onUnload() {
    if (this.session) this.session.dispose()
  },

  switchType(e) {
    const index = e.currentTarget.dataset.index;
    if (index === this.data.currentIndex) return;
    wx.vibrateShort({ type: 'light' });
    this.setData({ currentIndex: index });
    this.doCalculation();
  },

  toggleMode() {
    wx.vibrateShort({ type: 'light' });
    const isAmountMode = !this.data.isAmountMode;
    this.setData({
      isAmountMode,
      inputLabel: isAmountMode ? '¥' : 'g',
      resultUnit: isAmountMode ? '克 (g)' : '元 (¥)',
      modeTips: isAmountMode ? '当前模式：输入金额算重量' : '当前模式：输入重量算金额',
      inputValue: '',
      resultValue: isAmountMode ? '0.0' : '0.00'
    });
  },

  onInput(e) {
    this.setData({ inputValue: e.detail.value });
    this.doCalculation();
  },

  onCustomPrice(e) {
    this.setData({ customPrice: e.detail.value });
    this.doCalculation();
  },

  onCustomWeight(e) {
    this.setData({ customWeight: e.detail.value });
    this.doCalculation();
  },

  doCalculation() {
    const input = parseFloat(this.data.inputValue);
    if (!input || input <= 0) {
      this.setData({ resultValue: this.data.isAmountMode ? '0.0' : '0.00' });
      return;
    }
    const preset = PRESETS[this.data.currentIndex];
    let basePrice = preset.basePrice;
    let baseWeight = preset.baseWeight;
    if (preset.configurable) {
      if (this.data.customPrice) basePrice = parseFloat(this.data.customPrice);
      if (this.data.customWeight) baseWeight = parseFloat(this.data.customWeight);
    }
    if (this.data.isAmountMode) {
      this.setData({ resultValue: (input * (baseWeight / basePrice)).toFixed(1) });
    } else {
      this.setData({ resultValue: (input * (basePrice / baseWeight)).toFixed(2) });
    }
  },

  addValue(e) {
    wx.vibrateShort({ type: 'light' });
    const val = parseFloat(e.currentTarget.dataset.val);
    const current = parseFloat(this.data.inputValue) || 0;
    this.setData({ inputValue: String(current + val) });
    this.doCalculation();
  },

  clearValue() {
    wx.vibrateShort({ type: 'light' });
    this.setData({ inputValue: '', resultValue: this.data.isAmountMode ? '0.0' : '0.00' });
  }
});
