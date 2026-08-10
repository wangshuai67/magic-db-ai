package com.magicsqlai.config;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;

import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * 锁定 SQL 安全守卫的默认值：本地桌面客户端默认不拦截使用者自己的 SQL。
 *
 * 之前 guard-enabled 默认 true，全新安装下 DROP / TRUNCATE / CALL 会被服务端 403 硬拦，
 * 而使用者本就持有该库权限，拦截只制造障碍。需要"防手滑"的用户可在设置页开启，
 * 或用 SQL_SAFETY_GUARD_ENABLED=true 启动。
 */
class SqlSafetyConfigDefaultsTest {

    @Test
    void guardDisabledByDefaultInAnnotation() throws Exception {
        assertEquals("${sql.safety.guard-enabled:false}", valueExpression("guardEnabled"));
    }

    @Test
    void readOnlyDisabledByDefaultInAnnotation() throws Exception {
        assertEquals("${sql.safety.read-only-default:false}", valueExpression("readOnlyDefault"));
    }

    @Test
    void applicationYmlKeepsGuardDisabledByDefault() throws Exception {
        String yml = Files.readString(Path.of("src/main/resources/application.yml"));

        assertTrue(yml.contains("guard-enabled: ${SQL_SAFETY_GUARD_ENABLED:false}"),
                "application.yml 的 guard-enabled 默认值必须是 false");
        assertTrue(yml.contains("read-only-default: ${SQL_SAFETY_READ_ONLY_DEFAULT:false}"),
                "application.yml 的 read-only-default 默认值必须是 false");
    }

    @Test
    void guardRemainsTogglableViaEnvVariable() throws Exception {
        // 默认关闭但必须仍可通过环境变量/设置页开启，不能写死
        String yml = Files.readString(Path.of("src/main/resources/application.yml"));

        assertTrue(yml.contains("${SQL_SAFETY_GUARD_ENABLED:"), "必须保留环境变量覆盖入口");
    }

    private static String valueExpression(String fieldName) throws NoSuchFieldException {
        Field field = SqlSafetyConfig.class.getDeclaredField(fieldName);
        Value value = field.getAnnotation(Value.class);
        assertNotNull(value, fieldName + " 缺少 @Value 注解");
        return value.value();
    }
}
