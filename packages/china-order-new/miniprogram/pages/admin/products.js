// pages/admin/products.js
const { getAllProducts, addProduct, updateProduct, deleteProduct } = require('../../utils/db')
const store = require('../../runtime/store.js')
const cloud = require('../../runtime/cloud.js')

const MAX_IMAGES = 6
const MAX_PER_DESC = 100
const MAX_TOTAL_DESC = 1000

Page({
  data: {
    products: [],
    showModal: false,
    editId: null,
    form: {
      name: '',
      price: '',
      unit: '个',
      image_url: '',
      images: [],
      desc_intro: '',
      desc_taste: '',
      desc_ingredients: '',
      desc_calorie: '',
      desc_method: '',
      desc_shelfLife: ''
    },
    saving: false,
    uploading: false
  },

  onLoad() {
    store.init()
    if (!store.adminInfo) {
      wx.redirectTo({ url: '/packages/china-order-new/miniprogram/pages/admin/login' })
      return
    }
    this.loadProducts()
  },

  onShow() {
    this.loadProducts()
  },

  loadProducts() {
    getAllProducts().then(res => {
      this.setData({ products: res.data })
    })
  },

  showAddModal() {
    this.setData({
      showModal: true,
      editId: null,
      form: {
        name: '',
        price: '',
        unit: '个',
        image_url: '',
        images: [],
        desc_intro: '',
        desc_taste: '',
        desc_ingredients: '',
        desc_calorie: '',
        desc_method: '',
        desc_shelfLife: ''
      }
    })
  },

  showEditModal(e) {
    const index = e.currentTarget.dataset.index
    const item = this.data.products[index]
    let desc = {}
    if (item.description) {
      try { desc = JSON.parse(item.description) || {} } catch (err) { desc = {} }
    }
    this.setData({
      showModal: true,
      editId: item._id,
      form: {
        name: item.name,
        price: String(item.price),
        unit: item.unit || '个',
        image_url: item.image_url || '',
        images: Array.isArray(item.images) ? item.images.slice() : [],
        desc_intro: desc.intro || '',
        desc_taste: desc.taste || '',
        desc_ingredients: desc.ingredients || '',
        desc_calorie: desc.calorie || '',
        desc_method: desc.method || '',
        desc_shelfLife: desc.shelfLife || ''
      }
    })
  },

  closeModal() {
    this.setData({ showModal: false })
  },

  onFormInput(e) {
    const field = e.currentTarget.dataset.field
    const form = { ...this.data.form, [field]: e.detail.value }
    this.setData({ form })
  },

  onDescInput(e) {
    const field = e.currentTarget.dataset.field
    let value = e.detail.value || ''
    if (value.length > MAX_PER_DESC) {
      value = value.slice(0, MAX_PER_DESC)
      wx.showToast({ title: `每段最多 ${MAX_PER_DESC} 字`, icon: 'none' })
    }
    this.setData({ [`form.${field}`]: value })
  },

  chooseImage() {
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const tempFilePath = res.tempFiles[0].tempFilePath
        this.setData({ 'form.tempImage': tempFilePath, uploading: true })

        wx.compressImage({
          src: tempFilePath,
          quality: 80,
          success: (compressRes) => {
            this.uploadImage(compressRes.tempFilePath)
          },
          fail: () => {
            this.setData({ uploading: false })
            this.uploadImage(tempFilePath)
          }
        })
      }
    })
  },

  uploadImage(filePath) {
    const cloudPath = `products/${Date.now()}-${Math.random().toString(36).substr(2)}.jpg`

    cloud.uploadFile({
      cloudPath,
      filePath,
      success: res => {
        this.setData({
          'form.image_url': res.fileID,
          uploading: false
        })
        wx.showToast({ title: '图片上传成功', icon: 'success' })
      },
      fail: err => {
        this.setData({ uploading: false })
        wx.showToast({ title: '上传失败', icon: 'error' })
        console.error('uploadImage fail:', err)
      }
    })
  },

  chooseDetailImages() {
    const remain = MAX_IMAGES - (this.data.form.images || []).length
    if (remain <= 0) {
      wx.showToast({ title: `最多 ${MAX_IMAGES} 张`, icon: 'none' })
      return
    }
    wx.chooseMedia({
      count: remain,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      success: (res) => {
        const tempFiles = res.tempFiles || []
        if (tempFiles.length === 0) return
        this._uploadDetailBatch(tempFiles, 0, [])
      },
      fail: () => {}
    })
  },

  _uploadDetailBatch(tempFiles, index, uploaded) {
    if (index >= tempFiles.length) {
      const images = (this.data.form.images || []).concat(uploaded)
      this.setData({ 'form.images': images, 'form.uploadingDetail': false })
      wx.showToast({ title: '详情图已添加', icon: 'success' })
      return
    }
    if (uploaded.length + (this.data.form.images || []).length >= MAX_IMAGES) {
      this.setData({ 'form.uploadingDetail': false })
      return
    }
    if (index === 0) this.setData({ 'form.uploadingDetail': true })
    const tempFilePath = tempFiles[index].tempFilePath
    const cloudPath = `products/detail/${Date.now()}-${Math.random().toString(36).substr(2)}.jpg`

    const doUpload = (fp) => {
      cloud.uploadFile({
        cloudPath,
        filePath: fp,
        success: (r) => {
          uploaded.push(r.fileID)
          this._uploadDetailBatch(tempFiles, index + 1, uploaded)
        },
        fail: (err) => {
          console.error('uploadDetail fail:', err)
          wx.showToast({ title: '部分图片上传失败', icon: 'none' })
          this._uploadDetailBatch(tempFiles, index + 1, uploaded)
        }
      })
    }

    wx.compressImage({
      src: tempFilePath,
      quality: 80,
      success: (cr) => doUpload(cr.tempFilePath),
      fail: () => doUpload(tempFilePath)
    })
  },

  removeDetailImage(e) {
    const { index } = e.currentTarget.dataset
    const images = (this.data.form.images || []).slice()
    images.splice(index, 1)
    this.setData({ 'form.images': images })
  },

  saveProduct() {
    const { name, price, unit, image_url, images,
      desc_intro, desc_taste, desc_ingredients,
      desc_calorie, desc_method, desc_shelfLife } = this.data.form
    if (!name.trim()) {
      wx.showToast({ title: '请输入产品名称', icon: 'none' }); return
    }
    const priceNum = parseFloat(price)
    if (isNaN(priceNum) || priceNum <= 0) {
      wx.showToast({ title: '请输入有效价格', icon: 'none' }); return
    }

    const descObj = {
      intro: (desc_intro || '').trim(),
      taste: (desc_taste || '').trim(),
      ingredients: (desc_ingredients || '').trim(),
      calorie: (desc_calorie || '').trim(),
      method: (desc_method || '').trim(),
      shelfLife: (desc_shelfLife || '').trim()
    }
    const total = Object.values(descObj).join('').length
    if (total > MAX_TOTAL_DESC) {
      wx.showToast({ title: `6段总计不超过 ${MAX_TOTAL_DESC} 字`, icon: 'none' }); return
    }

    this.setData({ saving: true })
    const data = {
      name: name.trim(),
      price: priceNum,
      unit: (unit || '').trim() || '个',
      image_url: image_url || '',
      images: Array.isArray(images) ? images.slice() : [],
      description: JSON.stringify(descObj)
    }

    const op = this.data.editId
      ? updateProduct(this.data.editId, data)
      : addProduct(data)

    op.then(() => {
      this.setData({ saving: false, showModal: false })
      wx.showToast({ title: '保存成功', icon: 'success' })
      this.loadProducts()
    }).catch(() => {
      this.setData({ saving: false })
      wx.showToast({ title: '保存失败', icon: 'error' })
    })
  },

  deleteProduct(e) {
    const { id } = e.currentTarget.dataset
    deleteProduct(id).then(() => {
      wx.vibrateShort()
      wx.showToast({ title: '已删除', icon: 'success' })
      this.loadProducts()
    }).catch(() => {
      wx.showToast({ title: '删除失败', icon: 'error' })
    })
  }
})
