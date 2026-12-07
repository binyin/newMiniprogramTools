"use strict";
/**
 * ============================================================================
 * 应用配置 —— 集中管理所有可调常量，杜绝散落硬编码
 * ============================================================================
 *
 * 核心职责
 *   汇总全应用的阈值、默认值、服务端开关等可变常量。任何需要调参的地方
 *   都必须读本文件，禁止在业务代码中直接书写字面量。
 *
 * 输入
 *   无（静态配置对象）
 *
 * 输出
 *   导出：
 *   - APP_CONFIG         : 全局配置聚合对象
 *   - DEFAULT_EXPENSES   : 固定开支默认项
 *   - DEFAULT_PRODUCTS   : 产品默认种子
 *   - STORAGE_KEY        : 本地存储键名
 *
 * 关键配置段
 *   - ui   : 页面文案与页面路径
 *   - app  : 应用级页面路径（文档选择页）
 *   - share: 分享文案、封面图、单页模式场景值
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_PRODUCTS = exports.DEFAULT_EXPENSES = exports.APP_CONFIG = exports.DEFAULT_LOSS_RATE = exports.LEGACY_STORAGE_KEY = exports.STORAGE_KEY = void 0;
/** 本地存储键名（按工具命名空间隔离） */
exports.STORAGE_KEY = 'beta:tool:onlycost:store';
/** 旧版存储键名，仅用于一次性迁移 */
exports.LEGACY_STORAGE_KEY = 'cost_counting_store_v1';
/** 默认损耗率（0~1），PRD 规定 3% */
exports.DEFAULT_LOSS_RATE = 0.03;
/** 全局配置 */
exports.APP_CONFIG = {
    /** 业务默认参数 */
    business: {
        /** 默认月营业天数 */
        days: 30,
        /** 默认全店每日预估总产量（固定成本分摊基数） */
        estimatedDailyOutput: 400,
        /** 默认目标毛利率（0~1）；用于按毛利倒推建议售价 */
        targetMargin: 0.6,
        /** 默认损耗率（0~1），PRD 规定默认 3% */
        lossRate: exports.DEFAULT_LOSS_RATE,
        /** 兜底：目标毛利率达到该值即按此值封顶，避免除零 */
        targetMarginCap: 0.99,
        /** 金额保留小数位 */
        moneyDecimals: 2,
        /** 百分比展示小数位 */
        percentDecimals: 1
    },
    /** 定价演算相关（建议售价） */
    pricing: {
        /** 建议售价向上取整的步长（元）；0.5 表示对齐到「整 5 毛」 */
        suggestPriceStep: 0.5,
        /** 是否对建议售价做向上取整；关闭则直接显示原始计算值 */
        roundUpEnabled: true
    },
    /** 设备折旧相关 */
    depreciation: {
        /** 允许的最大使用年限（年），防止误输入 */
        maxYears: 50,
        /** 允许的最大设备原值（元），防止误输入 */
        maxOriginalCost: 10000000,
        /** 新增折旧区标题 */
        addTitle: '新增设备折旧',
        /** 新增折旧区说明 */
        addHint: '月折旧 = 原值 ÷ 使用年限 ÷ 12',
        /** 设备名称占位文案 */
        namePlaceholder: '设备名称，如：压面机',
        /** 设备原值标签 */
        costLabel: '原值(元)',
        /** 设备原值占位文案 */
        costPlaceholder: '如 600',
        /** 使用年限标签 */
        yearsLabel: '年限(年)',
        /** 使用年限占位文案 */
        yearsPlaceholder: '如 3',
        /** 月折旧标签 */
        monthlyLabel: '月折旧',
        /** 新增按钮文案 */
        addText: '添加',
        /** 新增成功提示 */
        addedToast: '已添加设备折旧',
        /** 新增失败提示 */
        invalidToast: '请填写设备名称、原值和年限'
    },
    /** 售卖模拟相关 */
    sale: {
        /** 销量滑块下限 */
        sliderMin: 0,
        /** 销量滑块上限 */
        sliderMax: 500,
        /** 销量滑块步长 */
        sliderStep: 5
    },
    /** 饼图通用配置 */
    pie: {
        /** 单张饼图最多展示的分区数（含「其他」合并项） */
        maxSlices: 12,
        /** 超过上限时，剩余项目合并后的名称 */
        otherLabel: '其他',
        /** 「其他」合并项的固定颜色（跨图保持一致） */
        otherColor: '#94A3B8'
    },
    /** 利润分析相关 */
    analysis: {
        /** 固定成本（每日固定开支 / 分摊固定成本）展示名称 */
        fixedCostLabel: '固定成本',
        /** 产品没有材料明细时的兜底材料名称 */
        fallbackMaterialLabel: '材料',
        /** 材料名称为空时的兜底名称 */
        unnamedMaterialLabel: '未命名材料',
        /** 成本构成中的损耗项名称 */
        lossLabel: '损耗',
        /** 饼图调色板（按名称固定绑定；两两色差均 ≥ 0.18，保证可分辨） */
        chartColors: ['#0F766E', '#F59E0B', '#3B82F6', '#8B5CF6', '#EC4899', '#22C55E', '#94A3B8', '#3C1F93', '#8A6128', '#9BD22D', '#931F50', '#4EDADA'],
        /**
         * 成本项固定名称 → 颜色
         *
         * 覆盖常用成本项，保证跨产品、跨天数颜色一致。
         * 选色经过两两色差校验：任意两色距离 ≥ 0.18，
         * 避免出现「损耗」与「猪肉」这类肉眼难分的近似色。
         */
        fixedCostColors: {
            固定成本: '#1E293B',
            损耗: '#F97316',
            面粉: '#0F766E',
            猪肉: '#EC4899',
            红糖: '#FBBF24',
            大枣: '#7C3AED',
            黄豆: '#3B82F6',
            包装袋: '#22C55E'
        },
        /** 同图内两色的最小可分辨距离，低于该值视为难以分辨并自动换色 */
        chartMinColorDistance: 0.18,
        /** 饼图中心标题 */
        chartCenterLabel: '总成本',
        /** 饼图中心标题颜色 */
        chartCenterLabelColor: '#64748B',
        /** 饼图中心金额颜色 */
        chartCenterValueColor: '#0F172A',
        /** 画布节点未就绪时的重试次数 */
        chartRetryCount: 4,
        /** 画布节点重试间隔（毫秒） */
        chartRetryDelay: 60,
        /** 整店成本分布标题 */
        title: '成本分布',
        /** 单品分析标题 */
        productTitle: '单品利润分析',
        /** 毛利率标签 */
        grossMarginLabel: '毛利率',
        /** 净利率标签 */
        netMarginLabel: '净利率',
        /** 成本项明细标题（受饼图扇区上限约束） */
        costTitle: '成本项明细',
        /** 净利标签 */
        netProfitLabel: '净利',
        /** 营收标签 */
        revenueLabel: '营收',
        /** 整店无销量时的分析提示 */
        emptyText: '暂无销量，先去「盈利模拟」录入销量查看成本分布',
        /** 单品无销量时的分析提示 */
        productEmptyText: '拖动销量后查看该单品利润分析',
        /** 整店分析口径说明 */
        note: '毛利率只扣原材料；净利率已扣除每日固定成本。',
        /** 单品分析口径说明 */
        productNote: '固定成本按预估产量分摊；毛利率只扣原材料，净利率已扣固定成本。'
    },
    /** 利润分析（各产品利润分布）相关 */
    profitDistribution: {
        /** 卡片标题 */
        title: '利润分布',
        /** 饼图分区标题 */
        sectionTitle: '各产品利润占比',
        /** 无销量时的提示文案 */
        emptyText: '暂无销量，先去「盈利模拟」录入销量查看利润分布',
        /** 空态下的引导按钮文案 */
        emptyActionText: '去录入销量',
        /** 引导按钮跳转的页面路径 */
        emptyActionUrl: '/packages/onlycost/pages/sale/sale',
        /** 有销量但全部亏损时的提示文案 */
        allLossText: '当前产品全部亏损，暂无可展示的利润分布',
        /** 饼图中心标题 */
        centerLabel: '总利润',
        /** 同图内两色的最小可分辨距离，低于该值视为难以分辨并自动换色 */
        chartMinColorDistance: 0.18,
        /** 饼图中心标题颜色 */
        centerLabelColor: '#64748B',
        /** 饼图中心金额颜色 */
        centerValueColor: '#0F172A',
        /** 饼图调色板（两两色差均 ≥ 0.18；同名分区跨图恒定同色） */
        chartColors: ['#0F766E', '#F59E0B', '#3B82F6', '#8B5CF6', '#EC4899', '#22C55E', '#94A3B8', '#3C1F93', '#8A6128', '#9BD22D', '#931F50', '#4EDADA'],
        /** 亏损分区标题 */
        lossTitle: '亏损产品',
        /** 亏损列表为空时的提示 */
        lossEmptyText: '暂无亏损产品',
        /** 口径说明 */
        note: '净利 = 营收 − 直接材料成本 − 分摊固定成本；仅统计有销量的产品。'
    },
    /** 本量利分析（CVP / 保本点图）相关 */
    cvp: {
        /** 整店卡片标题 */
        title: '本量利分析',
        /** 整店分区标题 */
        sectionTitle: '整体保本点',
        /** 单品分区标题 */
        productSectionTitle: '单品保本点',
        /** 无销量时的提示文案 */
        emptyText: '暂无销量，先去「盈利模拟」录入销量查看本量利图',
        /** 空态下的引导按钮文案 */
        emptyActionText: '去录入销量',
        /** 引导按钮跳转的页面路径 */
        emptyActionUrl: '/packages/onlycost/pages/sale/sale',
        /** 总收入线颜色 */
        revenueLineColor: '#2563EB',
        /** 总成本线颜色 */
        costLineColor: '#F97316',
        /** 坐标轴与网格线颜色 */
        axisColor: '#94A3B8',
        /** 网格线颜色 */
        gridColor: '#E2E8F0',
        /** 当前销量竖线颜色 */
        currentLineColor: '#10B981',
        /** 保本点标记颜色 */
        breakevenPointColor: '#EF4444',
        /** 文字颜色 */
        textColor: '#0F172A',
        /** 次要文字颜色 */
        subTextColor: '#64748B',
        /** 线条宽度（px） */
        lineWidth: 2,
        /** 坐标轴线宽（px） */
        axisLineWidth: 1,
        /** 当前销量竖线虚线间隔（px） */
        dashPattern: [4, 4],
        /** 画布高度（px），页面按 dpr 缩放 */
        canvasHeight: 220,
        /** 画布四周留白（px） */
        padding: 28,
        /** 横轴范围 = 当前销量的倍数 */
        rangeMultiplier: 2,
        /** 保本点占横轴范围的余量比例 */
        breakevenPadding: 0.2,
        /** 保本点圆点半径（px） */
        pointRadius: 4,
        /** 纵轴（营收）轴标题 */
        revenueAxisLabel: '营收(元)',
        /** 坐标轴刻度数量 */
        tickCount: 4,
        /** 图例：总收入线文案 */
        revenueLegend: '总收入',
        /** 图例：总成本线文案 */
        costLegend: '总成本',
        /** 图例：当前销量线文案 */
        currentLegend: '当前销量',
        /** 指标区标题 */
        metricsTitle: '关键指标',
        /** 指标：保本销量 */
        breakevenQtyLabel: '保本销量',
        /** 指标：保本营收 */
        breakevenRevenueLabel: '保本营收',
        /** 指标：加权平均单价 */
        avgPriceLabel: '加权平均单价',
        /** 指标：单位变动成本 */
        variableCostLabel: '单位变动成本',
        /** 指标：边际贡献 */
        contributionLabel: '单位边际贡献',
        /** 指标：当前销量 */
        currentQtyLabel: '当前销量',
        /** 指标：当前净利 */
        currentProfitLabel: '当前净利',
        /** 无保本点时的提示 */
        noBreakevenText: '售价不高于单位变动成本，卖得越多亏得越多',
        /** 口径说明 */
        note: '加权平均按各产品当前销量加权；总成本线含每日固定成本。',
        /** 单品口径说明 */
        productNote: '假设全店只卖该单品，由其承担全部每日固定成本。'
    },
    /** 成本录入相关（产品弹窗） */
    costEntry: {
        /** 批次材料区标题 */
        batchTitle: '📦 一批材料',
        /** 批次材料区说明 */
        batchHint: '填这一批一共花了多少钱',
        /** 批次材料名称占位文案 */
        batchNamePlaceholder: '如：面粉',
        /** 批次材料金额占位文案 */
        batchAmountPlaceholder: '这批花了多少',
        /** 新增批次材料按钮文案 */
        batchAddText: '+ 添加材料',
        /** 批次产量标签 */
        batchOutputLabel: '这批做了多少个',
        /** 批次产量占位文案 */
        batchOutputPlaceholder: '如：20',
        /** 批次材料合计标签 */
        batchTotalLabel: '这批材料合计',
        /** 批次每件摊分标签 */
        batchPerUnitLabel: '每件摊分',
        /** 单件另加成本区标题 */
        unitTitle: '🧾 单件另加成本',
        /** 单件区说明 */
        unitHint: '每件都要花的钱，如包装袋',
        /** 单件区展开态箭头文案 */
        unitToggleOpen: '收起 ▲',
        /** 单件区折叠态箭头文案 */
        unitToggleClosed: '展开 ▼',
        /** 单件材料名称占位文案 */
        unitNamePlaceholder: '如：包装袋',
        /** 单件材料金额占位文案 */
        unitAmountPlaceholder: '每件多少',
        /** 新增单件成本按钮文案 */
        unitAddText: '+ 添加单件成本',
        /** 单件另加合计标签 */
        unitTotalLabel: '每件另加合计',
        /** 单件区折叠且无数据时的摘要文案 */
        unitSummaryEmpty: '未添加',
        /** 单件区折叠且有数据时的摘要模板，占位符 {count} {amount} */
        unitSummaryTemplate: '已填 {count} 项 · 每件 {amount}',
        /** 直接材料成本标签（含损耗） */
        directCostLabel: '直接材料成本（含损耗）',
        /** 不含损耗的材料小计标签 */
        baseCostLabel: '材料小计（不含损耗）',
        /** 损耗率标签 */
        lossLabel: '损耗率',
        /** 损耗率单位 */
        lossUnit: '%',
        /** 损耗率输入占位 */
        lossPlaceholder: '3',
        /** 损耗金额标签 */
        lossAmountLabel: '其中损耗',
        /** 单件毛利标签（弹窗演算区） */
        grossProfitLabel: '单件毛利',
        /** 毛利率标签（弹窗演算区） */
        grossMarginLabel: '毛利率',
        /** 建议售价标签（弹窗演算区） */
        suggestPriceLabel: '建议售价',
        /** 建议售价标题模板，占位符 {rate} 为目标毛利率百分数 */
        suggestPriceTitleTemplate: '💡 智能毛利定价演算（目标毛利率 {rate}%）',
        /** 建议售价说明模板，占位符 {rate} 为目标毛利率百分数 */
        suggestPriceHintTemplate: '按目标毛利率 {rate}% 倒推，并向上取整到 {step} 元一档',
        /** 建议售价行标签模板，占位符 {rate} 为目标毛利率百分数 */
        suggestPriceRowLabelTemplate: '建议售价（毛利率 {rate}%）：',
        /** 新建产品默认损耗率（0~0.99） */
        defaultLossRate: exports.DEFAULT_LOSS_RATE,
        /** 允许录入的最大损耗率（0~0.99） */
        maxLossRate: 0.99,
        /** 新建产品默认名称 */
        defaultProductName: '新品',
        /** 材料名称为空时的兜底名称 */
        defaultMaterialName: '材料',
        /** 单件成本名称为空时的兜底名称 */
        defaultUnitName: '单件成本',
        /** 新建产品默认售价（输入态） */
        defaultPrice: '2.50',
        /** 批次材料区至少保留的行数 */
        minBatchRows: 1,
        /** 单件区是否默认折叠 */
        unitDefaultOpen: false,
        /** 产品列表的批次摘要模板，占位符 {output} {material} */
        listBatchLineTemplate: '一批 {output} 个 · 材料 {material}'
    },
    /** 产品列表操作相关（长按删除等） */
    productList: {
        /** 删除产品确认标题 */
        deleteTitle: '删除产品',
        /** 删除产品确认内容（{name} 为产品名称） */
        deleteContentTemplate: '确定删除「{name}」吗？删除后不可恢复。',
        /** 删除确认按钮文案 */
        deleteConfirmText: '删除',
        /** 删除取消按钮文案 */
        deleteCancelText: '取消',
        /** 删除确认按钮颜色（警示红） */
        deleteConfirmColor: '#DC2626',
        /** 删除产品成功提示 */
        deletedToast: '已删除该产品',
        /** 删除产品失败提示 */
        deleteFailedToast: '删除失败，请重试',
        /** 产品不存在提示 */
        notFoundToast: '产品不存在',
        /** 产品卡片毛利行模板，占位符 {profit} {margin} */
        grossLineTemplate: '毛利: {profit} ({margin})',
        /** 产品卡片净利参考行模板，占位符 {profit} {margin} */
        netLineTemplate: '净利: {profit} ({margin})（参考）',
        /** 产品卡片成本构成模板，占位符 {material} {apportion} */
        costLineTemplate: '(材料 {material} + 摊销 {apportion})',
        /**
         * 毛利健康徽标判定
         *
         * 直接成本项数 ≤ strictCostItemLimit 的产品按 strictGrossMargin 判定，
         * 其余产品按 grossMargin 判定；两者都要求毛利率严格高于阈值。
         */
        health: {
            /** 适用严格阈值的直接成本项数上限（含） */
            strictCostItemLimit: 2,
            /** 直接成本项数不超过上限时的健康毛利率阈值（%） */
            strictGrossMargin: 75,
            /** 其他产品的健康毛利率阈值（%） */
            grossMargin: 60,
            /** 达到健康阈值时的徽标文案 */
            healthyBadge: '盈利健康',
            /** 未达到健康阈值时的徽标文案 */
            lowMarginBadge: '毛利偏低'
        }
    },
    /** 历史账本明细相关文案与口径 */
    history: {
        /** 明细弹窗标题 */
        detailTitle: '历史账本明细',
        /** 关闭按钮文案 */
        closeText: '关闭',
        /** 单品明细模式文案 */
        modeTableText: '单品明细模式',
        /** 总账模式文案 */
        modeTotalText: '总账模式',
        /** 营业额标签 */
        revenueLabel: '营业额',
        /** 变动成本标签 */
        variableCostLabel: '变动成本',
        /** 店面固定成本标签 */
        dailyFixedLabel: '店面固定成本',
        /** 实际净利标签 */
        netProfitLabel: '实际净利',
        /** 保本营业额标签 */
        breakevenLabel: '保本营业额',
        /** 总销量标签 */
        totalQtyLabel: '总销量',
        /** 件数单位 */
        qtyUnit: '件',
        /** 天数单位 */
        daysUnit: '天',
        /** 商品成本标签 */
        productCostLabel: '成本',
        /** 商品售价标签 */
        productPriceLabel: '售价',
        /** 商品销量标签 */
        productQtyLabel: '销量',
        /** 商品营业额标签 */
        productRevenueLabel: '营业额',
        /** 商品毛利标签 */
        productGrossLabel: '毛利',
        /** 商品明细标题 */
        productsTitle: '商品成本与销量',
        /** 商品明细空文案 */
        productsEmptyText: '当日没有商品销量',
        /** 店面成本标题 */
        expensesTitle: '店面成本（每月）',
        /** 店面成本空文案 */
        expensesEmptyText: '未记录店面成本',
        /** 店面成本金额后缀 */
        expenseSuffix: '/月',
        /** 店面成本合计标签 */
        expenseTotalLabel: '合计',
        /** 列表项：有快照时的明细提示 */
        ledgerDetailText: '查看明细',
        /** 列表项：无快照时的仅汇总提示 */
        ledgerSummaryText: '仅汇总',
        /** 列表项：可加载快照时的主操作提示 */
        ledgerLoadText: '加载模拟',
        /** 加载成功提示模板（{date} 为归档日期） */
        loadSuccessTemplate: '已加载 {date} 的模拟数据',
        /** 旧记录无快照时的加载提示 */
        loadNoSnapshotToast: '该记录由旧版本归档，无法加载模拟',
        /** 加载模拟失败提示 */
        simulationLoadErrorToast: '加载模拟失败，请重试',
        /** 归档参数标题 */
        paramsTitle: '归档参数',
        /** 营业天数标签 */
        daysLabel: '每月营业天数',
        /** 预估产量标签 */
        outputLabel: '每日预估总产量',
        /** 目标毛利率标签 */
        targetMarginLabel: '目标毛利率',
        /** 旧记录缺少快照时的提示 */
        legacyTip: '该记录由旧版本归档，未保存商品与店面成本明细，仅显示汇总数据',
        /** 快照口径说明 */
        snapshotNote: '明细为归档时冻结的快照，不随之后的产品或开支调整而变化',
        /** 明细加载失败提示 */
        loadErrorToast: '账本明细加载失败，请重试'
    },
    /** 文档（归档）相关 */
    document: {
        /** 启动选择弹层标题 */
        pickerTitle: '选择操作文档',
        /** 启动选择弹层说明 */
        pickerSubtitle: '载入一个历史文档继续编辑，或新建一份空白文档',
        /** 载入某文档的按钮文案 */
        loadText: '载入',
        /** 新建空白文档的按钮文案 */
        createText: '新建空白文档',
        /** 当前无归档时的说明文案 */
        emptyText: '还没有归档文档，可以先新建一份空白文档',
        /** 当前文档状态：已归档（{date} 为归档日期） */
        activeTemplate: '日期：{date}',
        /** 当前文档状态：新建未归档 */
        draftText: '当前文档：新建（未归档）',
        /** 载入成功提示模板（{date} 为归档日期） */
        loadedTemplate: '已载入 {date} 的文档',
        /** 新建空白文档成功提示 */
        createdToast: '已新建空白文档',
        /** 保存归档成功提示（覆盖当前文档） */
        savedToast: '已保存到当前文档',
        /** 保存归档成功提示（新建记录） */
        archivedToast: '已按日期生成归档',
        /** 删除归档确认标题 */
        deleteTitle: '删除归档',
        /** 删除归档确认内容（{date} 为归档日期） */
        deleteContentTemplate: '确定删除 {date} 的归档文档吗？删除后不可恢复。',
        /** 删除归档成功提示 */
        deletedToast: '已删除该归档',
        /** 长按提示 */
        longPressHint: '长按可删除',
        /** 删除归档失败提示 */
        deleteFailedToast: '删除失败，请重试',
        /** 文档菜单图标（页面右上角） */
        menuIcon: '📄',
        /** 文档菜单：新建 */
        menuNewText: '新建',
        /** 文档菜单：保存 */
        menuSaveText: '保存',
        /** 文档菜单：另存为 */
        menuSaveAsText: '另存为',
        /** 文档菜单：重命名 */
        menuRenameText: '重命名',
        /** 文档菜单标题 */
        menuTitle: '文档操作',
        /** 文档名称默认后缀（营收） */
        nameRevenueSuffix: '营收',
        /** 文档名称中日期与后缀之间的连接符 */
        nameSeparator: '',
        /** 未设置店名时文档名称的兜底前缀 */
        defaultStoreName: '',
        /** 重命名弹窗标题 */
        renameTitle: '重命名文档',
        /** 重命名弹窗输入框占位 */
        renamePlaceholder: '如：2026-11-10营收',
        /** 重命名弹窗确认按钮 */
        renameConfirmText: '确定',
        /** 重命名弹窗取消按钮 */
        renameCancelText: '取消',
        /** 重命名成功提示 */
        renamedToast: '已重命名',
        /** 另存为成功提示 */
        saveAsToast: '已另存为新文档',
        /** 另存为弹窗标题 */
        saveAsTitle: '另存为新文档',
        /** 另存为弹窗输入框占位 */
        saveAsPlaceholder: '如：2026-11-10营收',
        /** 文档名称为空时的提示 */
        emptyNameToast: '文档名称不能为空',
        /** 文档名称最大长度 */
        maxNameLength: 60
    },
    /** 店铺名称（店名设置）相关 */
    store: {
        /** 产品目录页店名设置项标题 */
        nameLabel: '店铺名称',
        /** 产品目录页店名设置项占位文案 */
        namePlaceholder: '如：馒头店',
        /** 店名设置项说明 */
        nameHint: '店名会用于文档名称，如「馒头店2026-11-10营收」',
        /** 店名保存成功提示 */
        nameSavedToast: '已保存店名',
        /** 店名最大长度 */
        maxNameLength: 30
    },
    /** 网络相关 */
    network: {
        /** 服务端基地址（预留，后端就绪后填入并加入小程序合法域名白名单） */
        baseUrl: '',
        /** 是否启用远程请求。默认关闭，保证「可启动即可」 */
        useRemote: false,
        /** 请求超时（毫秒） */
        timeout: 8000,
        /** 服务端 REST 路径 */
        endpoints: {
            /** 全量店铺数据 */
            store: '/api/store',
            /** 每日账单集合 */
            dailyRecords: '/api/daily-records'
        }
    },
    /** 日志配置 */
    logger: {
        /** 是否输出调试级别日志 */
        debugEnabled: false,
        /** 单条日志最大长度，超出截断 */
        maxMessageLength: 2000,
        /** 日志前缀 */
        prefix: '[成本核算]'
    },
    /** UI 展示约定 */
    ui: {
        /** 空状态文案 */
        emptyText: '暂无数据',
        /** 历史账本空状态文案 */
        historyEmptyText: '暂无历史归档',
        /** 产品列表空状态文案 */
        productEmptyText: '还没有产品，点击右上角 + 添加第一个',
        /** 售卖模拟页空状态文案 */
        saleEmptyText: '还没有产品，先去产品页添加一个',
        /** 盈利模拟页路径（历史加载成功后跳转） */
        salePath: '/packages/onlycost/pages/sale/sale',
        /** 产品目录页路径 */
        productsPath: '/packages/onlycost/pages/products/products',
        /** 店面利润页路径 */
        profitPath: '/packages/onlycost/pages/profit/profit',
        /** 固定成本面板展开态箭头 */
        fixedCostOpen: '收起 ▲',
        /** 固定成本面板折叠态箭头 */
        fixedCostClosed: '展开 ▼',
        /** 保存成功提示 */
        archiveSuccessToast: '账单已归档'
    },
    /** 应用级路径 */
    app: {
        /**
         * 启动后进入的「选择操作文档」页路径
         * 注意：所有页面都位于工具分包内，跨页统一使用 wx.redirectTo，
         * 避免页面栈增长，也不能使用分包不支持的 tabBar。
         */
        documentPickerPath: '/packages/onlycost/pages/documents/documents'
    },
    /** 分享相关 */
    share: {
        /** 分享标题（固定文案，转发给朋友与朋友圈共用） */
        title: '小微商户成本核算工具，帮你算清单品成本和利润',
        /** 分享封面图（本地或网络路径）；留空表示由微信自动截取当前页面 */
        imageUrl: '',
        /** 朋友圈单页模式的场景值：1154 = 朋友圈内打开，1155 = 单页模式打开小程序 */
        singlePageScenes: [1154, 1155]
    }
};
/** 固定开支默认项（与设计稿 docs/design/demo-index.html 一致） */
exports.DEFAULT_EXPENSES = [
    { id: 1, name: '房租', amount: 3000, kind: 'monthly' },
    { id: 2, name: '人工', amount: 4000, kind: 'monthly' },
    { id: 3, name: '水费', amount: 200, kind: 'monthly' },
    { id: 4, name: '电费', amount: 600, kind: 'monthly' },
    { id: 5, name: '燃气/油费', amount: 400, kind: 'monthly' }
];
/** 产品默认种子（与设计稿 docs/design/demo-index.html 一致；原「每件材料」落入 unitMaterials） */
exports.DEFAULT_PRODUCTS = [
    {
        id: 1,
        name: '鲜肉大包 (个)',
        batch: { output: 0, materials: [] },
        unitMaterials: [
            { name: '面粉', amount: 0.35 },
            { name: '猪肉', amount: 0.5 }
        ],
        lossRate: exports.DEFAULT_LOSS_RATE,
        materialCost: 0.88,
        price: 2.5,
        sales: 0,
        pricingPlans: []
    },
    {
        id: 2,
        name: '红糖馒头 (个)',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '面粉', amount: 0.35 }],
        lossRate: exports.DEFAULT_LOSS_RATE,
        materialCost: 0.36,
        price: 1.5,
        sales: 0,
        pricingPlans: []
    },
    {
        id: 3,
        name: '醇香豆浆 (杯)',
        batch: { output: 0, materials: [] },
        unitMaterials: [{ name: '黄豆', amount: 0.5 }],
        lossRate: exports.DEFAULT_LOSS_RATE,
        materialCost: 0.52,
        price: 2.0,
        sales: 0,
        pricingPlans: []
    }
];
