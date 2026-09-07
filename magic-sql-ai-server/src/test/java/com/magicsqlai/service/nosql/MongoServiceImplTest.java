package com.magicsqlai.service.nosql;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.mapper.DataSourceMapper;
import com.magicsqlai.service.DataSourcePasswordCrypto;
import com.magicsqlai.service.NativeDataSourceResolver;
import org.bson.BsonInt64;
import org.bson.BsonString;
import org.bson.Document;
import org.bson.conversions.Bson;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MongoServiceImplTest {

    private final NativeDataSourceResolver dataSourceResolver = mock(NativeDataSourceResolver.class);
    private final MongoServiceImpl service = new MongoServiceImpl(null, dataSourceResolver, null);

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

    @Test
    void preprocessMongoScript_convertsIsoDateWithoutIllegalGroupReference() {
        assertEquals("{\"$date\":\"2026-08-24T00:00:00Z\"}",
                MongoServiceImpl.preprocessMongoScript("ISODate(\"2026-08-24T00:00:00Z\")"));
        assertEquals("{\"$date\":\"2026-08-24T00:00:00Z\"}",
                MongoServiceImpl.preprocessMongoScript("new Date(\"2026-08-24T00:00:00Z\")"));
    }

    @Test
    void preprocessMongoScript_convertsObjectId() {
        assertEquals("{\"$oid\":\"64b7f2a5c1a2b3c4d5e6f708\"}",
                MongoServiceImpl.preprocessMongoScript("ObjectId(\"64b7f2a5c1a2b3c4d5e6f708\")"));
    }

    @Test
    void preprocessMongoScript_convertsNumberTypesAndRepeatedMacros() {
        String result = MongoServiceImpl.preprocessMongoScript(
                "{large: NumberLong(\"9223372036854775807\"), small: NumberInt(\"42\"),"
                        + " repeated: NumberLong(\"7\")}");

        assertEquals("{\"large\": {\"$numberLong\":\"9223372036854775807\"},"
                + " \"small\": {\"$numberInt\":\"42\"}, \"repeated\": {\"$numberLong\":\"7\"}}", result);
        Document parsed = assertDoesNotThrow(() -> Document.parse(result));
        assertEquals(Long.MAX_VALUE, parsed.getLong("large"));
        assertEquals(42, parsed.getInteger("small"));
        assertEquals(7L, parsed.getLong("repeated"));
    }

    @Test
    void preprocessMongoScript_preservesNullAndBlankInputExactly() {
        assertNull(MongoServiceImpl.preprocessMongoScript(null));
        assertEquals("", MongoServiceImpl.preprocessMongoScript(""));
        assertEquals(" \t\r\n", MongoServiceImpl.preprocessMongoScript(" \t\r\n"));
    }

    @Test
    void preprocessMongoScript_convertsNumberDecimal() {
        assertEquals("{\"$numberDecimal\":\"3.14\"}",
                MongoServiceImpl.preprocessMongoScript("NumberDecimal(\"3.14\")"));
    }

    @Test
    void preprocessMongoScript_convertsCombinedFilterToParseableDocument() {
        String result = MongoServiceImpl.preprocessMongoScript(
                "{createdAt: ISODate(\"2026-08-24T00:00:00Z\"), price: NumberDecimal(\"3.14\"),"
                        + " _id: ObjectId(\"64b7f2a5c1a2b3c4d5e6f708\")}");
        Document parsed = assertDoesNotThrow(() -> Document.parse(result));
        assertEquals(java.util.Date.from(java.time.Instant.parse("2026-08-24T00:00:00Z")),
                parsed.get("createdAt"));
        assertEquals("3.14", ((org.bson.types.Decimal128) parsed.get("price")).bigDecimalValue().toPlainString());
        assertEquals(new org.bson.types.ObjectId("64b7f2a5c1a2b3c4d5e6f708"), parsed.get("_id"));
    }

    @Test
    void preprocessMongoScript_onlyConvertsMacrosInExecutableExpressions() {
        String input = "{actual: ObjectId(\"64b7f2a5c1a2b3c4d5e6f708\"), "
                + "doubleText: \"ISODate(\\\"2026-08-24T00:00:00Z\\\")\", "
                + "singleText: 'NumberLong(\"7\")', member: helper.NumberInt(\"42\"), "
                + "identifier: myNumberDecimal(\"3.14\")} "
                + "// new Date(\"2026-08-24T00:00:00Z\")\n"
                + "/* {commented: ObjectId(\"64b7f2a5c1a2b3c4d5e6f708\")} */";

        String result = MongoServiceImpl.preprocessMongoScript(input);

        assertTrue(result.contains("\"actual\": {\"$oid\":\"64b7f2a5c1a2b3c4d5e6f708\"}"));
        assertTrue(result.contains("\"ISODate(\\\"2026-08-24T00:00:00Z\\\")\""));
        assertTrue(result.contains("'NumberLong(\"7\")'"));
        assertTrue(result.contains("helper.NumberInt(\"42\")"));
        assertTrue(result.contains("myNumberDecimal(\"3.14\")"));
        assertTrue(result.contains("// new Date(\"2026-08-24T00:00:00Z\")"));
        assertTrue(result.contains("/* {commented: ObjectId(\"64b7f2a5c1a2b3c4d5e6f708\")} */"));
        assertEquals(1, countOccurrences(result, "$oid"));
    }

    @Test
    void preprocessMongoScript_convertsEverySupportedStandaloneMacroWithWhitespace() {
        String result = MongoServiceImpl.preprocessMongoScript(
                "[ ObjectId ( \"64b7f2a5c1a2b3c4d5e6f708\" ), ISODate ( \"2026-08-24T00:00:00Z\" ),"
                        + " new\tDate ( \"2026-08-24T00:00:00Z\" ), NumberLong ( \"7\" ),"
                        + " NumberInt ( \"42\" ), NumberDecimal ( \"3.14\" ) ]");

        assertEquals(1, countOccurrences(result, "$oid"));
        assertEquals(2, countOccurrences(result, "$date"));
        assertEquals(1, countOccurrences(result, "$numberLong"));
        assertEquals(1, countOccurrences(result, "$numberInt"));
        assertEquals(1, countOccurrences(result, "$numberDecimal"));
        assertDoesNotThrow(() -> Document.parse("{\"values\":" + result + "}"));
    }

    @Test
    void preprocessMongoScript_preservesQuotedTextAndCommentsExactly() {
        List.of(
                "\"ObjectId(\\\"64b7f2a5c1a2b3c4d5e6f708\\\")\"",
                "'ISODate(\"2026-08-24T00:00:00Z\")'",
                "// NumberLong(\"7\")\n",
                "/* NumberInt(\"42\") and NumberDecimal(\"3.14\") and new Date(\"x\") */"
        ).forEach(input -> assertEquals(input, MongoServiceImpl.preprocessMongoScript(input), input));
    }

    private int countOccurrences(String value, String expected) {
        return (value.length() - value.replace(expected, "").length()) / expected.length();
    }

    @Test
    void savedConfigurationAcceptsMongoNativeType() {
        DataSourcePasswordCrypto crypto = passwordCrypto();
        DataSource stored = storedDataSource(7L, "MONGODB_NATIVE");
        stored.setPassword(crypto.encryptIfPresent("mongo-secret"));
        MongoServiceImpl savedService = serviceWithSavedDataSource(stored, crypto);

        DataSource resolved = ReflectionTestUtils.invokeMethod(savedService, "getConfig", 7L);

        assertNotSame(stored, resolved);
        assertEquals("MONGODB_NATIVE", resolved.getDbType());
        assertEquals("mongo-secret", resolved.getPassword());
        assertNotEquals(stored.getPassword(), resolved.getPassword());
    }

    @Test
    void savedConfigurationAcceptsHistoricalMongoAlias() {
        DataSourcePasswordCrypto crypto = passwordCrypto();
        DataSource stored = storedDataSource(8L, "MONGODB");
        stored.setPassword(crypto.encryptIfPresent("mongo-secret"));
        MongoServiceImpl savedService = serviceWithSavedDataSource(stored, crypto);

        DataSource resolved = ReflectionTestUtils.invokeMethod(savedService, "getConfig", 8L);

        assertNotSame(stored, resolved);
        assertEquals("MONGODB", resolved.getDbType());
        assertEquals("mongo-secret", resolved.getPassword());
    }

    private MongoServiceImpl serviceWithSavedDataSource(DataSource stored, DataSourcePasswordCrypto crypto) {
        DataSourceMapper mapper = mock(DataSourceMapper.class);
        when(mapper.selectById(stored.getId())).thenReturn(stored);
        NativeDataSourceResolver resolver = new NativeDataSourceResolver(mapper, crypto, new ObjectMapper());
        return new MongoServiceImpl(null, resolver, crypto);
    }

    private DataSourcePasswordCrypto passwordCrypto() {
        DataSourcePasswordCrypto crypto = new DataSourcePasswordCrypto("mongo-service-test-secret");
        ReflectionTestUtils.invokeMethod(crypto, "init");
        return crypto;
    }

    private DataSource storedDataSource(Long id, String dbType) {
        DataSource stored = new DataSource();
        stored.setId(id);
        stored.setDbType(dbType);
        stored.setDeleted(0);
        return stored;
    }
}
