package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;

import java.lang.reflect.Constructor;
import java.lang.reflect.Method;

import static org.junit.jupiter.api.Assertions.*;

/**
 * OceanBase 兼容性测试
 * 验证 isMySqlProduct() 方法是否正确识别 OceanBase
 */
@SpringBootTest
@ActiveProfiles("test")
class MetadataServiceImplOceanBaseTest {

    private Object createInstance() throws Exception {
        Constructor<?> ctor = MetadataServiceImpl.class.getDeclaredConstructors()[0];
        ctor.setAccessible(true);
        return ctor.newInstance(null, null);
    }

    @Test
    void isMySqlProduct_oceanbase_shouldReturnTrue() throws Exception {
        Method method = MetadataServiceImpl.class.getDeclaredMethod("isMySqlProduct", String.class);
        method.setAccessible(true);
        Object instance = createInstance();

        // Note: isMySqlProduct() expects UPPERCASE input because callers do toUpperCase() first
        assertTrue((Boolean) method.invoke(instance, "OCEANBASE"), "OCEANBASE should be recognized as MySQL product");
        assertTrue((Boolean) method.invoke(instance, "OCEANBASE 4.0"), "OCEANBASE 4.0 should be recognized as MySQL product");
    }

    @Test
    void isMySqlProduct_mysql_shouldReturnTrue() throws Exception {
        Method method = MetadataServiceImpl.class.getDeclaredMethod("isMySqlProduct", String.class);
        method.setAccessible(true);
        Object instance = createInstance();
        // Note: isMySqlProduct() expects UPPERCASE input
        assertTrue((Boolean) method.invoke(instance, "MYSQL"));
    }

    @Test
    void isMySqlProduct_mariadb_shouldReturnTrue() throws Exception {
        Method method = MetadataServiceImpl.class.getDeclaredMethod("isMySqlProduct", String.class);
        method.setAccessible(true);
        Object instance = createInstance();
        // Note: isMySqlProduct() expects UPPERCASE input
        assertTrue((Boolean) method.invoke(instance, "MARIADB"));
    }

    @Test
    void isMySqlProduct_postgresql_shouldReturnFalse() throws Exception {
        Method method = MetadataServiceImpl.class.getDeclaredMethod("isMySqlProduct", String.class);
        method.setAccessible(true);
        Object instance = createInstance();
        assertFalse((Boolean) method.invoke(instance, "PostgreSQL"));
    }

    @Test
    void isMySqlProduct_oracle_shouldReturnFalse() throws Exception {
        Method method = MetadataServiceImpl.class.getDeclaredMethod("isMySqlProduct", String.class);
        method.setAccessible(true);
        Object instance = createInstance();
        assertFalse((Boolean) method.invoke(instance, "Oracle"));
    }

    @Test
    void isMySqlProduct_null_shouldReturnFalse() throws Exception {
        Method method = MetadataServiceImpl.class.getDeclaredMethod("isMySqlProduct", String.class);
        method.setAccessible(true);
        Object instance = createInstance();
        assertFalse((Boolean) method.invoke(instance, (String) null));
    }
}
