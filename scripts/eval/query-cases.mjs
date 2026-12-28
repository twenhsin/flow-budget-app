// 等價測試案例：legacy＝舊版 GPT 解析輸出（涵蓋 12 種 queryType 版型）
// current＝新版路由輸出（步驟 B 起提供；未提供時沿用 legacy）
export const CASES = [
  {
    name: 'total｜本月全部',
    question: '本月花了多少',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [], queryType: 'total', title: '本月消費' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [], "view": "total", "title": "本月消費"}],
  },
  {
    name: 'list｜上月交通（類別）',
    question: '列出上個月所有交通明細',
    legacy: { dateFrom: '2026-11-01', dateTo: '2026-11-30', queries: [{ type: 'category', value: '交通' }], queryType: 'list', title: '上個月 <span class="title-keyword">交通</span> 消費' },
    current: [{"action": "structured_query", "time": "last_month", "filters": [{"type": "category", "value": "交通"}], "view": "list", "title": "上個月 <span class=\"title-keyword\">交通</span> 消費"}],
  },
  {
    name: 'list｜關鍵字擴展',
    question: '本月咖啡',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [{ type: 'nameKeyword', value: '咖啡', expandedKeywords: ['咖啡', '拿鐵', '美式'] }], queryType: 'list', title: '本月 <span class="title-keyword">咖啡</span> 消費' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [{"type": "keyword", "value": "咖啡", "matchedItems": ["星巴克拿鐵", "路易莎美式"]}], "view": "list", "title": "本月 <span class=\"title-keyword\">咖啡</span> 消費"}],
  },
  {
    name: 'grouped｜咖啡＋餐飲',
    question: '這個月咖啡和餐飲各花多少',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [{ type: 'nameKeyword', value: '咖啡', expandedKeywords: ['拿鐵', '美式'] }, { type: 'category', value: '餐飲' }], queryType: 'total', title: '本月 <span class="title-keyword">咖啡</span> <span class="title-keyword">餐飲</span> 消費' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [{"type": "keyword", "value": "咖啡", "matchedItems": ["星巴克拿鐵", "路易莎美式"]}, {"type": "category", "value": "餐飲"}], "view": "grouped", "title": "本月 <span class=\"title-keyword\">咖啡</span> <span class=\"title-keyword\">餐飲</span> 消費"}],
  },
  {
    name: 'ranking｜上週各類別',
    question: '上週各類別消費排行',
    legacy: { dateFrom: '2026-12-14', dateTo: '2026-12-20', queries: [], queryType: 'ranking', title: '上週消費' },
    current: [{"action": "structured_query", "time": "last_week", "filters": [], "view": "ranking", "title": "上週消費"}],
  },
  {
    name: 'monthly｜今年逐月',
    question: '今年每個月花多少',
    legacy: { dateFrom: '2026-01-01', dateTo: '2026-12-26', queries: [], queryType: 'monthly', title: '今年消費' },
    current: [{"action": "structured_query", "time": "this_year", "filters": [], "view": "monthly", "title": "今年消費"}],
  },
  {
    name: 'top_n｜前三項',
    question: '本月前三項消費',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [], queryType: 'top_n', n: 3, title: '本月 前 <span class="title-keyword">三</span> 項消費' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [], "view": "top_n", "n": 3, "title": "本月 前 <span class=\"title-keyword\">三</span> 項消費"}],
  },
  {
    name: 'top_n｜最高一筆（近三個月）',
    question: '近三個月最高消費',
    legacy: { dateFrom: '2026-09-26', dateTo: '2026-12-26', queries: [], queryType: 'top_n', n: 1, title: '近三個月 <span class="title-keyword">最高消費</span>' },
    current: [{"action": "structured_query", "time": "last_3_months", "filters": [], "view": "top_n", "n": 1, "title": "近三個月 <span class=\"title-keyword\">最高消費</span>"}],
  },
  {
    name: 'analysis_trend｜本月週趨勢',
    question: '本月每週消費趨勢',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [], queryType: 'analysis_trend', title: '本月消費週趨勢' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [], "view": "analysis_trend", "title": "本月消費週趨勢"}],
  },
  {
    name: 'analysis_compare｜本月 vs 上月',
    question: '這個月和上個月比較',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', compareFrom: '2026-11-01', compareTo: '2026-11-30', currentLabel: '本月', previousLabel: '上月', queries: [], queryType: 'analysis_compare', title: '本月 vs 上月消費比較' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [], "view": "analysis_compare", "title": "本月 vs 上月消費比較"}],
  },
  {
    name: 'analysis_compare｜上週（週趨勢）',
    question: '上週消費怎麼樣',
    legacy: { dateFrom: '2026-12-14', dateTo: '2026-12-20', compareFrom: '2026-12-07', compareTo: '2026-12-13', currentLabel: '上週', previousLabel: '上上週', queries: [], queryType: 'analysis_compare', title: '上週 vs 上上週消費比較' },
    current: [{"action": "structured_query", "time": "last_week", "filters": [], "view": "analysis_compare", "title": "上週 vs 上上週消費比較"}],
  },
  {
    name: 'analysis_peak｜本月高峰日',
    question: '本月哪天花最多',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [], queryType: 'analysis_peak', title: '本月消費高峰日' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [], "view": "analysis_peak", "title": "本月消費高峰日"}],
  },
  {
    name: 'analysis_category_change｜類別變化',
    question: '哪個類別比上個月增加最多',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', compareFrom: '2026-11-01', compareTo: '2026-11-30', currentLabel: '本月', previousLabel: '上月', queries: [], queryType: 'analysis_category_change', title: '本月各類別消費變化' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [], "view": "analysis_category_change", "title": "本月各類別消費變化"}],
  },
  {
    name: 'analysis_ratio｜咖啡佔比',
    question: '本月咖啡消費佔比',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', queries: [{ type: 'nameKeyword', value: '咖啡', expandedKeywords: ['拿鐵', '美式'] }], queryType: 'analysis_ratio', title: '本月 <span class="title-keyword">咖啡</span> 消費佔比' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [{"type": "keyword", "value": "咖啡", "matchedItems": ["星巴克拿鐵", "路易莎美式"]}], "view": "analysis_ratio", "title": "本月 <span class=\"title-keyword\">咖啡</span> 消費佔比"}],
  },
  {
    name: 'analysis_full｜寵物分析',
    question: '幫我分析這個月的寵物花費',
    legacy: { dateFrom: '2026-12-01', dateTo: '2026-12-26', compareFrom: '2026-11-01', compareTo: '2026-11-30', currentLabel: '本月', previousLabel: '上月', queries: [{ type: 'category', value: '寵物' }], queryType: 'analysis_full', title: '本月 <span class="title-keyword">寵物</span> 消費分析' },
    current: [{"action": "structured_query", "time": "this_month", "filters": [{"type": "category", "value": "寵物"}], "view": "analysis_full", "title": "本月 <span class=\"title-keyword\">寵物</span> 消費分析"}],
  },
  {
    name: 'off_topic',
    question: '今天台北天氣如何',
    legacy: { error: 'off_topic' },
    current: [{"action": "out_of_scope", "time": "this_month", "filters": [], "view": "total", "title": ""}],
  },
]
