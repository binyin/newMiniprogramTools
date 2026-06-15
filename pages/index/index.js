Page({
  data: {
    tools: [
      { id: 'opencode', name: 'OpenCode', icon: '🤖', desc: 'AI 智能体研发工作台', page: '/pages/opencode/opencode' },
      { id: 'seller', name: '计重矩阵', icon: '⚖️', desc: '极速计重结算器', page: '/pages/seller/seller' },
      { id: 'bread', name: '馒头预订', icon: '🍞', desc: '每日主食自动化预约流', page: '/pages/bread/bread' }
    ]
  },

  onLoad() {
    console.log('工具箱加载完成')
  },

  onToolTap(e) {
    const id = e.currentTarget.dataset.id
    const tool = this.data.tools.find(t => t.id === id)
    if (tool) {
      wx.navigateTo({ url: tool.page })
    }
  }
})
