package com.magicsqlai.utils;

import com.magicsqlai.dto.AiContextSnapshot;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class AiContextTrimUtils {

    public static final int DEFAULT_MAX_SAMPLE_ROWS = 20;
    public static final int DEFAULT_MAX_FIELD_LENGTH = 128;

    private AiContextTrimUtils() {
    }

    public static List<Map<String, Object>> trimSampleRows(List<Map<String, Object>> sampleRows) {
        return trimSampleRows(sampleRows, DEFAULT_MAX_SAMPLE_ROWS, DEFAULT_MAX_FIELD_LENGTH);
    }

    public static List<Map<String, Object>> trimSampleRows(
            List<Map<String, Object>> sampleRows,
            int maxSampleRows,
            int maxFieldLength
    ) {
        if (sampleRows == null || sampleRows.isEmpty()) {
            return sampleRows;
        }

        int safeMaxRows = normalizeLimit(maxSampleRows, DEFAULT_MAX_SAMPLE_ROWS);
        int safeMaxFieldLength = normalizeLimit(maxFieldLength, DEFAULT_MAX_FIELD_LENGTH);
        List<Map<String, Object>> trimmedRows = new ArrayList<>();

        for (Map<String, Object> row : sampleRows.subList(0, Math.min(sampleRows.size(), safeMaxRows))) {
            Map<String, Object> nextRow = new LinkedHashMap<>();
            for (Map.Entry<String, Object> entry : row.entrySet()) {
                nextRow.put(entry.getKey(), truncateValue(entry.getValue(), safeMaxFieldLength));
            }
            trimmedRows.add(nextRow);
        }

        return trimmedRows;
    }

    public static AiContextSnapshot applyStructureOnly(AiContextSnapshot snapshot) {
        if (snapshot == null) {
            return null;
        }
        snapshot.setContextMode(AiContextSnapshot.ContextMode.STRUCTURE_ONLY);
        snapshot.setSampleRows(null);
        return snapshot;
    }

    public static Object truncateValue(Object value, int maxFieldLength) {
        if (!(value instanceof String text)) {
            return value;
        }
        int safeMaxFieldLength = normalizeLimit(maxFieldLength, DEFAULT_MAX_FIELD_LENGTH);
        if (text.length() <= safeMaxFieldLength) {
            return text;
        }
        return text.substring(0, safeMaxFieldLength) + "...";
    }

    private static int normalizeLimit(int value, int fallback) {
        return value < 0 ? fallback : value;
    }
}
