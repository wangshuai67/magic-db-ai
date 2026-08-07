package com.magicsqlai.service.agent;

import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

/**
 * 进程内 run 注册表。
 *
 * <p>P0 只做内存态：进程退出后 run 不会残留成"仍在运行"，
 * 前端在 SSE 断开后应把未收到终态事件的 run 视为中断，而不是完成。
 */
@Slf4j
@Component
public class AiAgentRunRegistry {

    private final ConcurrentMap<String, AiAgentRun> runs = new ConcurrentHashMap<>();

    public void register(AiAgentRun run) {
        runs.put(run.getRunId(), run);
    }

    /**
     * 原子占用一个并发槽并注册 run。检查容量与写入处于同一临界区，调用方可在成功后安全发事件。
     */
    public boolean tryRegister(AiAgentRun run, int maxConcurrentRuns) {
        synchronized (runs) {
            if (runs.size() >= Math.max(1, maxConcurrentRuns)) {
                return false;
            }
            return runs.putIfAbsent(run.getRunId(), run) == null;
        }
    }

    public Optional<AiAgentRun> find(String runId) {
        if (runId == null || runId.isBlank()) {
            return Optional.empty();
        }
        return Optional.ofNullable(runs.get(runId));
    }

    public void remove(String runId) {
        if (runId != null) {
            synchronized (runs) {
                runs.remove(runId);
            }
        }
    }

    public int activeCount() {
        return runs.size();
    }

    /**
     * 取消一个 run。
     *
     * @return true 表示取消请求被接受（首次或重复取消都返回 true）；
     *         false 表示 run 不存在或已进入终态
     */
    public boolean cancel(String runId) {
        return find(runId).map(AiAgentRun::requestCancel).orElse(false);
    }
}
