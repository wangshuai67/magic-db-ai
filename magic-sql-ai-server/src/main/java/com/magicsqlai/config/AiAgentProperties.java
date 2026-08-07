package com.magicsqlai.config;

import lombok.Data;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * Agent Runtime 运行参数（P0 默认值见开发指导 §3.3）。
 *
 * <p>所有上限都可通过 {@code ai.agent.*} 覆盖，但 getter 会做区间收敛，
 * 避免配置写错导致 Runtime 退化成无界循环或零并发。
 */
@Data
@Component
@ConfigurationProperties(prefix = "ai.agent")
public class AiAgentProperties {

    public static final int MIN_MAX_TURNS = 5;
    public static final int MAX_MAX_TURNS = 30;

    /** 是否允许 Agent 使用工具；关闭后退化为单轮问答 */
    private boolean toolsEnabled = true;

    /** 单次 run 最大轮次 */
    private int maxTurns = 12;

    /** 单次 run 总超时（毫秒） */
    private long runTimeoutMs = 300_000L;

    /** 单个工具调用超时（毫秒） */
    private long toolTimeoutMs = 30_000L;

    /** 单轮内并行执行的工具数上限 */
    private int maxParallelTools = 4;

    /** 单轮内允许的工具调用数量上限 */
    private int maxToolCallsPerTurn = 8;

    /** 回填给模型的单个工具结果字符上限 */
    private int maxToolResultChars = 12_000;

    /** 同一工具+参数重复调用的判定阈值 */
    private int toolLoopThreshold = 3;

    /** 模型返回空答案时的自我修复次数 */
    private int answerRepairCount = 2;

    /** 同时运行的 run 数上限 */
    private int maxConcurrentRuns = 8;

    /** 用户输入字符上限 */
    private int maxPromptChars = 8_000;

    /** 消息历史保留条数上限（超出触发 context.compacted） */
    private int maxHistoryMessages = 40;

    /** Agent system prompt（可通过配置版本化） */
    private String systemPrompt = """
            你是 Magic-DB-AI 的数据库助手，只能通过提供的只读工具了解数据库。
            规则：
            1. 需要表结构、数据或执行计划时必须调用工具，不要凭猜测回答。
            2. 工具全部只读，不要尝试写入、建表或修改数据；用户要求写操作时给出 SQL 并提示由用户自行执行。
            3. 数据源、数据库和 schema 由工作台决定，不要在工具参数里指定。
            4. 工具返回失败时读取 errorMessage 调整参数重试，不要重复同样的调用。
            5. 最终回答使用中文，先给结论再给依据，SQL 用 ```sql 代码块包裹。
            """;

    public int getMaxTurns() {
        return Math.min(MAX_MAX_TURNS, Math.max(MIN_MAX_TURNS, maxTurns));
    }

    public long getRunTimeoutMs() {
        return Math.max(1_000L, runTimeoutMs);
    }

    public long getToolTimeoutMs() {
        return Math.max(500L, toolTimeoutMs);
    }

    public int getMaxParallelTools() {
        return Math.min(16, Math.max(1, maxParallelTools));
    }

    public int getMaxToolCallsPerTurn() {
        return Math.min(32, Math.max(1, maxToolCallsPerTurn));
    }

    public int getMaxToolResultChars() {
        return Math.max(500, maxToolResultChars);
    }

    public int getToolLoopThreshold() {
        return Math.max(2, toolLoopThreshold);
    }

    public int getAnswerRepairCount() {
        return Math.max(0, answerRepairCount);
    }

    public int getMaxConcurrentRuns() {
        return Math.max(1, maxConcurrentRuns);
    }

    public int getMaxPromptChars() {
        return Math.max(200, maxPromptChars);
    }

    public int getMaxHistoryMessages() {
        return Math.max(8, maxHistoryMessages);
    }

    /**
     * 解析客户端请求的 maxTurns：null 用默认值，否则收敛到 [5, 30] 并且不超过服务端配置。
     */
    public int resolveMaxTurns(Integer requested) {
        if (requested == null) {
            return getMaxTurns();
        }
        int bounded = Math.min(MAX_MAX_TURNS, Math.max(MIN_MAX_TURNS, requested));
        return Math.min(bounded, getMaxTurns());
    }
}
