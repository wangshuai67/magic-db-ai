package com.magicsqlai.vector.service.impl;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.common.BusinessException;
import com.magicsqlai.vo.NoSqlResultVO;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Qdrant 向量服务纯单元测试：REST 语句解析、响应归一化、percent-encode、维度提取。
 * 不连真实 Qdrant。
 */
class QdrantVectorServiceTest {

    // ---------- REST 语句解析 ----------

    @Test
    void parsesMethodLineWithJsonBody() {
        var statement = QdrantVectorServiceImpl.parseRestQuery(
                "POST /collections/foo/points/search\n{\"vector\":[0.1,0.2],\"limit\":10}");

        assertEquals("POST", statement.method());
        assertEquals("/collections/foo/points/search", statement.path());
        assertEquals("{\"vector\":[0.1,0.2],\"limit\":10}", statement.body());
    }

    @Test
    void parsesMethodLineWithoutBody() {
        var statement = QdrantVectorServiceImpl.parseRestQuery("GET /collections");

        assertEquals("GET", statement.method());
        assertEquals("/collections", statement.path());
        assertNull(statement.body());
    }

    @Test
    void methodLineIsCaseInsensitiveAndSkipsLeadingBlankLines() {
        var statement = QdrantVectorServiceImpl.parseRestQuery("\n\n  delete /collections/foo  \n");

        assertEquals("DELETE", statement.method());
        assertEquals("/collections/foo", statement.path());
        assertNull(statement.body());
    }

    @Test
    void bareCollectionNameGeneratesDefaultScrollTemplate() {
        var statement = QdrantVectorServiceImpl.parseRestQuery("my_collection");

        assertEquals("POST", statement.method());
        assertEquals("/collections/my_collection/points/scroll", statement.path());
        assertEquals("{\"limit\":50,\"with_payload\":true,\"with_vector\":false}", statement.body());
    }

    @Test
    void bareCollectionNameIsPercentEncoded() {
        var statement = QdrantVectorServiceImpl.parseRestQuery("集合/a");

        assertEquals("/collections/" + QdrantVectorServiceImpl.encodePathSegment("集合/a") + "/points/scroll",
                statement.path());
        assertFalse(statement.path().contains("集合"));
        assertFalse(statement.path().replace("/collections/", "").contains("/a/"));
    }

    @Test
    void rejectsBlankAndUnrecognizableInput() {
        assertThrows(BusinessException.class, () -> QdrantVectorServiceImpl.parseRestQuery("  "));
        // 多行但首行不是方法行：不允许把整段 JSON 误当 collection 名
        assertThrows(BusinessException.class,
                () -> QdrantVectorServiceImpl.parseRestQuery("{\"vector\":[1]}"));
    }

    // ---------- percent-encode ----------

    @Test
    void encodePathSegmentEscapesSpaceSlashAndUnicode() {
        assertEquals("a%20b", QdrantVectorServiceImpl.encodePathSegment("a b"));
        assertEquals("a%2Fb", QdrantVectorServiceImpl.encodePathSegment("a/b"));
        assertEquals("%E9%9B%86%E5%90%88", QdrantVectorServiceImpl.encodePathSegment("集合"));
        assertEquals("plain_name-1.5", QdrantVectorServiceImpl.encodePathSegment("plain_name-1.5"));
    }

    // ---------- 响应归一化 ----------

    @Test
    void normalizesSearchResponseWithScoreAndFlattenedPayload() {
        String body = """
                {"result":{"points":[
                  {"id":1,"score":0.98,"payload":{"city":"北京","meta":{"tag":"a","level":2},"tags":["x","y"]}},
                  {"id":"b-2","score":0.5,"payload":{"city":"上海"}}
                ]},"status":"ok"}
                """;

        NoSqlResultVO vo = QdrantVectorServiceImpl.normalizeResponse(body, 12);

        assertTrue(vo.getSuccess());
        assertEquals(12L, vo.getExecutionTime());
        assertEquals(2, vo.getRowCount());
        assertEquals(List.of("id", "score", "city", "meta.tag", "meta.level", "tags"), vo.getColumns());
        Map<String, Object> first = vo.getData().get(0);
        assertEquals(1, first.get("id"));
        assertEquals(0.98, (Double) first.get("score"), 1e-9);
        assertEquals("北京", first.get("city"));
        assertEquals("a", first.get("meta.tag"));
        assertEquals(2, first.get("meta.level"));
        // 数组整体 JSON 字符串化，不炸列
        assertEquals("[\"x\",\"y\"]", first.get("tags"));
        // 缺列补 null 对齐
        assertNull(vo.getData().get(1).get("meta.tag"));
        assertEquals("b-2", vo.getData().get(1).get("id"));
    }

    @Test
    void normalizesScrollResponseWithoutScore() {
        String body = """
                {"result":{"points":[
                  {"id":10,"payload":{"name":"n1"}},
                  {"id":11,"payload":{"name":"n2","extra":{"k":true}}}
                ],"next_page_offset":null}}
                """;

        NoSqlResultVO vo = QdrantVectorServiceImpl.normalizeResponse(body, 3);

        assertEquals(List.of("id", "name", "extra.k"), vo.getColumns());
        assertEquals(2, vo.getRowCount());
        assertEquals(10, vo.getData().get(0).get("id"));
        assertEquals(Boolean.TRUE, vo.getData().get(1).get("extra.k"));
        assertNull(vo.getData().get(0).get("extra.k"));
    }

    @Test
    void normalizesCollectionsListResponse() {
        String body = "{\"result\":{\"collections\":[{\"name\":\"alpha\"},{\"name\":\"beta\"}]}}";

        NoSqlResultVO vo = QdrantVectorServiceImpl.normalizeResponse(body, 1);

        assertEquals(List.of("name"), vo.getColumns());
        assertEquals(2, vo.getRowCount());
        assertEquals("alpha", vo.getData().get(0).get("name"));
        assertEquals("beta", vo.getData().get(1).get("name"));
    }

    @Test
    void normalizesGenericObjectAndScalarResponses() {
        // 例如 PUT 创建结果：{"result":true,"status":"ok"} → 单行 result 列
        NoSqlResultVO scalar = QdrantVectorServiceImpl.normalizeResponse("{\"result\":true}", 1);
        assertEquals(List.of("result"), scalar.getColumns());
        assertEquals(Boolean.TRUE, scalar.getData().get(0).get("result"));

        // 无 result 包裹的对象：整对象拍平成单行
        NoSqlResultVO object = QdrantVectorServiceImpl.normalizeResponse(
                "{\"version\":\"1.9.0\",\"commit\":\"abc\"}", 1);
        assertEquals(List.of("version", "commit"), object.getColumns());
        assertEquals("1.9.0", object.getData().get(0).get("version"));
    }

    @Test
    void rejectsNonJsonResponse() {
        assertThrows(BusinessException.class,
                () -> QdrantVectorServiceImpl.normalizeResponse("not json", 1));
    }

    // ---------- 维度提取 ----------

    @Test
    void extractDimensionFromSingleVectorConfig() throws Exception {
        var root = new ObjectMapper().readTree(
                "{\"result\":{\"config\":{\"params\":{\"vectors\":{\"size\":128,\"distance\":\"Cosine\"}}}}}");
        assertEquals(128, QdrantVectorServiceImpl.extractDimension(root));
    }

    @Test
    void extractDimensionFromNamedVectorsMap() throws Exception {
        var root = new ObjectMapper().readTree(
                "{\"result\":{\"config\":{\"params\":{\"vectors\":{\"default\":{\"size\":384}}}}}}");
        assertEquals(384, QdrantVectorServiceImpl.extractDimension(root));
    }

    @Test
    void extractDimensionDegradesToNullWhenMissing() throws Exception {
        assertNull(QdrantVectorServiceImpl.extractDimension(new ObjectMapper().readTree("{\"result\":{}}")));
        assertNull(QdrantVectorServiceImpl.extractDimension(null));
    }
}
