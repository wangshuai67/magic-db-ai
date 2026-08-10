package com.magicsqlai.config;

import org.junit.jupiter.api.Test;

import java.nio.file.Path;
import java.nio.file.Paths;

import static org.assertj.core.api.Assertions.assertThat;

class SchemaBootstrapMarkerTest {

    @Test
    void resolvesDataDirFromH2FileUrl() {
        Path dir = SchemaBootstrapMarker.resolveDataDir(
                "jdbc:h2:file:./data/magic-sql-ai;MODE=MYSQL;DB_CLOSE_ON_EXIT=FALSE");
        assertThat(dir).isEqualTo(Paths.get("./data"));
    }

    @Test
    void resolvesDataDirWithoutOptions() {
        Path dir = SchemaBootstrapMarker.resolveDataDir("jdbc:h2:file:/opt/app/data/mydb");
        assertThat(dir).isEqualTo(Paths.get("/opt/app/data"));
    }

    @Test
    void fallsBackToDefaultForNonH2FileUrl() {
        assertThat(SchemaBootstrapMarker.resolveDataDir("jdbc:h2:mem:testdb"))
                .isEqualTo(Paths.get("./data"));
        assertThat(SchemaBootstrapMarker.resolveDataDir(null))
                .isEqualTo(Paths.get("./data"));
        assertThat(SchemaBootstrapMarker.resolveDataDir("jdbc:mysql://localhost/db"))
                .isEqualTo(Paths.get("./data"));
    }

    @Test
    void markerFileNameEncodesVersion() {
        assertThat(SchemaBootstrapMarker.markerFileName(3)).isEqualTo(".schema-init-v3.done");
        assertThat(SchemaBootstrapMarker.SCHEMA_VERSION).isEqualTo(2);
        assertThat(SchemaBootstrapMarker.markerFileName()).isEqualTo(".schema-init-v2.done");
    }

    @Test
    void resolvesH2DbFileFromFileUrl() {
        assertThat(SchemaBootstrapMarker.resolveH2DbFile(
                "jdbc:h2:file:./data/magic-sql-ai;MODE=MYSQL"))
                .isEqualTo(Paths.get("./data/magic-sql-ai.mv.db"));
    }

    @Test
    void resolveH2DbFileReturnsNullForNonH2File() {
        assertThat(SchemaBootstrapMarker.resolveH2DbFile("jdbc:h2:mem:testdb")).isNull();
        assertThat(SchemaBootstrapMarker.resolveH2DbFile("jdbc:mysql://localhost/db")).isNull();
        assertThat(SchemaBootstrapMarker.resolveH2DbFile(null)).isNull();
    }

    @Test
    void markerPathCombinesDataDirAndFileName() {
        Path p = SchemaBootstrapMarker.markerPath(
                "jdbc:h2:file:./data/magic-sql-ai;MODE=MYSQL");
        assertThat(p).isEqualTo(Paths.get("./data").resolve(SchemaBootstrapMarker.markerFileName()));
    }
}
