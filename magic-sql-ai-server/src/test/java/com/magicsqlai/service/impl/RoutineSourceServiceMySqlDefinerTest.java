package com.magicsqlai.service.impl;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * MySQL DEFINER 子句清理测试
 */
class RoutineSourceServiceMySqlDefinerTest {

    private final RoutineSourceServiceImpl service = new RoutineSourceServiceImpl(null, null, null);

    @Test
    void testStripDefiner_procedure_withSpaces() {
        String input = "CREATE DEFINER = `root`@`localhost` PROCEDURE test_proc() BEGIN SELECT 1; END";
        String expected = "CREATE PROCEDURE test_proc() BEGIN SELECT 1; END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_procedure_noSpaces() {
        String input = "CREATE DEFINER=`root`@`localhost` PROCEDURE test_proc() BEGIN SELECT 1; END";
        String expected = "CREATE PROCEDURE test_proc() BEGIN SELECT 1; END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_function_withSpaces() {
        String input = "CREATE DEFINER = `admin`@`%` FUNCTION test_func() RETURNS INT BEGIN RETURN 1; END";
        String expected = "CREATE FUNCTION test_func() RETURNS INT BEGIN RETURN 1; END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_caseInsensitive() {
        String input = "CREATE definer = `user`@`host` PROCEDURE test() BEGIN END";
        String expected = "CREATE PROCEDURE test() BEGIN END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_withSqlSecurity() {
        String input = "CREATE DEFINER=`root`@`localhost` PROCEDURE test() SQL SECURITY DEFINER BEGIN SELECT 1; END";
        String expected = "CREATE PROCEDURE test() SQL SECURITY DEFINER BEGIN SELECT 1; END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_realWorldExample() {
        String input = "CREATE DEFINER=`root`@`localhost` PROCEDURE `get_user_info`(IN user_id INT)\n" +
                       "BEGIN\n" +
                       "  SELECT * FROM users WHERE id = user_id;\n" +
                       "END";
        String expected = "CREATE PROCEDURE `get_user_info`(IN user_id INT)\n" +
                          "BEGIN\n" +
                          "  SELECT * FROM users WHERE id = user_id;\n" +
                          "END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_multipleDefiner_shouldStripAll() {
        // 极端情况：源码中包含多个 DEFINER（理论上不会出现，但测试健壮性）
        String input = "CREATE DEFINER=`a`@`b` PROCEDURE p1() BEGIN END; CREATE DEFINER=`c`@`d` PROCEDURE p2() BEGIN END";
        String expected = "CREATE PROCEDURE p1() BEGIN END; CREATE PROCEDURE p2() BEGIN END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_noDefiner_shouldReturnUnchanged() {
        String input = "CREATE PROCEDURE test_proc() BEGIN SELECT 1; END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(input);
    }

    @Test
    void testStripDefiner_null_shouldReturnNull() {
        assertThat(service.stripMySqlDefiner(null)).isNull();
    }

    @Test
    void testStripDefiner_empty_shouldReturnEmpty() {
        assertThat(service.stripMySqlDefiner("")).isEmpty();
    }

    @Test
    void testStripDefiner_blank_shouldReturnBlank() {
        assertThat(service.stripMySqlDefiner("   ")).isEqualTo("   ");
    }

    @Test
    void testStripDefiner_definerInComment_isAlsoStripped() {
        // 已知行为：正则不解析注释，行注释里的 DEFINER 同样被清理。
        // SHOW CREATE 的输出不会把 DEFINER 放进注释，只读展示也不受影响，故接受该行为。
        String input = "-- DEFINER=`root`@`localhost`\nCREATE PROCEDURE test() BEGIN END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo("-- CREATE PROCEDURE test() BEGIN END");
    }

    @Test
    void testStripDefiner_definerWithUnusualHost() {
        String input = "CREATE DEFINER=`user`@`192.0.2.100` PROCEDURE test() BEGIN END";
        String expected = "CREATE PROCEDURE test() BEGIN END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_definerWithWildcard() {
        String input = "CREATE DEFINER=`admin`@`%` PROCEDURE test() BEGIN END";
        String expected = "CREATE PROCEDURE test() BEGIN END";
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(expected);
    }

    @Test
    void testStripDefiner_preservesOtherContent() {
        String input = "/*!50003 CREATE*/ /*!50020 DEFINER=`root`@`localhost`*/ " +
                       "/*!50003 PROCEDURE `test`() BEGIN SELECT 1; END */";
        // 正则只清理标准格式的 DEFINER，version comment 中的不匹配（因为后面没有空格 + 关键字）
        assertThat(service.stripMySqlDefiner(input)).isEqualTo(input);
    }
}
