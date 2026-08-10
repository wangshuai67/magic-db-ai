package com.magicsqlai.utils;

import com.magicsqlai.dto.AiContextSnapshot;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class AiContextTrimUtilsTest {

    @Test
    void trimSampleRowsLimitsRowsAndTruncatesStrings() {
        List<Map<String, Object>> rows = List.of(
                Map.of("id", 1, "name", "abcdefghijk"),
                Map.of("id", 2, "name", "short")
        );

        List<Map<String, Object>> trimmed = AiContextTrimUtils.trimSampleRows(rows, 1, 5);

        assertEquals(1, trimmed.size());
        assertEquals(1, trimmed.get(0).get("id"));
        assertEquals("abcde...", trimmed.get(0).get("name"));
    }

    @Test
    void applyStructureOnlyKeepsFieldsAndClearsRows() {
        AiContextSnapshot snapshot = new AiContextSnapshot();
        snapshot.setExecutedSql("select * from users");
        snapshot.setRowCount(2);
        snapshot.setSampleRows(List.of(Map.of("id", 1)));

        AiContextSnapshot result = AiContextTrimUtils.applyStructureOnly(snapshot);

        assertSame(snapshot, result);
        assertEquals("select * from users", result.getExecutedSql());
        assertEquals(2, result.getRowCount());
        assertEquals(AiContextSnapshot.ContextMode.STRUCTURE_ONLY, result.getContextMode());
        assertNull(result.getSampleRows());
    }
}
