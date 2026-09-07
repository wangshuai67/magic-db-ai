package com.magicsqlai.service.impl;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.magicsqlai.vo.TableVO;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.slf4j.LoggerFactory;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetadataServicePostgresCatalogTest {

    private final MetadataServiceImpl service = new MetadataServiceImpl(null, null);

    @Test
    void checkConstraintsUseSchemaScopedCatalogJoinsAndPreserveExpression() throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("conname")).thenReturn("ck_Order Items_status");
        when(resultSet.getString("expression")).thenReturn("((status = ANY (ARRAY['pending'::text, 'paid'::text])))");

        List<TableVO.CheckConstraintVO> checks = service.fetchCheckConstraints(
                connection, "Schema \"A", "Order Items", "POSTGRESQL");

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(connection).prepareStatement(sql.capture());
        assertThat(sql.getValue())
                .contains("FROM pg_catalog.pg_constraint con")
                .contains("JOIN pg_catalog.pg_class cls")
                .contains("JOIN pg_catalog.pg_namespace ns")
                .contains("ns.nspname = ?")
                .contains("cls.relname = ?")
                .doesNotContain("regclass");
        verify(statement).setString(1, "Schema \"A");
        verify(statement).setString(2, "Order Items");
        assertThat(checks).hasSize(1);
        assertThat(checks.get(0).getConstraintName()).isEqualTo("ck_Order Items_status");
        assertThat(checks.get(0).getCheckClause())
                .isEqualTo("((status = ANY (ARRAY['pending'::text, 'paid'::text])))");
        assertThat(checks.get(0).getEnforced()).isTrue();
    }

    @Test
    void indexCatalogEnrichesExistingIndexAndRecoversExpressionIndex() throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, false);
        when(resultSet.getString("index_name")).thenReturn("ix_status", "ix_lower_active");
        when(resultSet.getBoolean("is_unique")).thenReturn(false, true);
        when(resultSet.getBoolean("is_primary")).thenReturn(false, false);
        when(resultSet.getString("raw_definition")).thenReturn(
                "CREATE INDEX ix_status ON \"Schema A\".orders USING btree (status)",
                "CREATE UNIQUE INDEX ix_lower_active ON \"Schema A\".orders USING btree (lower(status)) WHERE (active = true)");
        when(resultSet.getString("expression")).thenReturn(null, "lower(status)");
        when(resultSet.getString("predicate")).thenReturn(null, "(active = true)");

        TableVO.IndexVO jdbcIndex = new TableVO.IndexVO();
        jdbcIndex.setIndexName("ix_status");
        jdbcIndex.setColumnNames(List.of("status"));
        List<TableVO.IndexVO> indices = new ArrayList<>(List.of(jdbcIndex));

        service.enrichPostgresIndexes(connection, "Schema A", "orders", indices, Set.of());

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(connection).prepareStatement(sql.capture());
        assertThat(sql.getValue())
                .contains("pg_catalog.pg_get_indexdef")
                .contains("pg_catalog.pg_get_expr(ix.indexprs")
                .contains("pg_catalog.pg_get_expr(ix.indpred")
                .contains("ns.nspname = ?")
                .contains("tbl.relname = ?");
        verify(statement).setString(1, "Schema A");
        verify(statement).setString(2, "orders");

        assertThat(indices).hasSize(2);
        assertThat(indices.get(0).getRawDefinition()).contains("USING btree (status)");
        TableVO.IndexVO recovered = indices.get(1);
        assertThat(recovered.getIndexName()).isEqualTo("ix_lower_active");
        assertThat(recovered.getUnique()).isTrue();
        assertThat(recovered.getPrimaryKey()).isFalse();
        assertThat(recovered.getExpression()).isEqualTo("lower(status)");
        assertThat(recovered.getPredicate()).isEqualTo("(active = true)");
        assertThat(recovered.getRawDefinition()).contains("WHERE (active = true)");
    }

    @Test
    void viewCatalogIncludesRegularAndMaterializedViewsInOneSchema() throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, true, false);
        when(resultSet.getString("name")).thenReturn("child_detail_v", "child_summary_mv");

        List<String> views = service.readPostgresViewNames(connection, "audit_schema");

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(connection).prepareStatement(sql.capture());
        assertThat(sql.getValue())
                .contains("FROM pg_catalog.pg_views")
                .contains("FROM pg_catalog.pg_matviews")
                .contains("UNION")
                .contains("ORDER BY name");
        verify(statement).setString(1, "audit_schema");
        verify(statement).setString(2, "audit_schema");
        assertThat(views).containsExactly("child_detail_v", "child_summary_mv");
    }

    @Test
    void triggerCatalogUsesSchemaAndCharacterEnabledState() throws Exception {
        Connection connection = mock(Connection.class);
        PreparedStatement statement = mock(PreparedStatement.class);
        ResultSet resultSet = mock(ResultSet.class);
        when(connection.prepareStatement(anyString())).thenReturn(statement);
        when(statement.executeQuery()).thenReturn(resultSet);
        when(resultSet.next()).thenReturn(true, false);
        when(resultSet.getString("tgname")).thenReturn("trg_child_touch");
        when(resultSet.getString("def")).thenReturn(
                "CREATE TRIGGER trg_child_touch BEFORE UPDATE ON child_record FOR EACH ROW EXECUTE FUNCTION touch_child()");
        when(resultSet.getBoolean("disabled")).thenReturn(false);

        List<TableVO.TriggerVO> triggers = service.fetchTriggers(
                connection, "audit_schema", "child_record", "POSTGRESQL", null);

        ArgumentCaptor<String> sql = ArgumentCaptor.forClass(String.class);
        verify(connection).prepareStatement(sql.capture());
        assertThat(sql.getValue())
                .contains("pg_catalog.pg_get_triggerdef")
                .contains("JOIN pg_catalog.pg_namespace")
                .contains("n.nspname = ?")
                .contains("c.relname = ?")
                .contains("t.tgenabled = 'D'")
                .doesNotContain("NOT t.tgenabled");
        verify(statement).setString(1, "audit_schema");
        verify(statement).setString(2, "child_record");
        assertThat(triggers).hasSize(1);
        assertThat(triggers.get(0).getTriggerName()).isEqualTo("trg_child_touch");
        assertThat(triggers.get(0).getTiming()).isEqualTo("BEFORE");
        assertThat(triggers.get(0).getEvent()).isEqualTo("UPDATE");
        assertThat(triggers.get(0).getStatus()).isEqualTo("ENABLED");
    }

    @Test
    void metadataWarningOmitsExceptionMessageAndNormalizesIdentifiers() {
        Logger logger = (Logger) LoggerFactory.getLogger(MetadataServiceImpl.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        try {
            service.logMetadataWarning("CHECK constraint metadata", 17L,
                    "audit\nprivate", "orders\t2026",
                    new SQLException("jdbc:postgresql://host/db?password=secret", "42P01"));
        } finally {
            logger.detachAppender(appender);
            appender.stop();
        }

        assertThat(appender.list).hasSize(1);
        String message = appender.list.get(0).getFormattedMessage();
        assertThat(message)
                .contains("CHECK constraint metadata")
                .contains("dataSourceId=17")
                .contains("schema=audit private")
                .contains("table=orders 2026")
                .contains("errorType=SQLException")
                .contains("sqlState=42P01")
                .doesNotContain("password=secret")
                .doesNotContain("jdbc:postgresql")
                .doesNotContain("\n")
                .doesNotContain("\t");
    }
}
