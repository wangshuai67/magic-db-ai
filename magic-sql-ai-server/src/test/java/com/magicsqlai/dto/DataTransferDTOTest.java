package com.magicsqlai.dto;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class DataTransferDTOTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void schemaFields_areSerializedAndDeserializedWithoutChangingLegacyFields() throws Exception {
        DataTransferDTO dto = new DataTransferDTO();
        dto.setSourceDataSourceId(1L);
        dto.setSourceDatabaseName("source_db");
        dto.setSourceSchemaName("source_schema");
        dto.setTargetDataSourceId(2L);
        dto.setTargetDatabaseName("target_db");
        dto.setTargetSchemaName("target_schema");

        JsonNode json = mapper.readTree(mapper.writeValueAsString(dto));
        assertEquals("source_schema", json.get("sourceSchemaName").asText());
        assertEquals("target_schema", json.get("targetSchemaName").asText());
        assertEquals("source_db", json.get("sourceDatabaseName").asText());
        assertEquals("target_db", json.get("targetDatabaseName").asText());

        DataTransferDTO roundTrip = mapper.treeToValue(json, DataTransferDTO.class);
        assertEquals("source_schema", roundTrip.getSourceSchemaName());
        assertEquals("target_schema", roundTrip.getTargetSchemaName());
    }

    @Test
    void legacyJson_withoutSchemaFields_remainsReadable() throws Exception {
        DataTransferDTO dto = mapper.readValue("""
                {"sourceDataSourceId":1,"sourceDatabaseName":"source_db",
                 "targetDataSourceId":2,"targetDatabaseName":"target_db","tables":[]}
                """, DataTransferDTO.class);

        assertEquals("source_db", dto.getSourceDatabaseName());
        assertEquals("target_db", dto.getTargetDatabaseName());
        assertNull(dto.getSourceSchemaName());
        assertNull(dto.getTargetSchemaName());
    }
}
