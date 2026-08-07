package com.magicsqlai.config;

import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Agent Runtime 线程池。
 *
 * <p>run、model、tool 三池分开，避免嵌套提交自锁。同步模型调用可能不响应 interrupt，
 * 独立有界 model 池允许 run 线程按总预算退出，同时把后台收尾数量限制在并发上限内。
 */
@Configuration
@RequiredArgsConstructor
public class AiAgentExecutorConfig {

    private final AiAgentProperties properties;

    /**
     * run 主循环池。容量等于 maxConcurrentRuns，队列为 SynchronousQueue + AbortPolicy，
     * 超出并发上限时直接拒绝，由 Runtime 用已创建的 runId 发出唯一失败终态。
     */
    @Bean(name = "aiAgentRunExecutor", destroyMethod = "shutdownNow")
    public ExecutorService aiAgentRunExecutor() {
        int max = properties.getMaxConcurrentRuns();
        ThreadPoolExecutor executor = new ThreadPoolExecutor(
                Math.min(2, max),
                max,
                60L, TimeUnit.SECONDS,
                new SynchronousQueue<>(),
                namedFactory("ai-agent-run-"),
                new ThreadPoolExecutor.AbortPolicy()
        );
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }

    /**
     * 同步模型调用池。无队列且线程数不超过 run 并发上限；provider 吞 interrupt 时只占后台有界线程。
     */
    @Bean(name = "aiAgentModelExecutor", destroyMethod = "shutdownNow")
    public ExecutorService aiAgentModelExecutor() {
        int max = properties.getMaxConcurrentRuns();
        ThreadPoolExecutor executor = new ThreadPoolExecutor(
                max,
                max,
                60L, TimeUnit.SECONDS,
                new SynchronousQueue<>(),
                namedFactory("ai-agent-model-"),
                new ThreadPoolExecutor.AbortPolicy()
        );
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }

    /**
     * 工具执行池。容量按 maxConcurrentRuns × maxParallelTools 估算并设上限，
     * 队列有界 + CallerRunsPolicy：极端拥塞时退化为串行执行，不丢任务也不无界堆积。
     */
    @Bean(name = "aiAgentToolExecutor", destroyMethod = "shutdownNow")
    public ExecutorService aiAgentToolExecutor() {
        int max = Math.min(64, properties.getMaxConcurrentRuns() * properties.getMaxParallelTools());
        ThreadPoolExecutor executor = new ThreadPoolExecutor(
                Math.min(4, max),
                max,
                60L, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(Math.max(16, max * 2)),
                namedFactory("ai-agent-tool-"),
                new ThreadPoolExecutor.CallerRunsPolicy()
        );
        executor.allowCoreThreadTimeOut(true);
        return executor;
    }

    private static java.util.concurrent.ThreadFactory namedFactory(String prefix) {
        AtomicInteger counter = new AtomicInteger();
        return runnable -> {
            Thread thread = new Thread(runnable, prefix + counter.incrementAndGet());
            thread.setDaemon(true);
            return thread;
        };
    }
}
