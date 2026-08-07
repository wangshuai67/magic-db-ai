/** SQL AI 助手的单一意图路由。纯函数，不读取 UI 或工作台状态。 */

export const AI_ANSWER_MODES = ['auto', 'query', 'draft', 'agent'] as const
export type AiAnswerMode = typeof AI_ANSWER_MODES[number]

export const AI_INTENTS = [
  'metadata',
  'object_detail',
  'knowledge',
  'sql_generate',
  'sql_transform',
  'data_question',
  'execution_analyze',
  'diagnosis',
  'write_change'
] as const
export type AiIntent = typeof AI_INTENTS[number]

export const AI_EXECUTION_POLICIES = [
  'answer_only',
  'draft_only',
  'read_only',
  'agent_tools',
  'confirm_write'
] as const
export type AiExecutionPolicy = typeof AI_EXECUTION_POLICIES[number]

export const AI_REQUIRED_CONTEXTS = [
  'connection',
  'database_schema',
  'selected_object',
  'editor_sql',
  'execution_result',
  'execution_error'
] as const
export type AiRequiredContext = typeof AI_REQUIRED_CONTEXTS[number]

export interface AiIntentRouterInput {
  prompt: string
  answerMode?: AiAnswerMode
}

export interface AiIntentRoute {
  intent: AiIntent
  executionPolicy: AiExecutionPolicy
  /** 规则命中的可信度，范围为 [0, 1]。 */
  confidence: number
  requiredContext: AiRequiredContext[]
}

interface IntentMatch {
  intent: AiIntent
  confidence: number
}

const CONTEXT_BY_INTENT: Record<AiIntent, readonly AiRequiredContext[]> = {
  metadata: ['connection'],
  object_detail: ['connection', 'database_schema', 'selected_object'],
  knowledge: [],
  sql_generate: ['connection', 'database_schema'],
  sql_transform: ['connection', 'editor_sql'],
  data_question: ['connection', 'database_schema'],
  execution_analyze: ['connection', 'editor_sql', 'execution_result'],
  diagnosis: ['connection', 'editor_sql', 'execution_error'],
  write_change: ['connection', 'database_schema']
}

const HOW_TO_VIEW_PATTERN = /(?:如何|怎么|怎样|在哪(?:里)?|从哪(?:里)?).{0,12}(?:查看|浏览|找到|打开|列出).{0,8}(?:表|视图|字段|列|索引|数据库|schema)|\b(?:how|where)\s+(?:do|can|to|should|could)?\s*(?:i\s+)?(?:view|browse|find|open|list)\s+(?:the\s+)?(?:tables?|views?|columns?|indexes?|schemas?)\b/i
const DIAGNOSIS_PATTERN = /(?:报错|错误|失败|异常|不能执行|无法执行|执行不了|连不上|连接失败|超时|语法错误|权限不足|为什么.{0,8}(?:失败|报错|不能|无法))|\b(?:ora-\d+|sqlstate|syntax error|permission denied|connection (?:failed|refused)|timed?\s*out|why (?:does|did|is).{0,24}(?:fail|error))\b/i
const SQL_TRANSFORM_PATTERN = /(?:优化|改写|重写|转换|转成|修复|纠正|格式化|解释|说明).{0,18}(?:sql|查询|语句|脚本)|(?:sql|查询|语句|脚本).{0,18}(?:优化|改写|重写|转换|转成|修复|纠正|格式化|解释|说明)|\b(?:optimi[sz]e|rewrite|convert|translate|fix|format|explain)\b.{0,24}\bsql\b|\bsql\b.{0,24}\b(?:optimi[sz]e|rewrite|convert|translate|fix|format|explain)\b/i
const MOCK_DATA_CHANGE_PATTERN = /(?:表|table|[\w.-]+).{0,8}(?:里|里面|中).{0,8}(?:模拟|测试|样例|示例).{0,8}(?:数据|记录|行)|(?:生成|创建|添加|插入|新增|造|填充).{0,18}(?:模拟|测试|样例|示例).{0,8}(?:数据|记录|行)|(?:模拟|测试|样例|示例).{0,8}(?:数据|记录|行).{0,18}(?:生成|创建|添加|插入|新增|填充)|\b(?:generate|create|insert|add|seed|populate)\b.{0,32}\b(?:mock|sample|fake|test)\s+(?:data|rows?|records?)\b|\b(?:mock|sample|fake|test)\s+(?:data|rows?|records?)\b.{0,24}\b(?:insert|add|generate|create|seed|populate)\b/i
const SQL_GENERATE_PATTERN = /(?:生成|写(?:一|个|条|份)?|给我|帮我(?:写|生成)|创建).{0,24}(?:sql|查询语句|查询脚本|sql脚本)|(?:sql|查询语句|查询脚本|sql脚本).{0,18}(?:生成|怎么写|如何写|帮我写)|\b(?:generate|write|create|draft)\b.{0,28}\b(?:sql|query|statement)\b|\b(?:sql|query|statement)\b.{0,20}\b(?:generate|write|draft)\b/i
const EXECUTION_ANALYZE_PATTERN = /(?:执行计划|执行耗时|性能分析|查询性能|为什么.{0,8}(?:慢|耗时)|分析.{0,8}(?:结果|执行|性能)|解释.{0,8}(?:结果集|查询结果)|结果集.{0,8}(?:分析|说明))|\b(?:execution plan|explain plan|query plan|query performance|why is.{0,12}slow|analy[sz]e.{0,12}(?:result|execution|performance))\b/i
const METADATA_PATTERN = /(?:有(?:哪些|什么).{0,6}(?:表|视图|数据库|schema)|(?:列出|显示|查看|查询|展示).{0,8}(?:所有|全部|当前)?\s*(?:表|视图|数据库|schema)(?:清单|列表|名称|名)?|表(?:清单|列表))|\b(?:list|show|what|which)\b.{0,14}\b(?:tables?|views?|databases?|schemas?)\b/i
const OBJECT_DETAIL_PATTERN = /(?:(?:表|视图|字段|列|索引|约束|存储过程|函数).{0,16}(?:结构|详情|定义|字段|列|索引|约束|ddl)|(?:结构|详情|定义|字段|列|索引|约束|ddl).{0,16}(?:表|视图|存储过程|函数))|\b(?:describe|detail|definition|columns?|indexes?|constraints?|ddl)\b.{0,18}\b(?:table|view|procedure|function)\b|\b(?:table|view|procedure|function)\b.{0,18}\b(?:structure|detail|definition|columns?|indexes?|constraints?|ddl)\b/i
const WRITE_CHANGE_PATTERN = /(?:创建|新建|修改|更新|删除|清空|截断|重命名|添加|插入).{0,18}(?:表|视图|索引|字段|列|数据|记录|行|订单|用户)|\b(?:insert\s+into|update\s+[\w."`\[\]-]+\s+set|delete\s+from|create\s+(?:table|view|index)|alter\s+(?:table|view)|drop\s+(?:table|view|index)|truncate\s+table|rename\s+table)\b/i
const DATA_QUESTION_PATTERN = /(?:多少|几条|几行|统计|总数|合计|总额|平均|最大|最小|最近|排行|排名|趋势|分布|占比|查询.{0,12}(?:数据|记录|订单|用户)|找出.{0,12}(?:数据|记录|订单|用户))|\b(?:how many|count|sum|total|average|minimum|maximum|top\s+\d+|trend|distribution|find|fetch)\b/i

function normalizePrompt(prompt: string): string {
  return String(prompt ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
}

function classifyIntent(prompt: string): IntentMatch {
  if (!prompt) return { intent: 'knowledge', confidence: 0.2 }

  // “如何查看表”是产品使用知识，不是要求立即读取元数据。
  if (HOW_TO_VIEW_PATTERN.test(prompt)) return { intent: 'knowledge', confidence: 0.98 }
  if (DIAGNOSIS_PATTERN.test(prompt)) return { intent: 'diagnosis', confidence: 0.97 }
  if (SQL_TRANSFORM_PATTERN.test(prompt)) return { intent: 'sql_transform', confidence: 0.96 }
  // 模拟数据最终会生成 INSERT 草稿，必须在通用知识回退前进入写入审查链路。
  if (MOCK_DATA_CHANGE_PATTERN.test(prompt)) return { intent: 'write_change', confidence: 0.99 }
  // 生成规则必须先于 metadata / data_question，确保“给我查询表 SQL”不会被误判为查数据。
  if (SQL_GENERATE_PATTERN.test(prompt)) return { intent: 'sql_generate', confidence: 0.98 }
  if (EXECUTION_ANALYZE_PATTERN.test(prompt)) return { intent: 'execution_analyze', confidence: 0.95 }
  if (METADATA_PATTERN.test(prompt)) return { intent: 'metadata', confidence: 0.99 }
  if (OBJECT_DETAIL_PATTERN.test(prompt)) return { intent: 'object_detail', confidence: 0.97 }
  if (WRITE_CHANGE_PATTERN.test(prompt)) return { intent: 'write_change', confidence: 0.96 }
  if (DATA_QUESTION_PATTERN.test(prompt)) return { intent: 'data_question', confidence: 0.92 }

  return { intent: 'knowledge', confidence: 0.45 }
}

function normalizeAnswerMode(value: unknown): AiAnswerMode {
  return typeof value === 'string' && (AI_ANSWER_MODES as readonly string[]).includes(value)
    ? value as AiAnswerMode
    : 'auto'
}

function executionPolicyFor(intent: AiIntent, answerMode: AiAnswerMode): AiExecutionPolicy {
  // 显式模式只覆盖“怎么回答/是否执行”，不抹掉语义意图及其上下文需求。
  if (answerMode === 'query') return 'read_only'
  if (answerMode === 'draft') return 'draft_only'
  if (answerMode === 'agent') {
    return intent === 'write_change' ? 'confirm_write' : 'agent_tools'
  }

  switch (intent) {
    case 'metadata':
    case 'object_detail':
    case 'data_question':
    case 'execution_analyze':
    case 'diagnosis':
      return 'read_only'
    case 'sql_generate':
    case 'sql_transform':
      return 'draft_only'
    case 'write_change':
      return 'confirm_write'
    case 'knowledge':
      return 'answer_only'
  }
}

export function routeAiIntent(prompt: string, answerMode?: AiAnswerMode): AiIntentRoute
export function routeAiIntent(input: AiIntentRouterInput): AiIntentRoute
export function routeAiIntent(
  input: string | AiIntentRouterInput,
  answerMode: AiAnswerMode = 'auto'
): AiIntentRoute {
  const prompt = normalizePrompt(typeof input === 'string' ? input : input.prompt)
  const mode = normalizeAnswerMode(typeof input === 'string' ? answerMode : input.answerMode)
  const match = classifyIntent(prompt)

  return {
    intent: match.intent,
    executionPolicy: executionPolicyFor(match.intent, mode),
    confidence: match.confidence,
    requiredContext: [...CONTEXT_BY_INTENT[match.intent]]
  }
}
