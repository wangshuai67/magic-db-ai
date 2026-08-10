package com.magicsqlai.service.nosql;

import org.bson.BsonInt64;
import org.bson.BsonString;
import org.bson.Document;
import org.bson.conversions.Bson;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class MongoServiceImplTest {

    private final MongoServiceImpl service = new MongoServiceImpl(null, null, null);

    @Test
    void pipelineHasWriteStage_detectsOutAndMerge() {
        assertFalse(invokePipelineHasWriteStage(List.of(new Document("$match", new Document("active", true)))));
        assertTrue(invokePipelineHasWriteStage(List.of(new Document("$out", "archive"))));
        assertTrue(invokePipelineHasWriteStage(List.of(new Document("$merge", new Document("into", "archive")))));
    }

    @Test
    void bsonValueToPlain_supportsCustomStringAndNumericIds() {
        assertEquals("custom-id", ReflectionTestUtils.invokeMethod(
                service, "bsonValueToPlain", new BsonString("custom-id")));
        Object numericId = ReflectionTestUtils.invokeMethod(
                service, "bsonValueToPlain", new BsonInt64(42L));
        assertInstanceOf(Long.class, numericId);
        assertEquals(42L, ((Long) numericId).longValue());
        assertNull(ReflectionTestUtils.invokeMethod(service, "bsonValueToPlain", (Object) null));
    }

    private boolean invokePipelineHasWriteStage(List<? extends Bson> pipeline) {
        Boolean result = ReflectionTestUtils.invokeMethod(service, "pipelineHasWriteStage", pipeline);
        return Boolean.TRUE.equals(result);
    }
}
