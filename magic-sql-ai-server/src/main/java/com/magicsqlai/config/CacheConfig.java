package com.magicsqlai.config;

import com.github.benmanes.caffeine.cache.Caffeine;
import com.magicsqlai.service.DriverRuntimeService;
import org.springframework.cache.CacheManager;
import org.springframework.cache.annotation.EnableCaching;
import org.springframework.cache.caffeine.CaffeineCache;
import org.springframework.cache.support.SimpleCacheManager;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Lazy;

import java.util.List;
import java.util.concurrent.TimeUnit;

@Configuration
@EnableCaching
public class CacheConfig {

    @Bean
    public CacheManager cacheManager() {
        SimpleCacheManager manager = new SimpleCacheManager();
        manager.setCaches(List.of(
                buildCache("meta-databases", 5, 100),
                buildCache("meta-schemas", 5, 200),
                buildCache("meta-tables", 2, 500),
                buildCache("meta-table-detail", 2, 1000),
                buildCache("meta-views", 5, 200),
                buildCache("meta-functions", 5, 200),
                buildCache("meta-procedures", 5, 200),
                buildCache("meta-triggers", 5, 200),
                buildCache("meta-objects", 5, 200),
                buildCache("meta-routine-parameters", 5, 500),
                buildCache("meta-package-members", 5, 200),
                buildCache("aiProviders", 5, 50)
        ));
        return manager;
    }

    /**
     * 该 Bean 在构造时把 CacheManager/DruidPoolConfig/DriverRuntimeService 静态注入 DynamicDataSource，
     * 是启动必需的副作用，且无任何 Bean 引用它。全局懒加载下若不显式饿汉，将永不实例化，导致：
     * 连接池配置被忽略（poolConfig 回退默认对象）、元数据缓存清理失效、驱动中心自定义 JDBC 驱动无法加载。
     * 因此必须 @Lazy(false)。
     */
    @Bean
    @Lazy(false)
    public DynamicDataSourceCacheBridge dynamicDataSourceCacheBridge(
            CacheManager cacheManager,
            DruidPoolConfig druidPoolConfig,
            DriverRuntimeService driverRuntimeService) {
        DynamicDataSource.setCacheManager(cacheManager);
        DynamicDataSource.setPoolConfig(druidPoolConfig);
        DynamicDataSource.setDriverRuntimeService(driverRuntimeService);
        return new DynamicDataSourceCacheBridge();
    }

    private CaffeineCache buildCache(String name, int ttlMinutes, int maxSize) {
        return new CaffeineCache(name,
                Caffeine.newBuilder()
                        .expireAfterWrite(ttlMinutes, TimeUnit.MINUTES)
                        .maximumSize(maxSize)
                        .build());
    }

    /** Bridge bean to initialize DynamicDataSource with CacheManager */
    public static class DynamicDataSourceCacheBridge {
    }
}
