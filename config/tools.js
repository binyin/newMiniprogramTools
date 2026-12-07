// 工具注册表：主页目录的唯一数据源，只放数据，不写逻辑。
// 数组顺序 = 主页目录顺序；page 必须指向 subPackages 中已注册的页面。
module.exports = [
  {
    id: 'onlycost',
    name: '成本核算',
    icon: '🧮',
    desc: '成本 · 定价 · 利润',
    page: '/packages/onlycost/pages/documents/documents',
    themeColor: '#2dd4bf'
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    icon: '🤖',
    desc: 'AI 智能体研发工作台',
    page: '/packages/opencode/index',
    themeColor: '#00f0ff'
  },
  {
    id: 'seller',
    name: '计重矩阵',
    icon: '⚖️',
    desc: '极速计重结算器',
    page: '/packages/seller/index',
    themeColor: '#39ff14'
  },
  {
    id: 'bread',
    name: '馒头预订',
    icon: '🍞',
    desc: '每日主食自动化预约流',
    page: '/packages/bread/index',
    themeColor: '#bd00ff'
  },
  {
    id: 'saygoodlight',
    name: 'Panda睡前故事',
    icon: '🐼',
    desc: 'AI 睡前故事 · 语音陪伴',
    page: '/packages/saygoodlight/pages/index/index',
    themeColor: '#8b5cf6'
  },
  {
    id: 'china-order-new',
    name: '橙馨馒头',
    icon: '🧁',
    desc: '预订 · 订单 · 菜单管理',
    page: '/packages/china-order-new/miniprogram/pages/user/index',
    themeColor: '#f59e0b'
  }
]
