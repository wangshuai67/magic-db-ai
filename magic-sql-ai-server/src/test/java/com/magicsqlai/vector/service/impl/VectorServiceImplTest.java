package com.magicsqlai.vector.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.enums.DbTypeEnum;
import com.magicsqlai.vo.NoSqlResultVO;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

class VectorServiceImplTest {

    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void createsVendorBrowseRequests() {
        var qdrant = VectorServiceImpl.parseRestQuery("docs", DbTypeEnum.QDRANT);
        assertEquals("POST", qdrant.method());
        assertEquals("/collections/docs/points/scroll", qdrant.path());
        assertEquals(false, mapperBoolean(qdrant.body(), "with_vector"));

        var milvus = VectorServiceImpl.parseRestQuery("docs", DbTypeEnum.MILVUS);
        assertEquals("POST", milvus.method());
        assertEquals("/v2/vectordb/entities/query", milvus.path());
        assertEquals("default", mapperValue(milvus.body(), "dbName"));
        assertEquals("docs", mapperValue(milvus.body(), "collectionName"));

        var weaviate = VectorServiceImpl.parseRestQuery("my_collection", DbTypeEnum.WEAVIATE);
        assertEquals("GET", weaviate.method());
        assertEquals("/v1/objects?class=my_collection&limit=50&offset=0", weaviate.path());
        assertNull(weaviate.body());

        var chroma = VectorServiceImpl.parseRestQuery("docs/a", DbTypeEnum.CHROMA);
        assertEquals("/api/v2/tenants/default_tenant/databases/default_database/collections/docs%2Fa/get",
                chroma.path());
    }

    @Test
    void parsesCollectionsAndDimensionsForAllNewVendors() throws Exception {
        assertEquals(List.of("a", "b"), VectorServiceImpl.parseCollections(
                mapper.readTree("{\"code\":0,\"data\":[\"a\",{\"collectionName\":\"b\"}]}"),
                DbTypeEnum.MILVUS).stream().map(item -> item.getName()).toList());
        assertEquals(List.of("Article"), VectorServiceImpl.parseCollections(
                mapper.readTree("{\"classes\":[{\"class\":\"Article\"}]}"),
                DbTypeEnum.WEAVIATE).stream().map(item -> item.getName()).toList());
        var chroma = VectorServiceImpl.parseCollections(
                mapper.readTree("[{\"id\":\"1\",\"name\":\"docs\",\"dimension\":384}]"),
                DbTypeEnum.CHROMA).get(0);
        assertEquals("docs", chroma.getName());
        assertEquals(384, chroma.getDimension());

        assertEquals(768, VectorServiceImpl.extractDimension(mapper.readTree("""
                {"code":0,"data":{"fields":[{"type":"FloatVector","params":{"dim":768}}]}}
                """), DbTypeEnum.MILVUS, "docs"));
        assertEquals(3, VectorServiceImpl.extractDimension(mapper.readTree("""
                {"data":{"Get":{"Article":[{"_additional":{"vector":[0,0,0]}}]}}}
                """), DbTypeEnum.WEAVIATE, "Article"));
    }

    @Test
    void convertsChromaColumnarResponseToRows() throws Exception {
        NoSqlResultVO result = VectorServiceImpl.normalizeResponse(mapper.readTree("""
                {"ids":[["a","b"]],"documents":[["one","two"]],
                 "metadatas":[[{"kind":"x"},{"kind":"y"}]],"distances":[[0.1,0.2]]}
                """), DbTypeEnum.CHROMA, 4);

        assertEquals(List.of("id", "document", "kind", "distance"), result.getColumns());
        assertEquals(2, result.getRowCount());
        assertEquals("b", result.getData().get(1).get("id"));
        assertEquals(0.2, result.getData().get(1).get("distance"));
    }

    @Test
    void rejectsMilvusBusinessErrorEvenOnHttpSuccess() throws Exception {
        BusinessException error = assertThrows(BusinessException.class, () ->
                VectorServiceImpl.ensureBusinessSuccess(
                        mapper.readTree("{\"code\":1801,\"message\":\"database not found\"}"),
                        DbTypeEnum.MILVUS));
        assertEquals("Milvus 业务错误: database not found", error.getMessage());
    }

    private String mapperValue(String json, String key) {
        try {
            return mapper.readTree(json).path(key).asText();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private boolean mapperBoolean(String json, String key) {
        try {
            return mapper.readTree(json).path(key).asBoolean();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }
}
