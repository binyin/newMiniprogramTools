const STORAGE_KEY = 'seller_products';

function getInitialData() {
  return {
    mode: 'amount',
    productName: '',
    unitPrice: '',
    weightSpec: '',
    inputAmount: '',
    inputWeight: '',
    resultWeight: 0,
    resultAmount: 0,
    products: []
  };
}

function loadProducts() {
  return wx.getStorageSync(STORAGE_KEY) || [];
}

function saveProducts(products) {
  wx.setStorageSync(STORAGE_KEY, products);
}

function calcAmountToWeight(amount, unitPrice, weightSpec) {
  if (!amount || !unitPrice || !weightSpec) return 0;
  return ((amount / unitPrice) * weightSpec).toFixed(1);
}

function calcWeightToAmount(weight, unitPrice, weightSpec) {
  if (!weight || !unitPrice || !weightSpec) return 0;
  return ((weight / weightSpec) * unitPrice).toFixed(1);
}

Page({
  data: {
    ...getInitialData()
  },

  onLoad() {
    const products = loadProducts();
    this.setData({ products });
  },

  onProductNameInput(e) {
    this.setData({ productName: e.detail.value });
  },

  onUnitPriceInput(e) {
    this.setData({ unitPrice: e.detail.value });
    this.recalculate();
  },

  onWeightSpecInput(e) {
    this.setData({ weightSpec: e.detail.value });
    this.recalculate();
  },

  onAmountInput(e) {
    this.setData({ inputAmount: e.detail.value });
    this.recalculate();
  },

  onWeightInput(e) {
    this.setData({ inputWeight: e.detail.value });
    this.recalculate();
  },

  switchMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode });
    this.recalculate();
  },

  recalculate() {
    const { mode, inputAmount, inputWeight, unitPrice, weightSpec } = this.data;
    if (mode === 'amount') {
      const resultWeight = calcAmountToWeight(inputAmount, unitPrice, weightSpec);
      this.setData({ resultWeight });
    } else {
      const resultAmount = calcWeightToAmount(inputWeight, unitPrice, weightSpec);
      this.setData({ resultAmount });
    }
  },

  addProduct() {
    const { productName, unitPrice, weightSpec, products } = this.data;
    if (!productName || !unitPrice || !weightSpec) {
      wx.showToast({ title: '请填写完整商品信息', icon: 'none' });
      return;
    }
    const newProduct = {
      id: Date.now(),
      name: productName,
      price: parseFloat(unitPrice),
      weight: parseFloat(weightSpec)
    };
    const newProducts = [...products, newProduct];
    saveProducts(newProducts);
    this.setData({
      products: newProducts,
      productName: '',
      unitPrice: '',
      weightSpec: ''
    });
    wx.showToast({ title: '添加成功', icon: 'success' });
  },

  selectProduct(e) {
    const product = this.data.products[e.currentTarget.dataset.index];
    this.setData({
      productName: product.name,
      unitPrice: String(product.price),
      weightSpec: String(product.weight),
      inputAmount: '',
      inputWeight: '',
      resultWeight: 0,
      resultAmount: 0
    });
  },

  deleteProduct(e) {
    const index = e.currentTarget.dataset.index;
    const newProducts = this.data.products.filter((_, i) => i !== index);
    saveProducts(newProducts);
    this.setData({ products: newProducts });
    wx.showToast({ title: '已删除', icon: 'success' });
  }
});