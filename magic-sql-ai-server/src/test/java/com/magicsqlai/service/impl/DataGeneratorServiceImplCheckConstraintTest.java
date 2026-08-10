package com.magicsqlai.service.impl;

import com.magicsqlai.dto.DataGeneratorDTO;
import com.magicsqlai.service.MetadataService;
import com.magicsqlai.vo.TableVO;
import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class DataGeneratorServiceImplCheckConstraintTest {

    @Test
    void validateRules_postgresCheckAny_shouldForceDictionaryValues() throws Exception {
        MetadataService metadataService = mock(MetadataService.class);
        DataGeneratorServiceImpl service = new DataGeneratorServiceImpl(
            metadataService,
            null,
            null
        );

        DataGeneratorDTO dto = new DataGeneratorDTO();
        dto.setDataSourceId(7L);
        dto.setDatabaseName("postgres");
        dto.setSchemaName("public");
        dto.setTableName("tms_order");
        DataGeneratorDTO.ColumnRule statusRule = new DataGeneratorDTO.ColumnRule();
        statusRule.setColumnName("status");
        statusRule.setRuleType("RANDOM_NAME");
        statusRule.setNullable(true);
        statusRule.setParams(new HashMap<>());
        dto.setRules(List.of(statusRule));

        TableVO table = tableWithStatusCheck(
            "\"status\" = ANY (ARRAY['pending'::character varying, 'assigned'::character varying, 'in_transit'::character varying])"
        );
        when(metadataService.getTableDetail(7L, "postgres", "public", "tms_order")).thenReturn(table);

        List<DataGeneratorDTO.ColumnRule> rules = invokeValidateRules(service, dto);

        assertEquals(1, rules.size());
        assertEquals("DICTIONARY", rules.get(0).getRuleType());
        assertEquals("pending,assigned,in_transit", rules.get(0).getParams().get("values"));
    }

    @Test
    void validateRules_checkInWithInvalidDictionary_shouldReplaceDictionaryValues() throws Exception {
        MetadataService metadataService = mock(MetadataService.class);
        DataGeneratorServiceImpl service = new DataGeneratorServiceImpl(
            metadataService,
            null,
            null
        );

        DataGeneratorDTO dto = new DataGeneratorDTO();
        dto.setDataSourceId(7L);
        dto.setDatabaseName("postgres");
        dto.setSchemaName("public");
        dto.setTableName("tms_order");
        DataGeneratorDTO.ColumnRule statusRule = new DataGeneratorDTO.ColumnRule();
        statusRule.setColumnName("status");
        statusRule.setRuleType("DICTIONARY");
        statusRule.setNullable(true);
        statusRule.setParams(new HashMap<>(Map.of("values", "朱涛,王洋")));
        dto.setRules(List.of(statusRule));

        TableVO table = tableWithStatusCheck("status IN ('pending', 'assigned', 'delivered')");
        when(metadataService.getTableDetail(7L, "postgres", "public", "tms_order")).thenReturn(table);

        List<DataGeneratorDTO.ColumnRule> rules = invokeValidateRules(service, dto);

        assertEquals(1, rules.size());
        assertEquals("DICTIONARY", rules.get(0).getRuleType());
        assertEquals("pending,assigned,delivered", rules.get(0).getParams().get("values"));
    }

    @Test
    void validateRules_primarySequence_shouldStartAfterCurrentMax() throws Exception {
        MetadataService metadataService = mock(MetadataService.class);
        JdbcTemplate jdbc = mock(JdbcTemplate.class);
        DataGeneratorServiceImpl service = new DataGeneratorServiceImpl(
            metadataService,
            null,
            null
        );

        DataGeneratorDTO dto = new DataGeneratorDTO();
        dto.setDataSourceId(7L);
        dto.setDatabaseName("test_magic_db");
        dto.setTableName("users2");
        dto.setRowCount(10);
        DataGeneratorDTO.ColumnRule idRule = new DataGeneratorDTO.ColumnRule();
        idRule.setColumnName("id");
        idRule.setRuleType("SEQUENCE");
        idRule.setNullable(false);
        idRule.setParams(new HashMap<>(Map.of("start", "1")));
        dto.setRules(List.of(idRule));

        TableVO.ColumnVO id = new TableVO.ColumnVO();
        id.setColumnName("id");
        id.setDataType("INT");
        id.setNullable(false);
        id.setPrimaryKey(true);

        TableVO table = new TableVO();
        table.setTableName("users2");
        table.setColumns(List.of(id));
        table.setIndices(List.of());
        table.setCheckConstraints(List.of());
        when(metadataService.getTableDetail(7L, "test_magic_db", null, "users2")).thenReturn(table);
        when(jdbc.queryForObject("SELECT MAX(`id`) FROM `users2`", Object.class)).thenReturn(500L);

        List<DataGeneratorDTO.ColumnRule> rules = invokeValidateRules(service, dto, jdbc, "MYSQL");

        assertEquals(1, rules.size());
        assertEquals("SEQUENCE", rules.get(0).getRuleType());
        assertEquals("501", rules.get(0).getParams().get("start"));
    }

    @SuppressWarnings("unchecked")
    private List<DataGeneratorDTO.ColumnRule> invokeValidateRules(
        DataGeneratorServiceImpl service,
        DataGeneratorDTO dto
    ) throws Exception {
        return invokeValidateRules(service, dto, null, "MYSQL");
    }

    @SuppressWarnings("unchecked")
    private List<DataGeneratorDTO.ColumnRule> invokeValidateRules(
        DataGeneratorServiceImpl service,
        DataGeneratorDTO dto,
        JdbcTemplate jdbc,
        String dbType
    ) throws Exception {
        Method method = DataGeneratorServiceImpl.class.getDeclaredMethod(
            "validateRules",
            DataGeneratorDTO.class,
            JdbcTemplate.class,
            String.class
        );
        method.setAccessible(true);
        return (List<DataGeneratorDTO.ColumnRule>) method.invoke(service, dto, jdbc, dbType);
    }

    private TableVO tableWithStatusCheck(String checkClause) {
        TableVO.ColumnVO status = new TableVO.ColumnVO();
        status.setColumnName("status");
        status.setDataType("varchar");
        status.setNullable(true);

        TableVO.CheckConstraintVO check = new TableVO.CheckConstraintVO();
        check.setConstraintName("tms_order_status_check");
        check.setCheckClause(checkClause);
        check.setEnforced(true);

        TableVO table = new TableVO();
        table.setTableName("tms_order");
        table.setColumns(List.of(status));
        table.setIndices(List.of());
        table.setCheckConstraints(List.of(check));
        return table;
    }
}
