package com.magicsqlai.service;

import com.magicsqlai.dto.ResultQueryDTO;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class P1ResultQueryCompilerDialectTest {

    private final ResultQueryCompiler compiler = new ResultQueryCompiler();

    @Test
    void questDbUsesAbsoluteUpperBoundParameters() {
        ResultQueryCompiler.CompileResult result = compiler.compile(query(20, 10), "QUESTDB", false);

        assertTrue(result.pageSql().endsWith("LIMIT ?,?"));
        assertEquals(List.of(20, 30L), result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
    }

    @Test
    void manticoreUsesOffsetCountParameters() {
        ResultQueryCompiler.CompileResult result = compiler.compile(query(20, 10), "MANTICORE", false);

        assertTrue(result.pageSql().endsWith("LIMIT ?, ?"));
        assertEquals(List.of(20, 10), result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
    }

    @Test
    void sparkPlacesLimitBeforeOffset() {
        ResultQueryCompiler.CompileResult result = compiler.compile(query(20, 10), "SPARK", false);

        assertTrue(result.pageSql().endsWith("LIMIT ? OFFSET ?"));
        assertEquals(List.of(10, 20), result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
    }

    @Test
    void trinoPlacesOffsetBeforeLimit() {
        ResultQueryCompiler.CompileResult result = compiler.compile(query(20, 10), "TRINO", false);

        assertTrue(result.pageSql().endsWith("OFFSET ? ROWS LIMIT ?"));
        assertEquals(List.of(20, 10), result.parameters().stream().map(ResultQueryCompiler.BoundParameter::value).toList());
    }

    private static ResultQueryDTO query(int offset, int limit) {
        ResultQueryDTO dto = new ResultQueryDTO();
        dto.setBaseSql("SELECT id FROM events");
        dto.setColumns(List.of("id"));
        dto.setFilters(List.of());
        dto.setSorts(List.of());
        dto.setOffset(offset);
        dto.setLimit(limit);
        return dto;
    }
}
