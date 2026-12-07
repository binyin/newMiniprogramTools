// pages/user/index.js
const { getMenuByDate, getUserTodayOrder, deleteOrder } = require('../../utils/db')
const { sanitizePhone, isValidPhone, PHONE_REGEX } = require('../../utils/phone.js')
const logger = require('../../utils/logger')
const store = require('../../runtime/store.js')
const cloud = require('../../runtime/cloud.js')

const TAG = 'user:index'

Page({
  data: {
    menuList: [],
    totalPrice: '0.00',
    hasSelected: false,
    submittedOrders: [],
    showModal: false,
    customerName: '',
    customerPhone: '',
    orderSummary: [],
    submitting: false,
    hasProfile: false,
    tempNickname: '',
    tempAvatarUrl: '',
    orderMode: 'order',
    showContactModal: false,
    contactPhone: '13126984550',
    dateList: [],
    selectedDate: '',
    dateIndex: 7,
    swiperCurrent: 7,
    showMorePopup: false,
    showDatePicker: false,
    formatDate: '',
    showQtyModal: false,
    editQtyIndex: 0,
    editQtyValue: '',
    saveToUserTable: true,
    statusText: {
      pending: '待取货',
      completed: '已完成',
      cancelled: '已取消'
    }
  },

  onLoad() {
    store.init()
    const systemInfo = wx.getSystemInfoSync()
    logger.info(TAG + ':onLoad', { 
      time: new Date().toISOString(),
      system: systemInfo,
      version: wx.envVersion
    })
    this.initDateList()
    this.checkAuthStatus()
  },

  onShow() {
    this.checkAuthStatus()
    this.loadMenu()
    this.loadMyOrders()
    this.loadOrderMode()
  },

  loadOrderMode() {
    cloud.callFunction({
      name: 'getSystemConfig',
      data: { key: 'order_mode' }
    }).then(res => {
      const mode = res.result?.value || 'order'
      console.log('[user:index] orderMode:', mode)
      this.setData({ orderMode: mode })
    }).catch(e => {
      console.log('[user:index] orderMode error:', e.message)
      this.setData({ orderMode: 'order' })
    })
  },

  initDateList() {
    const dates = []
    const today = new Date()
    const weekDays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
    for (let i = -7; i <= 7; i++) {
      const d = new Date(today.getTime() + i * 24 * 3600 * 1000)
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const weekday = weekDays[d.getDay()]
      let label = ''
      let className = ''
      if (i < 0) {
        label = `${Math.abs(i)}天前`
        className = 'prev'
      } else if (i === 0) {
        label = '今天'
        className = 'active'
      } else if (i === 1) {
        label = '明天'
        className = 'next'
      } else {
        label = weekday
      }
      const isPast = i < 0
      dates.push({ date: dateStr, label, day: d.getDate(), weekday, className, isPast })
    }
    const centerIndex = 7
    this.setData({
      dateList: dates,
      selectedDate: dates[centerIndex].date,
      dateIndex: centerIndex,
      swiperCurrent: centerIndex,
      formatDate: dates[centerIndex].weekday
    })
this.loadMenu()
    this.loadMyOrders()
  },

  getTodayStr() {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  },

  loadMenu() {
    logger.info(TAG + ':loadMenu', { start: true, selectedDate: this.data.selectedDate })
    const todayStr = this.getTodayStr()
    const targetDate = this.data.selectedDate || todayStr
    return getMenuByDate(targetDate).then(res => {
      const defaultTags = ['手工', '现蒸', '招牌', '推荐']
      const isPast = targetDate < todayStr
      const list = (res.data || []).map((item, index) => ({ 
        ...item, 
        qty: 0,
        disabled: isPast,
        tags: item.tags && item.tags.length > 0 
          ? item.tags 
          : [defaultTags[index % defaultTags.length]]
      }))
      logger.info(TAG + ':loadMenu', { count: list.length, date: res.menuInfo?.date, selected: targetDate, isPast })
      this.setData({ menuList: list })
      this.calcTotal()
    }).catch((err) => {
      this.setData({ menuList: [] })
      logger.error(TAG + ':loadMenu', { error: err.message || String(err) })
    })
  },

  MAX_ORDER_QTY: 50,

  increase(e) {
    if (this.data.orderMode === 'browse') {
      this.setData({ showContactModal: true })
      return
    }
    const index = e.currentTarget.dataset.index
    const list = this.data.menuList
    const item = list[index]
    if (item.disabled) {
      wx.showToast({ title: '该菜单已过期', icon: 'none' })
      return
    }
    const currentQty = list[index].qty || 0
    if (currentQty >= this.MAX_ORDER_QTY) {
      wx.showToast({ title: `每种最多订${this.MAX_ORDER_QTY}个`, icon: 'none' })
      return
    }
    list[index].qty = currentQty + 1
    this.setData({ menuList: list })
    logger.info(TAG + ':increase', { index, qty: list[index].qty })
    this.calcTotal()
  },

  decrease(e) {
    if (this.data.orderMode === 'browse') return
    const index = e.currentTarget.dataset.index
    const list = this.data.menuList
    const item = list[index]
    if (item.disabled || !list[index].qty) {
      return
    }
    list[index].qty -= 1
    this.setData({ menuList: list })
    logger.info(TAG + ':decrease', { index, qty: list[index].qty })
    this.calcTotal()
  },

  editQty(e) {
    const index = e.currentTarget.dataset.index
    const list = this.data.menuList
    const item = list[index]
    if (item.disabled) return
    this.setData({
      showQtyModal: true,
      editQtyIndex: index,
      editQtyValue: String(item.qty || 0)
    })
  },

  onQtyInput(e) {
    const value = (e.detail.value || '').replace(/[^\d]/g, '').slice(0, 2)
    this.setData({ editQtyValue: value })
  },

  confirmQtyEdit() {
    const list = this.data.menuList
    const index = this.data.editQtyIndex
    const inputQty = parseInt(this.data.editQtyValue) || 0
    const maxQty = this.MAX_ORDER_QTY
    if (inputQty < 0 || inputQty > maxQty) {
      wx.showToast({ title: `超出范围(0-${maxQty})`, icon: 'none' })
      return
    }
    list[index].qty = inputQty
    this.setData({ menuList: list, showQtyModal: false })
    this.calcTotal()
  },

  closeQtyModal() {
    this.setData({ showQtyModal: false })
  },

  onImageError(e) {
    const index = e.currentTarget.dataset.index
    const list = this.data.menuList
    if (list[index]) {
      logger.warn(TAG + ':onImageError', { index, url: list[index].image_url })
      list[index].image_url = ''
      this.setData({ menuList: list })
    }
  },

  async onPullDownRefresh() {
    logger.info(TAG + ':onPullDownRefresh', { action: 'refresh' })
    await this.loadMenu()
    wx.stopPullDownRefresh()
  },

  onReachBottom() {
    logger.info(TAG + ':onReachBottom', { action: 'loadMore' })
    this.loadMyOrders()
  },

  calcTotal() {
    const list = this.data.menuList
    let total = 0
    let hasSelected = false
    list.forEach(item => {
      if (item.qty > 0) {
        total += item.price * item.qty
        hasSelected = true
      }
    })
    this.setData({ totalPrice: total.toFixed(2), hasSelected })
  },

  cancelAllItems() {
    logger.info(TAG + ':cancelAllItems', { action: 'clear' })
    const list = this.data.menuList.map(item => ({ ...item, qty: 0 }))
    this.setData({ menuList: list })
    this.calcTotal()
  },

  loadMyOrders() {
    if (this.loadingOrders) return
    this.loadingOrders = true
    const selectedDate = this.data.selectedDate || this.getTodayStr()
    console.log('[user:index:loadMyOrders] start, date:', selectedDate)
    
    getUserTodayOrder(selectedDate).then(res => {
      const orders = (res.data || []).map(o => ({ ...o, id_short: (o._id || '').slice(-8) }))
      const orderCount = orders.length
      this.setData({ submittedOrders: orders })
      this.loadingOrders = false
      logger.info(TAG + ':loadMyOrders] success', {
        count: orderCount,
        date: selectedDate,
        orders: orders.length > 0 ? orders.map(o => ({
          id: o._id,
          status: o.status,
          customer_nickname: o.customer_nickname || '(empty)',
          customer_name: o.customer_name || '(empty)',
          customer_id: o.customer_id ? o.customer_id.slice(-8) + '...' : '(empty)',
          items: o.items?.length
        })) : 'empty'
      })
    }).catch((err) => {
      this.loadingOrders = false
      logger.error(TAG + ':loadMyOrders] error', { message: err.message || String(err) })
    })
  },

  submitOrder() {
    const summary = this.data.menuList
      .filter(item => item.qty > 0)
      .map(item => ({
        name: item.name,
        qty: item.qty,
        subtotal: (item.price * item.qty).toFixed(2)
      }))
    this.setData({ showModal: true, orderSummary: summary })
  },

  closeModal() {
    this.setData({ showModal: false })
  },

  onPhoneInput(e) {
    const value = sanitizePhone(e.detail.value)
    this.setData({
      customerPhone: value,
      phoneError: value.length > 0 && !PHONE_REGEX.test(value)
    })
  },

  onNameInput(e) {
    const value = (e.detail.value || '').trim()
    this.setData({ customerName: value })
  },

  confirmOrder() {
    const userProfile = wx.getStorageSync('userProfile') || {}
    const tempNickname = this.data.tempNickname || ''
    const tempAvatarUrl = this.data.tempAvatarUrl || ''
    const name = (this.data.customerName || '').trim()
    const phone = this.data.customerPhone || ''

    if (this.data.phoneError) {
      wx.showToast({ title: '请输入正确的 11 位手机号', icon: 'none' })
      return
    }

    if (!this.data.hasProfile) {
      if (!tempNickname) {
        wx.showToast({ title: '请输入预订人', icon: 'none' })
        return
      }
    }

    const avatarUrl = tempAvatarUrl || userProfile.avatarUrl || ''

    if (this.data.saveToUserTable) {
      wx.setStorageSync('userProfile', {
        nickname: name || tempNickname || userProfile.nickname || '',
        avatarUrl: avatarUrl,
        phone: phone
      })
      this.setData({
        hasProfile: true,
        tempNickname: '',
        tempAvatarUrl: ''
      })
    } else {
      this.setData({
        tempNickname: '',
        tempAvatarUrl: ''
      })
    }

    const items = this.data.menuList
      .filter(i => i.qty > 0)
      .map(i => ({ 
        product_id: (i._id || '').toString().slice(0, 100), 
        name: (i.name || '').slice(0, 50), 
        num: Math.min(Math.max(1, parseInt(i.qty) || 0), 50)
      }))

    if (items.length === 0) {
      wx.showToast({ title: '请选择产品', icon: 'none' })
      return
    }

    const cachedWxNickname = wx.getStorageSync('wxNickname') || ''
    if (cachedWxNickname) {
      this.doSubmitOrder(items, name, phone, cachedWxNickname)
    } else {
      this.fetchWxNicknameAndSubmit(items, name, phone)
    }
  },

  fetchWxNicknameAndSubmit(items, name, phone) {
    wx.getUserProfile({
      desc: '用于记录下单人的微信身份',
      success: (res) => {
        const wxNickname = (res.userInfo && res.userInfo.nickName) || ''
        console.log('[user:index:confirmOrder] getUserProfile success, wxNickname:', wxNickname)
        if (wxNickname) {
          wx.setStorageSync('wxNickname', wxNickname)
        }
        this.doSubmitOrder(items, name, phone, wxNickname)
      },
      fail: (err) => {
        console.log('[user:index:confirmOrder] getUserProfile fail:', err && err.errMsg)
        this.doSubmitOrder(items, name, phone, '')
      }
    })
  },

  doSubmitOrder(items, name, phone, wxNickname) {
    console.log('[user:index:confirmOrder] submitting, items:', items.length, 'total:', this.data.totalPrice, 'name:', name, 'phone:', phone, 'wxNickname:', wxNickname, 'save:', this.data.saveToUserTable)

    this.setData({ submitting: true })

    const savedProfile = wx.getStorageSync('userProfile') || {}
    
    cloud.callFunction({
      name: 'createOrder',
      data: {
        items,
        total_price: parseFloat(this.data.totalPrice) || 0,
        date: this.data.selectedDate || this.getTodayStr(),
        customer_nickname: name,
        customer_phone: phone,
        wx_nickname: wxNickname
      }
    }).then(res => {
      this.setData({ submitting: false })
      const result = res.result
      if (result.success) {
        if (this.data.saveToUserTable && (name || phone || wxNickname)) {
          cloud.callFunction({
            name: 'saveUser',
            data: {
              nickname: name || savedProfile.nickname || '',
              avatarUrl: savedProfile.avatarUrl || '',
              phone: phone || null,
              wx_nickname: wxNickname || ''
            }
          }).catch(e => logger.error(TAG + ':saveUser', { error: e.message }))
        }
        const menuList = this.data.menuList.map(i => ({ ...i, qty: 0 }))
        this.setData({ menuList, showModal: false })
        logger.info(TAG + ':confirmOrder', { success: true, orderId: result.orderId })
        this.calcTotal()
        wx.showToast({ title: '预定成功！', icon: 'success' })
        this.loadMenu()
        this.loadMyOrders()
      } else {
        logger.warn(TAG + ':confirmOrder', { success: false, message: result.message })
        wx.showModal({ title: '提交失败', content: result.message, showCancel: false })
      }
    }).catch((err) => {
      this.setData({ submitting: false })
      logger.error(TAG + ':confirmOrder', { error: err.message || String(err) })
      wx.showToast({ title: '网络错误，请重试', icon: 'error' })
    })
  },

  cancelOrder(e) {
    const id = e.currentTarget.dataset.id
    
    console.log('[user:index:cancelOrder] orderId:', id)
    this.createOrderExitAnimation(id)
    
    wx.showLoading({ title: '处理中', mask: true })
    
    cloud.callFunction({
      name: 'cancelOrder',
      data: { orderId: id }
    }).then(res => {
      wx.hideLoading()
      if (res.result.success) {
        wx.vibrateShort()
        logger.info(TAG + ':cancelOrder', { success: true, orderId: id })
        wx.showToast({ 
          title: '已取消', 
          icon: 'success',
          duration: 1500
        })
        this.loadMenu()
      } else {
        logger.warn(TAG + ':cancelOrder', { success: false, message: res.result.message })
        this.loadMyOrders()
        wx.showToast({ title: res.result.message || '取消失败', icon: 'none' })
      }
    }).catch((err) => {
      wx.hideLoading()
      logger.error(TAG + ':cancelOrder', { error: err.message || String(err) })
      this.loadMyOrders()
      wx.showToast({ title: '取消失败', icon: 'error' })
    })
  },

  deleteOrder(e) {
    const id = e.currentTarget.dataset.id
    
    wx.showModal({
      title: '确认删除',
      content: '确认删除该订单?',
      confirmText: '删除',
      success: (res) => {
        if (res.confirm) {
          wx.showLoading({ title: '处理中', mask: true })
          
          deleteOrder(id).then(() => {
            wx.hideLoading()
            wx.showToast({ title: '已删除', icon: 'success' })
            this.loadMyOrders()
          }).catch(() => {
            wx.hideLoading()
            wx.showToast({ title: '删除失败', icon: 'error' })
          })
        }
      }
    })
  },

  createOrderExitAnimation(orderId) {
    const animation = wx.createAnimation({
      duration: 300,
      timingFunction: 'ease-out'
    })
    
    animation.opacity(0).height(0).step()
    
    const orders = this.data.submittedOrders.map(order => {
      if (order._id === orderId) {
        return { ...order, animationData: animation.export() }
      }
      return order
    })
    
    this.setData({ submittedOrders: orders })
    
    setTimeout(() => {
      const filteredOrders = orders.filter(o => o._id !== orderId)
      this.setData({ submittedOrders: filteredOrders })
    }, 300)
  },

  checkAuthStatus() {
    logger.info(TAG + ':checkAuthStatus', { check: true })
    const userProfile = wx.getStorageSync('userProfile')
    if (userProfile && userProfile.nickname) {
      this.setData({
        customerName: userProfile.nickname,
        customerPhone: userProfile.phone || '',
        hasProfile: true
      })
      logger.info(TAG + ':checkAuthStatus', { fromStorage: true, nickname: userProfile.nickname })
    } else {
      this.setData({
        customerName: '',
        customerPhone: '',
        hasProfile: false
      })
    }
  },

  onChooseAvatar(e) {
    const { avatarUrl } = e.detail
    logger.info(TAG + ':onChooseAvatar', { avatarUrl: !!avatarUrl })
    this.setData({ tempAvatarUrl: avatarUrl })
  },

  onNicknameInput(e) {
    const nickname = (e.detail.value || '').trim()
    this.setData({ tempNickname: nickname })
  },

  toggleSaveInfo() {
    this.setData({ saveToUserTable: !this.data.saveToUserTable })
    logger.info(TAG + ':toggleSaveInfo', { saveToUserTable: this.data.saveToUserTable })
  },

  toggleMorePopup() {
    this.setData({ showMorePopup: !this.data.showMorePopup })
  },

  closeMorePopup() {
    this.setData({ showMorePopup: false })
  },

  toggleDatePicker() {
    this.setData({ showDatePicker: !this.data.showDatePicker })
  },

  onDateSelect(e) {
    const index = e.currentTarget.dataset.index
    const item = this.data.dateList[index]
    if (item.date === this.data.selectedDate) {
      this.setData({ showDatePicker: false })
      return
    }
    this.setData({ selectedDate: item.date, dateIndex: index, swiperCurrent: index, formatDate: item.label + ' ' + item.day + '日', showDatePicker: false })
    this.loadMenu()
    this.loadMyOrders()
  },

  onDateSwipe(e) {
    const newIndex = e.detail.current
    if (newIndex === undefined || newIndex === this.data.dateIndex) return
    const item = this.data.dateList[newIndex]
    if (item.date === this.data.selectedDate) return
    this.setData({ selectedDate: item.date, dateIndex: newIndex, swiperCurrent: newIndex, formatDate: item.label + ' ' + item.day + '日' })
    this.loadMenu()
    this.loadMyOrders()
  },

  goAdmin() {
    wx.navigateTo({ url: '/packages/china-order-new/miniprogram/pages/admin/login' })
  },

goHistory() {
    wx.navigateTo({ url: '/packages/china-order-new/miniprogram/pages/user/history' })
  },

  goSetting() {
    wx.navigateTo({ url: '/packages/china-order-new/miniprogram/pages/user/setting' })
  },

  goDetail(e) {
    const { id } = e.currentTarget.dataset
    if (!id) return
    wx.navigateTo({ url: '/packages/china-order-new/miniprogram/pages/user/product-detail?id=' + id })
  },

  closeContactModal() {
    this.setData({ showContactModal: false })
  },

  makeCall() {
    wx.makePhoneCall({
      phoneNumber: this.data.contactPhone
    })
  }
})