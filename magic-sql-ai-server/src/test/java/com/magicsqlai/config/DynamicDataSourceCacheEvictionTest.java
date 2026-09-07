package com.magicsqlai.config;

import com.github.benmanes.caffeine.cache.Caffeine;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.cache.Cache;
import org.springframework.cache.caffeine.CaffeineCache;
import org.springframework.cache.support.SimpleCacheManager;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class DynamicDataSourceCacheEvictionTest {

    @AfterEach
    void clearStaticCacheManager() {
        DynamicDataSource.setCacheManager(null);
    }

    @Test
    void evictsLongStandardAndTableTriggerKeysOnlyForRequestedDataSource() {
        SimpleCacheManager cacheManager = new SimpleCacheManager();
        cacheManager.setCaches(List.of(
                caffeineCache("meta-databases"),
                caffeineCache("meta-tables"),
                caffeineCache("meta-triggers")
        ));
        cacheManager.afterPropertiesSet();
        DynamicDataSource.setCacheManager(cacheManager);

        Cache databases = cacheManager.getCache("meta-databases");
        Cache tables = cacheManager.getCache("meta-tables");
        Cache triggers = cacheManager.getCache("meta-triggers");

        databases.put(7L, "target-databases");
        databases.put(8L, "other-databases");
        tables.put("7:testdata:", "target-tables");
        tables.put("8:testdata:", "other-tables");
        triggers.put("7:testdata:", "target-triggers");
        triggers.put("8:testdata:", "other-triggers");
        triggers.put("tbl:7:testdata::orders_trigger", "target-table-trigger");
        triggers.put("tbl:8:testdata::orders_trigger", "other-table-trigger");

        DynamicDataSource.evictCacheForDataSource(7L);

        assertNull(databases.get(7L));
        assertNull(tables.get("7:testdata:"));
        assertNull(triggers.get("7:testdata:"));
        assertNull(triggers.get("tbl:7:testdata::orders_trigger"));
        assertEquals("other-databases", databases.get(8L, String.class));
        assertEquals("other-tables", tables.get("8:testdata:", String.class));
        assertEquals("other-triggers", triggers.get("8:testdata:", String.class));
        assertEquals("other-table-trigger", triggers.get("tbl:8:testdata::orders_trigger", String.class));
    }

    private static CaffeineCache caffeineCache(String name) {
        return new CaffeineCache(name, Caffeine.newBuilder().build());
    }
}
