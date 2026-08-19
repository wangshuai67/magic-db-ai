package com.magicsqlai.service.impl;

import com.magicsqlai.common.BusinessException;
import org.springframework.stereotype.Component;

import java.net.URL;
import java.net.URLClassLoader;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

/** Owns dynamic JDBC class loaders so lifecycle changes have one close/restore point. */
@Component
public class DriverClassLoaderRegistry {

    private final Map<String, URLClassLoader> loaders = new ConcurrentHashMap<>();

    public URLClassLoader getOrCreate(String driverKey, Supplier<URLClassLoader> factory) {
        return loaders.computeIfAbsent(normalize(driverKey), ignored -> factory.get());
    }

    public ClosedLoader close(String driverKey) {
        String key = normalize(driverKey);
        URLClassLoader loader = loaders.remove(key);
        if (loader == null) {
            return ClosedLoader.empty(key);
        }
        ClosedLoader closed = new ClosedLoader(key, loader.getURLs(), loader.getParent(), true);
        try {
            loader.close();
            return closed;
        } catch (Exception e) {
            loaders.putIfAbsent(key, loader);
            throw new BusinessException("关闭旧驱动 ClassLoader 失败: " + e.getMessage(), e);
        }
    }

    public void restore(ClosedLoader closed) {
        if (closed == null || !closed.present() || loaders.containsKey(closed.driverKey())) {
            return;
        }
        loaders.putIfAbsent(closed.driverKey(),
                new URLClassLoader(closed.urls(), closed.parent()));
    }

    boolean contains(String driverKey) {
        return loaders.containsKey(normalize(driverKey));
    }

    private String normalize(String value) {
        return value == null ? "" : value.trim().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    public record ClosedLoader(String driverKey, URL[] urls, ClassLoader parent, boolean present) {
        private static ClosedLoader empty(String driverKey) {
            return new ClosedLoader(driverKey, new URL[0], null, false);
        }
    }
}
