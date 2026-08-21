export default {
  workbenchOutput: {
    // ===== 数据页（tabs/DataTab.vue）=====
    dataTabLoading: '正在加载数据…',
    dataTabIdleHint: '请选择连接和数据库后点击表名加载数据',
    dataTabRetry: '重试',
    // ===== 结构页（tabs/MetaTab.vue）=====
    metaTabLoadingStructure: '正在加载结构信息…',
    metaTabMissingParams: '缺少结构信息参数',
    metaTabRefresh: '刷新',
    metaTabRetry: '重试',
    metaTabAiHealthCheck: 'AI 体检',
    metaTabAiCommentGen: 'AI 生成注释',
    // ===== 设计器页（tabs/DesignerTab.vue）=====
    designerTabLoadingStructure: '正在加载表结构…',
    // ===== Redis Key 页（tabs/RedisKeyTab.vue）=====
    redisKeyLoading: '正在加载 Redis Key...',
    // ===== 表设计器（TableDesigner.vue）=====
    tableDesignerTabColumns: '列',
    tableDesignerTabIndexes: '索引',
    // ===== CHECK 约束编辑器（table-designer/ChecksEditor.vue）=====
    checksAddConstraint: '添加约束',
    checksDeleteConstraint: '删除约束',
    checksDeleteSelected: '删除选中约束 ({count})',
    // ===== AG Grid 筛选与选择列 =====
    agGrid: {
      applyFilter: '应用',
      clearFilter: '清除',
      resetFilter: '重置',
      cancelFilter: '取消',
      textFilter: '文本筛选',
      numberFilter: '数字筛选',
      dateFilter: '日期筛选',
      setFilter: '集合筛选',
      filterOoo: '筛选...',
      empty: '请选择',
      equals: '等于',
      notEqual: '不等于',
      lessThan: '小于',
      greaterThan: '大于',
      inRange: '介于',
      inRangeStart: '从',
      inRangeEnd: '到',
      lessThanOrEqual: '小于或等于',
      greaterThanOrEqual: '大于或等于',
      contains: '包含',
      notContains: '不包含',
      startsWith: '开头为',
      endsWith: '结尾为',
      blank: '为空',
      notBlank: '不为空',
      before: '早于',
      after: '晚于',
      andCondition: '且',
      orCondition: '或',
      dateFormatOoo: 'yyyy-mm-dd',
      ariaHeaderSelection: '选择列',
      ariaRowSelectAll: '切换全选',
      ariaRowToggleSelection: '选择行',
      ariaChecked: '已选中',
      ariaUnchecked: '未选中',
      ariaIndeterminate: '部分选中'
    },
    columnsSelectionSummary: '已选 {count} 行'
  }
}
