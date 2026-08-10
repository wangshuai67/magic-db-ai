package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;

import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 结果行数上限的默认值契约。
 *
 * 背景：hardMaxRows 原为 2000，而设置页「结果行数上限」的 el-input-number 允许填到 100000。
 * 用户在设置里填 50000，resolveMaxRows 里 Math.min(requested, hardMaxRows) 会静默截到 2000，
 * 既没有报错也没有提示 —— 这是设置项不生效的缺陷，不是"保护"。
 *
 * 本产品是本地桌面客户端（见 docs/产品形态与安全范围决策.md），使用者是持有该库权限的
 * 运维/开发本人，显式要多少行就应当给多少行。
 *
 * 红线：
 *  - hardMaxRows 默认不低于设置页上限 100000，且可用 SQL_QUERY_HARD_MAX_ROWS 覆盖。
 *  - defaultMaxRows 保持较小值（首屏分页大小），不因此被放大。
 */
class SqlQueryRowLimitDefaultsTest {

    /** 设置页 SettingsView.vue 中 resultRowLimit 的 :max */
    private static final int SETTINGS_UI_MAX_ROWS = 100000;

    private static String valueExpression(String fieldName) throws NoSuchFieldException {
        Field f = SqlExecutorServiceImpl.class.getDeclaredField(fieldName);
        Value v = f.getAnnotation(Value.class);
        assertNotNull(v, fieldName + " 应保留 @Value，便于按环境覆盖");
        return v.value();
    }

    private static int defaultOf(String valueExpression) {
        int colon = valueExpression.indexOf(':');
        assertTrue(colon > 0, "@Value 应带默认值: " + valueExpression);
        String raw = valueExpression.substring(colon + 1, valueExpression.length() - 1);
        return Integer.parseInt(raw.trim());
    }

    @Test
    void hardMaxRowsDefaultCoversSettingsUiMax() throws Exception {
        int hardMax = defaultOf(valueExpression("hardMaxRows"));
        assertTrue(hardMax >= SETTINGS_UI_MAX_ROWS,
                "hardMaxRows 默认值(" + hardMax + ") 不应低于设置页允许填的上限 " + SETTINGS_UI_MAX_ROWS
                        + "，否则用户填的值会被静默截断");
    }

    @Test
    void defaultMaxRowsStaysSmallForFirstPage() throws Exception {
        int defaultMax = defaultOf(valueExpression("defaultMaxRows"));
        assertTrue(defaultMax > 0 && defaultMax <= 2000,
                "defaultMaxRows 是首屏分页大小，应保持较小值，实际=" + defaultMax);
    }

    @Test
    void applicationYmlKeepsEnvOverrideAndAlignedDefault() throws Exception {
        String yml = Files.readString(Path.of("src/main/resources/application.yml"));

        assertTrue(yml.contains("hard-max-rows: ${SQL_QUERY_HARD_MAX_ROWS:"),
                "应保留 SQL_QUERY_HARD_MAX_ROWS 环境变量覆盖入口");
        assertTrue(yml.contains("hard-max-rows: ${SQL_QUERY_HARD_MAX_ROWS:100000}"),
                "application.yml 的 hard-max-rows 默认值应与设置页上限一致");
        assertTrue(yml.contains("default-max-rows: ${SQL_QUERY_DEFAULT_MAX_ROWS:"),
                "应保留 SQL_QUERY_DEFAULT_MAX_ROWS 环境变量覆盖入口");
    }

    @Test
    void ymlAndAnnotationDefaultsAgree() throws Exception {
        String yml = Files.readString(Path.of("src/main/resources/application.yml"));
        int annotationDefault = defaultOf(valueExpression("hardMaxRows"));

        assertTrue(yml.contains("SQL_QUERY_HARD_MAX_ROWS:" + annotationDefault + "}"),
                "@Value 兜底默认值(" + annotationDefault + ") 应与 application.yml 一致，"
                        + "否则缺配置时行为与带配置时不同");
    }

    /**
     * electron profile 是打包后桌面端实际启用的 profile。
     * 它以前只写了 default-max-rows 和 read-only-default，没写 hard-max-rows / guard-enabled，
     * 于是「开发跑 dev 一切正常，装完包行为不一样」——口径漂移只在安装版暴露。
     * 三份配置（application.yml / application-electron.yml / @Value 兜底）必须一致。
     */
    @Test
    void electronProfileMatchesApplicationYml() throws Exception {
        String electron = Files.readString(Path.of("src/main/resources/application-electron.yml"));
        int annotationDefault = defaultOf(valueExpression("hardMaxRows"));

        assertTrue(electron.contains("hard-max-rows: ${SQL_QUERY_HARD_MAX_ROWS:" + annotationDefault + "}"),
                "application-electron.yml 必须显式写出 hard-max-rows 且与 application.yml/@Value 一致，"
                        + "期望默认值=" + annotationDefault);
        assertTrue(electron.contains("default-max-rows: ${SQL_QUERY_DEFAULT_MAX_ROWS:"),
                "application-electron.yml 应保留 default-max-rows 的环境变量覆盖入口");
    }

    /**
     * 执行权限默认口径：本地个人客户端不代替数据库做拦截。
     * guard-enabled / read-only-default 默认 false，且两个 profile 必须一致，
     * 否则用户在开发环境能跑的 SQL 到安装版就被拦了。
     */
    @Test
    void executionPermissionDefaultsAreOffInBothProfiles() throws Exception {
        for (String file : new String[]{"application.yml", "application-electron.yml"}) {
            String yml = Files.readString(Path.of("src/main/resources/" + file));
            assertTrue(yml.contains("guard-enabled: ${SQL_SAFETY_GUARD_ENABLED:false}"),
                    file + " 的 guard-enabled 默认应为 false（执行权限交给数据库账号）");
            assertTrue(yml.contains("read-only-default: ${SQL_SAFETY_READ_ONLY_DEFAULT:false}"),
                    file + " 的 read-only-default 默认应为 false");
        }
    }
}
