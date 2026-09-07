package com.magicsqlai.common;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SqlDialectHelperPostgresDefaultTest {

    @Test
    void postgresDefaultsRemainCompleteSqlExpressions() {
        assertThat(SqlDialectHelper.defaultValueSql(" 'pending'::text ", "POSTGRESQL"))
                .isEqualTo("'pending'::text");
        assertThat(SqlDialectHelper.defaultValueSql("nextval('orders_id_seq'::regclass)", "POSTGRESQL"))
                .isEqualTo("nextval('orders_id_seq'::regclass)");
        assertThat(SqlDialectHelper.defaultValueSql("clock_timestamp()", "POSTGRESQL"))
                .isEqualTo("clock_timestamp()");
        assertThat(SqlDialectHelper.defaultValueSql("ARRAY['new'::text, 'paid'::text]", "POSTGRESQL"))
                .isEqualTo("ARRAY['new'::text, 'paid'::text]");
    }

    @Test
    void nonPostgresDefaultQuotingBehaviorIsUnchanged() {
        assertThat(SqlDialectHelper.defaultValueSql("pending", "MYSQL")).isEqualTo("'pending'");
        assertThat(SqlDialectHelper.defaultValueSql("42", "MYSQL")).isEqualTo("42");
        assertThat(SqlDialectHelper.defaultValueSql("CURRENT_TIMESTAMP", "MYSQL"))
                .isEqualTo("CURRENT_TIMESTAMP");
        assertThat(SqlDialectHelper.defaultValueSql("pending", null)).isEqualTo("'pending'");
    }
}
