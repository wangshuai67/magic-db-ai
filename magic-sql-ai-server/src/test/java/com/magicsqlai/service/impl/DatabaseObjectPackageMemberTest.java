package com.magicsqlai.service.impl;

import com.magicsqlai.service.impl.DatabaseObjectMetadataServiceImpl.ObjectQuery;
import com.magicsqlai.vo.DbObjectInfoVO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * P1-D 9.1：Oracle Package 成员与重载。
 * <p>
 * 查询构造与行合并都是纯函数，无需真库即可验证重载身份不混淆。
 */
class DatabaseObjectPackageMemberTest {

    private static Map<String, Object> memberRow(String pkg, String routine, String owner,
                                                 Object subprogramId, Object overload) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("PACKAGE_NAME", pkg);
        row.put("ROUTINE_NAME", routine);
        row.put("OWNER", owner);
        row.put("SUBPROGRAM_ID", subprogramId);
        row.put("OVERLOAD", overload);
        return row;
    }

    private static Map<String, Object> argRow(String routine, Object subprogramId, Object overload,
                                              Object position, String argName, String dataType, String inOut) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("ROUTINE_NAME", routine);
        row.put("SUBPROGRAM_ID", subprogramId);
        row.put("OVERLOAD", overload);
        row.put("POSITION", position);
        row.put("ARGUMENT_NAME", argName);
        row.put("DATA_TYPE", dataType);
        row.put("IN_OUT", inOut);
        return row;
    }

    @Nested
    @DisplayName("查询构造")
    class Queries {

        @Test
        @DisplayName("成员查询限定 OWNER + OBJECT_NAME，排除 Package 自身伪行")
        void memberQueryIsBoundAndFiltersPackageRow() {
            ObjectQuery query = DatabaseObjectMetadataServiceImpl.oraclePackageMemberQuery("HR", "ORDER_PKG");

            assertThat(query.sql()).contains("FROM ALL_PROCEDURES");
            assertThat(query.sql()).contains("WHERE OWNER = ? AND OBJECT_NAME = ?");
            assertThat(query.sql()).contains("PROCEDURE_NAME IS NOT NULL");
            assertThat(query.sql()).contains("SUBPROGRAM_ID > 0");
            assertThat(query.sql()).contains("ORDER BY SUBPROGRAM_ID");
            assertThat(query.args()).containsExactly("HR", "ORDER_PKG");
        }

        @Test
        @DisplayName("成员查询不拼接标识符，owner 与包名全部走绑定参数")
        void memberQueryNeverConcatenatesIdentifiers() {
            ObjectQuery query = DatabaseObjectMetadataServiceImpl
                    .oraclePackageMemberQuery("HR' OR 1=1--", "PKG'; DROP TABLE T--");

            assertThat(query.sql()).doesNotContain("OR 1=1");
            assertThat(query.sql()).doesNotContain("DROP TABLE");
            assertThat(query.args()).containsExactly("HR' OR 1=1--", "PKG'; DROP TABLE T--");
        }

        @Test
        @DisplayName("参数查询按 OWNER + PACKAGE_NAME 一次取整包，只取顶层参数")
        void argumentQueryIsBoundedAndTopLevelOnly() {
            ObjectQuery query = DatabaseObjectMetadataServiceImpl.oraclePackageArgumentQuery("HR", "ORDER_PKG");

            assertThat(query.sql()).contains("FROM ALL_ARGUMENTS");
            assertThat(query.sql()).contains("WHERE OWNER = ? AND PACKAGE_NAME = ?");
            assertThat(query.sql()).contains("DATA_LEVEL = 0");
            assertThat(query.sql()).contains("ORDER BY SUBPROGRAM_ID, POSITION");
            assertThat(query.args()).containsExactly("HR", "ORDER_PKG");
        }
    }

    @Nested
    @DisplayName("成员合并与重载身份")
    class Merge {

        @Test
        @DisplayName("同名重载按 SUBPROGRAM_ID 区分，参数不跨重载混合")
        void overloadsDoNotShareParameters() {
            List<Map<String, Object>> members = List.of(
                    memberRow("ORDER_PKG", "CREATE_ORDER", "HR", 2, "1"),
                    memberRow("ORDER_PKG", "CREATE_ORDER", "HR", 3, "2"));
            List<Map<String, Object>> args = List.of(
                    argRow("CREATE_ORDER", 2, "1", 1, "P_ID", "NUMBER", "IN"),
                    argRow("CREATE_ORDER", 2, "1", 2, "P_NAME", "VARCHAR2", "IN"),
                    argRow("CREATE_ORDER", 3, "2", 1, "P_ID", "NUMBER", "IN"));

            List<DbObjectInfoVO> result = DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("HR", "ORDER_PKG", members, args);

            assertThat(result).hasSize(2);
            assertThat(result.get(0).getSubprogramId()).isEqualTo(2);
            assertThat(result.get(0).getOverload()).isEqualTo("1");
            assertThat(result.get(0).getSignature()).isEqualTo("(NUMBER, VARCHAR2)");
            assertThat(result.get(1).getSubprogramId()).isEqualTo(3);
            assertThat(result.get(1).getOverload()).isEqualTo("2");
            assertThat(result.get(1).getSignature()).isEqualTo("(NUMBER)");
        }

        @Test
        @DisplayName("POSITION=0 的返回值行判定为 function，并带 RETURN 类型")
        void positionZeroMeansFunction() {
            List<Map<String, Object>> members = List.of(memberRow("ORDER_PKG", "GET_TOTAL", "HR", 4, null));
            List<Map<String, Object>> args = List.of(
                    argRow("GET_TOTAL", 4, null, 0, null, "NUMBER", "OUT"),
                    argRow("GET_TOTAL", 4, null, 1, "P_ID", "NUMBER", "IN"));

            List<DbObjectInfoVO> result = DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("HR", "ORDER_PKG", members, args);

            assertThat(result).singleElement().satisfies(vo -> {
                assertThat(vo.getObjectType()).isEqualTo("function");
                assertThat(vo.getSignature()).isEqualTo("(NUMBER) RETURN NUMBER");
                assertThat(vo.getName()).isEqualTo("GET_TOTAL");
                assertThat(vo.getPackageName()).isEqualTo("ORDER_PKG");
                assertThat(vo.getSchemaName()).isEqualTo("HR");
            });
        }

        @Test
        @DisplayName("无返回值行判定为 procedure")
        void noPositionZeroMeansProcedure() {
            List<Map<String, Object>> members = List.of(memberRow("ORDER_PKG", "DO_IT", "HR", 5, null));
            List<Map<String, Object>> args = List.of(argRow("DO_IT", 5, null, 1, "P_X", "NUMBER", "IN"));

            List<DbObjectInfoVO> result = DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("HR", "ORDER_PKG", members, args);

            assertThat(result).singleElement().satisfies(vo -> {
                assertThat(vo.getObjectType()).isEqualTo("procedure");
                assertThat(vo.getSignature()).isEqualTo("(NUMBER)");
            });
        }

        @Test
        @DisplayName("无参成员签名为空括号，不是 null")
        void noArgsMemberHasEmptyParens() {
            List<Map<String, Object>> members = List.of(memberRow("ORDER_PKG", "RESET", "HR", 6, null));

            List<DbObjectInfoVO> result = DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("HR", "ORDER_PKG", members, List.of());

            assertThat(result).singleElement().satisfies(vo -> {
                assertThat(vo.getSignature()).isEqualTo("()");
                assertThat(vo.getObjectType()).isEqualTo("procedure");
            });
        }

        @Test
        @DisplayName("同一 SUBPROGRAM_ID 但 OVERLOAD 不同时仍视为不同成员")
        void overloadAloneDistinguishesMembers() {
            List<Map<String, Object>> members = List.of(
                    memberRow("PKG", "F", "HR", 7, "1"),
                    memberRow("PKG", "F", "HR", 7, "2"));
            List<Map<String, Object>> args = List.of(
                    argRow("F", 7, "1", 1, "A", "NUMBER", "IN"),
                    argRow("F", 7, "2", 1, "A", "DATE", "IN"));

            List<DbObjectInfoVO> result = DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("HR", "PKG", members, args);

            assertThat(result).extracting(DbObjectInfoVO::getSignature)
                    .containsExactly("(NUMBER)", "(DATE)");
        }

        @Test
        @DisplayName("类型缺失用 ? 占位，不猜类型")
        void missingTypeIsPlaceholderNotGuessed() {
            List<Map<String, Object>> members = List.of(memberRow("PKG", "P", "HR", 8, null));
            List<Map<String, Object>> args = new ArrayList<>();
            args.add(argRow("P", 8, null, 1, "A", null, "IN"));

            List<DbObjectInfoVO> result = DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("HR", "PKG", members, args);

            assertThat(result).singleElement()
                    .extracting(DbObjectInfoVO::getSignature).isEqualTo("(?)");
        }

        @Test
        @DisplayName("成员行为空时返回空列表，不抛异常")
        void emptyMembersReturnEmptyList() {
            assertThat(DatabaseObjectMetadataServiceImpl.mergePackageMembers("HR", "PKG", List.of(), List.of()))
                    .isEmpty();
            assertThat(DatabaseObjectMetadataServiceImpl.mergePackageMembers("HR", "PKG", null, null))
                    .isEmpty();
        }

        @Test
        @DisplayName("Package 成员源码不单独可编辑，editable=false")
        void membersAreNotIndividuallyEditable() {
            List<Map<String, Object>> members = List.of(memberRow("PKG", "P", "HR", 9, null));

            assertThat(DatabaseObjectMetadataServiceImpl.mergePackageMembers("HR", "PKG", members, List.of()))
                    .singleElement()
                    .extracting(DbObjectInfoVO::getEditable).isEqualTo(Boolean.FALSE);
        }

        @Test
        @DisplayName("行内 OWNER / PACKAGE_NAME 优先于入参兜底")
        void rowValuesWinOverFallback() {
            List<Map<String, Object>> members = List.of(memberRow("REAL_PKG", "P", "REAL_OWNER", 10, null));

            assertThat(DatabaseObjectMetadataServiceImpl
                    .mergePackageMembers("FALLBACK_OWNER", "FALLBACK_PKG", members, List.of()))
                    .singleElement().satisfies(vo -> {
                        assertThat(vo.getSchemaName()).isEqualTo("REAL_OWNER");
                        assertThat(vo.getPackageName()).isEqualTo("REAL_PKG");
                    });
        }

        @Test
        @DisplayName("SUBPROGRAM_ID 为 BigDecimal 时也能正确分组")
        void bigDecimalSubprogramIdGroupsCorrectly() {
            List<Map<String, Object>> members = List.of(
                    memberRow("PKG", "P", "HR", new java.math.BigDecimal("11"), null));
            List<Map<String, Object>> args = List.of(
                    argRow("P", new java.math.BigDecimal("11"), null,
                            new java.math.BigDecimal("1"), "A", "NUMBER", "IN"));

            assertThat(DatabaseObjectMetadataServiceImpl.mergePackageMembers("HR", "PKG", members, args))
                    .singleElement().satisfies(vo -> {
                        assertThat(vo.getSubprogramId()).isEqualTo(11);
                        assertThat(vo.getSignature()).isEqualTo("(NUMBER)");
                    });
        }
    }
}
