package com.magicsqlai.service;

import lombok.extern.slf4j.Slf4j;

import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 正在执行的 JDBC 语句注册表：把「前端点了停止」翻译成真正的 {@link Statement#cancel()}。
 *
 * <p>此前工作台的停止按钮只调 {@code AbortController.abort()}，那只断开浏览器到本服务的
 * HTTP 读取 —— 数据库侧的查询照样跑完，继续占着连接、CPU、IO 和锁。要真正停下来，
 * 必须拿到那条正在跑的 {@code Statement} 再 cancel，所以需要一个按 executionId 索引的注册表。
 *
 * <p>三个必须处理的竞态：
 * <ol>
 *   <li><b>取消先到</b>：前端 abort HTTP 后立刻发 cancel，而执行线程可能还没走到
 *       {@code createStatement()}。此时不能返回 not_found（用户以为停了，查询还在跑），
 *       要把取消意图记在 {@link #pendingCancels} 里，等 {@link Registration#attach} 时立即兑现。</li>
 *   <li><b>自然完成先到</b>：查询刚好在用户点停止的瞬间跑完。这时应返回
 *       {@link CancelOutcome#ALREADY_FINISHED} 而不是 not_found，让前端接受原结果而不是
 *       显示误导性的"已取消"。用 {@link #recentlyFinished} 记住最近完成的 id。</li>
 *   <li><b>重复 executionId</b>：不覆盖仍在运行的注册项，返回冲突让调用方明确失败，
 *       否则前一条语句会永远失去被取消的可能（注册表里已经指向新的了）。</li>
 * </ol>
 *
 * <p>不持久化，不保存 SQL 全文、密码或 JDBC 连接串。{@code cancel()} 调用发生在
 * 任何锁之外 —— 驱动的 cancel 可能自己阻塞很久，不能把别的取消请求串行卡死。
 */
@Slf4j
public class SqlExecutionRegistry {

    /** 「取消先到」的意图最多记住多少条。超出按插入序淘汰最旧的。 */
    private static final int MAX_PENDING_CANCELS = 256;

    /** 「已自然完成」的 id 最多记住多少条，用于区分 already_finished 与 not_found。 */
    private static final int MAX_RECENTLY_FINISHED = 1024;

    private final Map<String, Registration> active = new ConcurrentHashMap<>();

    /** 只保护 active 与两个边界缓存之间的原子状态切换，绝不在其中调用 JDBC 驱动。 */
    private final Object lifecycleLock = new Object();

    /** executionId → 取消请求时间戳。执行线程注册时若命中则立即取消。 */
    private final Map<String, Long> pendingCancels = Collections.synchronizedMap(
            new LinkedHashMap<>(16, 0.75f, false) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Long> eldest) {
                    return size() > MAX_PENDING_CANCELS;
                }
            });

    /** 最近结束（成功/失败/取消都算）的 executionId 集合，LRU 淘汰。 */
    private final Map<String, Boolean> recentlyFinished = Collections.synchronizedMap(
            new LinkedHashMap<>(16, 0.75f, true) {
                @Override
                protected boolean removeEldestEntry(Map.Entry<String, Boolean> eldest) {
                    return size() > MAX_RECENTLY_FINISHED;
                }
            });

    /** 取消请求的结果。前端据此区分"真取消了"和"其实已经跑完了"。 */
    public enum CancelOutcome {
        /** 找到运行中的语句并调用了 {@code Statement.cancel()}。 */
        CANCELLED,
        /** 该执行已自然结束，没有可取消的语句。 */
        ALREADY_FINISHED,
        /** 未知 executionId（也可能是已被淘汰出 recentlyFinished 的老执行）。 */
        NOT_FOUND,
        /** 驱动明确不支持取消。 */
        UNSUPPORTED,
        /** 调用 cancel 抛异常。 */
        FAILED,
        /** 语句尚未创建，取消意图已登记，会在语句创建时立即兑现。 */
        PENDING
    }

    /**
     * 一次执行的注册项。executionId 在整个执行期间不变，
     * 但 {@link #statement} 会随批量脚本里的语句切换而原子更新。
     */
    public final class Registration implements AutoCloseable {
        private final String executionId;
        private final Long dataSourceId;
        private final String databaseName;
        private final long startedAt = System.currentTimeMillis();
        private volatile Statement statement;
        private final AtomicBoolean cancelRequested = new AtomicBoolean(false);
        /** 已对哪个 Statement 实例发过 cancel，用于避免重复 cancel 同一条语句。 */
        private Statement cancelIssuedFor;
        /** 首次 cancel 的真实结果；重复/并发请求必须共享，不能伪报 CANCELLED。 */
        private CancelOutcome cancelOutcome;
        private volatile boolean finished;

        private Registration(String executionId, Long dataSourceId, String databaseName) {
            this.executionId = executionId;
            this.dataSourceId = dataSourceId;
            this.databaseName = databaseName;
        }

        public String executionId() {
            return executionId;
        }

        public long startedAt() {
            return startedAt;
        }

        /** 用户是否已请求取消。执行线程可据此把结果状态标成 cancelled 而不是普通 SQL 错误。 */
        public boolean isCancelRequested() {
            return cancelRequested.get();
        }

        /**
         * 绑定当前正在执行的 {@code Statement}。批量脚本每换一条语句都要重新调用。
         *
         * <p>若取消请求已经先到（用户点得比 {@code createStatement()} 快），这里立即兑现，
         * 不给"注册完成后才发现要取消"留窗口。
         */
        public synchronized void attach(Statement stmt) {
            if (finished) {
                return;
            }
            this.statement = stmt;
            if (cancelRequested.get() && stmt != null) {
                issueCancel(stmt);
            }
        }

        /** 标记取消并在当前语句上兑现；整段串行化，避免 detach/attach 后取消旧语句。 */
        private synchronized CancelOutcome requestCancel() {
            cancelRequested.set(true);
            if (finished) {
                return CancelOutcome.ALREADY_FINISHED;
            }
            Statement current = statement;
            if (current == null) {
                return CancelOutcome.PENDING;
            }
            log.info("[sql-cancel] cancelling executionId={} dataSourceId={} elapsedMs={}",
                    executionId, dataSourceId, System.currentTimeMillis() - startedAt);
            return issueCancel(current);
        }

        /**
         * 对驱动发起 cancel，每个 Statement 只发一次并缓存首次真实结果。
         *
         * <p>批量脚本换语句后按 Statement 实例区分，那是另一条需要独立取消的语句。
         */
        private synchronized CancelOutcome issueCancel(Statement stmt) {
            if (finished) {
                return CancelOutcome.ALREADY_FINISHED;
            }
            if (statement != stmt) {
                return CancelOutcome.PENDING;
            }
            if (cancelIssuedFor == stmt) {
                return cancelOutcome;
            }
            cancelIssuedFor = stmt;
            cancelOutcome = doCancelInternal(stmt, executionId);
            return cancelOutcome;
        }

        /** 语句执行结束、准备关闭时解绑，避免对已关闭的 Statement 调 cancel。 */
        public synchronized void detach() {
            this.statement = null;
        }

        /** 注销前先断开 Statement；不持有全局锁等待可能阻塞的驱动 cancel。 */
        private synchronized boolean markFinished() {
            if (finished) {
                return false;
            }
            finished = true;
            statement = null;
            return true;
        }

        @Override
        public void close() {
            unregister(this);
        }
    }

    /** 测试钩子：在 NOT_FOUND 与 pending 写入之间暂停，生产实现为空。 */
    void beforePendingCancelRecorded(String executionId) {
    }

    /** 测试钩子：在 active 删除与 recentlyFinished 写入之间暂停，生产实现为空。 */
    void afterActiveRemovedBeforeFinishedRecorded(String executionId) {
    }

    /**
     * 注册一次执行。返回的 {@link Registration} 必须在 finally 中 {@link Registration#close()}，
     * 否则注册项与 Statement 引用会泄漏。
     *
     * @throws IllegalStateException executionId 与一个仍在运行的执行重复
     */
    public Registration register(String executionId, Long dataSourceId, String databaseName) {
        Registration registration = new Registration(executionId, dataSourceId, databaseName);
        synchronized (lifecycleLock) {
            Registration existing = active.putIfAbsent(executionId, registration);
            if (existing != null) {
                // 不覆盖：覆盖会让前一条语句永远失去被取消的可能。
                throw new IllegalStateException("executionId 已在执行中: " + executionId);
            }
            // 同 id 的新一代执行不能继承上一代的完成状态。
            recentlyFinished.remove(executionId);
            // 取消先到的情况：注册的瞬间就把状态标上，attach 时立即 cancel。
            if (pendingCancels.remove(executionId) != null) {
                registration.cancelRequested.set(true);
                log.info("[sql-cancel] pending cancel applied on register executionId={} dataSourceId={}",
                        executionId, dataSourceId);
            }
        }
        return registration;
    }

    /** 注销执行。幂等；任何完成/异常/取消/超时路径都必须走到这里。 */
    public void unregister(Registration registration) {
        if (registration == null || !registration.markFinished()) {
            return;
        }
        synchronized (lifecycleLock) {
            if (!active.remove(registration.executionId, registration)) {
                return;
            }
            afterActiveRemovedBeforeFinishedRecorded(registration.executionId);
            pendingCancels.remove(registration.executionId);
            recentlyFinished.put(registration.executionId, Boolean.TRUE);
        }
    }

    /**
     * 请求取消。重复调用幂等：驱动的 {@code cancel()} 只会被真正调用一次。
     *
     * <p>全局锁只用于原子读取 active/recentlyFinished；真正的 JDBC cancel 在锁外执行，
     * 某个驱动阻塞不会把其他 executionId 的取消与注册一起卡死。
     */
    public CancelOutcome cancel(String executionId) {
        if (executionId == null || executionId.isBlank()) {
            return CancelOutcome.NOT_FOUND;
        }
        Registration registration;
        synchronized (lifecycleLock) {
            registration = active.get(executionId);
            if (registration == null) {
                return recentlyFinished.containsKey(executionId)
                        ? CancelOutcome.ALREADY_FINISHED
                        : CancelOutcome.NOT_FOUND;
            }
        }
        return registration.requestCancel();
    }

    /**
     * 语句还没注册就收到取消请求时，记下意图。
     *
     * <p>前端先 abort HTTP 再发 cancel，两者到达顺序不保证；观察 active/recentlyFinished
     * 与写入 pending 必须是一个原子步骤，否则恰好插入的 register 会漏掉取消意图。
     */
    public CancelOutcome cancelOrRemember(String executionId) {
        if (executionId == null || executionId.isBlank()) {
            return CancelOutcome.NOT_FOUND;
        }
        Registration registration;
        synchronized (lifecycleLock) {
            registration = active.get(executionId);
            if (registration == null) {
                if (recentlyFinished.containsKey(executionId)) {
                    return CancelOutcome.ALREADY_FINISHED;
                }
                beforePendingCancelRecorded(executionId);
                pendingCancels.put(executionId, System.currentTimeMillis());
                return CancelOutcome.PENDING;
            }
        }
        return registration.requestCancel();
    }

    /**
     * 实际调用驱动的 {@code cancel()}。
     *
     * <p>只记 executionId，不记 SQL 全文、密码或 JDBC 连接串。
     */
    private static CancelOutcome doCancelInternal(Statement stmt, String executionId) {
        try {
            if (stmt.isClosed()) {
                return CancelOutcome.ALREADY_FINISHED;
            }
            stmt.cancel();
            return CancelOutcome.CANCELLED;
        } catch (SQLFeatureNotSupportedException e) {
            log.warn("[sql-cancel] driver does not support Statement.cancel() executionId={}: {}",
                    executionId, e.getMessage());
            return CancelOutcome.UNSUPPORTED;
        } catch (Exception e) {
            // 语句刚好在 cancel 之前跑完并关闭是正常竞态，不是错误。
            log.warn("[sql-cancel] Statement.cancel() failed executionId={}: {}", executionId, e.getMessage());
            return CancelOutcome.FAILED;
        }
    }

    /**
     * Returns only per-data-source counts. No execution id, database name, Statement or SQL text escapes.
     */
    public ActiveExecutionSummary summarizeByDataSourceIds(Collection<Long> dataSourceIds) {
        if (dataSourceIds == null || dataSourceIds.isEmpty()) {
            return new ActiveExecutionSummary(Map.of(), 0);
        }
        Set<Long> targets = Set.copyOf(dataSourceIds);
        Map<Long, Integer> counts = new LinkedHashMap<>();
        for (Registration registration : active.values()) {
            Long dataSourceId = registration.dataSourceId;
            if (dataSourceId != null && targets.contains(dataSourceId)) {
                counts.merge(dataSourceId, 1, Integer::sum);
            }
        }
        int total = counts.values().stream().mapToInt(Integer::intValue).sum();
        return new ActiveExecutionSummary(Map.copyOf(counts), total);
    }

    public record ActiveExecutionSummary(Map<Long, Integer> countsByDataSourceId, int total) {
        public int countFor(Long dataSourceId) {
            return dataSourceId == null ? 0 : countsByDataSourceId.getOrDefault(dataSourceId, 0);
        }
    }

    /** 当前活跃执行数，供诊断/指标使用。 */
    public int activeCount() {
        return active.size();
    }

    /** executionId 是否仍在运行。 */
    public boolean isActive(String executionId) {
        return executionId != null && active.containsKey(executionId);
    }

    /**
     * 应用关闭时尽力取消所有在跑的语句。
     *
     * <p>逐个 try-catch：单个驱动卡住或抛异常不能阻塞整个退出流程。
     */
    public void shutdown() {
        List<Registration> snapshot = new ArrayList<>(active.values());
        for (Registration registration : snapshot) {
            try {
                registration.cancelRequested.set(true);
                Statement stmt = registration.statement;
                if (stmt != null) {
                    registration.issueCancel(stmt);
                }
            } catch (Throwable t) {
                log.debug("[sql-cancel] shutdown cancel ignored for executionId={}: {}",
                        registration.executionId, t.getMessage());
            }
        }
        active.clear();
        pendingCancels.clear();
        recentlyFinished.clear();
    }
}
