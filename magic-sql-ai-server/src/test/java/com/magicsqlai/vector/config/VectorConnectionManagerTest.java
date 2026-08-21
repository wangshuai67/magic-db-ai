package com.magicsqlai.vector.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.magicsqlai.entity.DataSource;
import com.magicsqlai.enums.DbTypeEnum;
import org.junit.jupiter.api.Test;

import java.net.http.HttpRequest;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class VectorConnectionManagerTest {

    private final VectorConnectionManager manager = new VectorConnectionManager(new ObjectMapper());

    @Test
    void appliesVendorPortsAndAuthenticationWithoutSdk() {
        HttpRequest milvus = manager.request(config("MILVUS", null, "root", "secret"), DbTypeEnum.MILVUS,
                "GET", "/x", null);
        assertEquals("http://vector.local:19530/x", milvus.uri().toString());
        assertEquals("Bearer root:secret", milvus.headers().firstValue("Authorization").orElseThrow());

        HttpRequest weaviate = manager.request(config("WEAVIATE", null, null, "token"), DbTypeEnum.WEAVIATE,
                "GET", "/v1/meta", null);
        assertEquals("http://vector.local:8080/v1/meta", weaviate.uri().toString());
        assertEquals("Bearer token", weaviate.headers().firstValue("Authorization").orElseThrow());

        HttpRequest chroma = manager.request(config("CHROMA", null, null, "token"), DbTypeEnum.CHROMA,
                "GET", "/api/v2/heartbeat", null);
        assertEquals("http://vector.local:8000/api/v2/heartbeat", chroma.uri().toString());
        assertEquals("token", chroma.headers().firstValue("X-Chroma-Token").orElseThrow());

        HttpRequest anonymous = manager.request(config("WEAVIATE", null, null, null), DbTypeEnum.WEAVIATE,
                "GET", "/v1/meta", null);
        assertTrue(anonymous.headers().firstValue("Authorization").isEmpty());

        HttpRequest encodedPath = manager.request(config("CHROMA", null, null, null), DbTypeEnum.CHROMA,
                "GET", "/collections/docs%2Fa?limit=50&offset=0", null);
        assertEquals("http://vector.local:8000/collections/docs%2Fa?limit=50&offset=0",
                encodedPath.uri().toASCIIString());
    }

    private DataSource config(String dbType, Integer port, String username, String password) {
        DataSource config = new DataSource();
        config.setDbType(dbType);
        config.setHost("vector.local");
        config.setPort(port);
        config.setUsername(username);
        config.setPassword(password);
        return config;
    }
}
